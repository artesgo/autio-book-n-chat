use std::time::Duration;

const VOICESTUDIO_URL: &str = "http://127.0.0.1:3900/v1";
const LMSTUDIO_URL: &str = "http://127.0.0.1:1234/v1";

#[derive(serde::Deserialize)]
struct ModelsResponse {
    data: Vec<Model>,
}

#[derive(serde::Deserialize)]
struct Model {
    id: String,
    voicestudio: Option<ModelMeta>,
}

#[derive(serde::Deserialize)]
struct ModelMeta {
    kind: Option<String>,
}

#[derive(serde::Deserialize, serde::Serialize)]
struct Voice {
    voice_id: String,
    name: String,
}

#[derive(serde::Deserialize)]
struct VoicesResponse {
    voices: Vec<Voice>,
}

#[derive(serde::Deserialize, serde::Serialize)]
struct ChatMessage {
    role: String,
    content: String,
}

#[derive(serde::Serialize)]
struct ChatEvent {
    delta: Option<String>,
    done: bool,
}

#[derive(serde::Deserialize)]
struct StreamChunk {
    choices: Vec<StreamChoice>,
}

#[derive(serde::Deserialize)]
struct StreamChoice {
    delta: StreamDelta,
}

#[derive(serde::Deserialize)]
struct StreamDelta {
    content: Option<String>,
}

async fn get_text(url: &str) -> Result<String, String> {
    let response = reqwest::Client::new()
        .get(url)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("Cannot reach {url}: {e}"))?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!("{url} returned {status}"));
    }

    response
        .text()
        .await
        .map_err(|e| format!("Failed to read {url}: {e}"))
}

fn tts_model_ids(body: &str) -> Result<Vec<String>, serde_json::Error> {
    let models: ModelsResponse = serde_json::from_str(body)?;
    Ok(models
        .data
        .into_iter()
        .filter(|m| m.voicestudio.as_ref().and_then(|v| v.kind.as_deref()) == Some("tts"))
        .map(|m| m.id)
        .collect())
}

// Returns the visible text of one SSE line; reasoning and control lines yield None.
fn sse_delta(line: &str) -> Option<String> {
    let data = line.trim_start().strip_prefix("data:")?.trim();
    if data == "[DONE]" {
        return None;
    }
    let chunk: StreamChunk = serde_json::from_str(data).ok()?;
    chunk.choices.into_iter().next()?.delta.content
}

// Loads the TTS engine so the first real request doesn't pay the cold-start tax.
#[tauri::command]
async fn warmup() -> Result<(), String> {
    let _ = reqwest::Client::new()
        .post(format!("{VOICESTUDIO_URL}/setup/warmup"))
        .timeout(Duration::from_secs(15))
        .send()
        .await;
    Ok(())
}

// Loads the chat model the same way, with a one-token request.
#[tauri::command]
async fn warm_lm(model: String) -> Result<(), String> {
    let _ = reqwest::Client::new()
        .post(format!("{LMSTUDIO_URL}/chat/completions"))
        .timeout(Duration::from_secs(180))
        .json(&serde_json::json!({
            "model": model,
            "messages": [{ "role": "user", "content": "hi" }],
            "max_tokens": 1
        }))
        .send()
        .await;
    Ok(())
}

// Only TTS engines are offered: STT models would fail on /audio/speech.
#[tauri::command]
async fn list_tts_models() -> Result<Vec<String>, String> {
    let body = get_text(&format!("{VOICESTUDIO_URL}/models")).await?;
    tts_model_ids(&body).map_err(|e| format!("Bad /v1/models response: {e}"))
}

#[tauri::command]
async fn list_voices() -> Result<Vec<Voice>, String> {
    let body = get_text(&format!("{VOICESTUDIO_URL}/audio/voices")).await?;
    let parsed: VoicesResponse = serde_json::from_str(&body)
        .map_err(|e| format!("Bad /v1/audio/voices response: {e}"))?;
    Ok(parsed.voices)
}

#[tauri::command]
async fn list_lm_models() -> Result<Vec<String>, String> {
    let body = get_text(&format!("{LMSTUDIO_URL}/models")).await?;
    let parsed: ModelsResponse =
        serde_json::from_str(&body).map_err(|e| format!("Bad LM Studio /v1/models: {e}"))?;
    Ok(parsed.data.into_iter().map(|m| m.id).collect())
}

// Streams visible reply text over the channel as LM Studio produces it.
#[tauri::command]
async fn chat_completion_stream(
    model: String,
    messages: Vec<ChatMessage>,
    on_event: tauri::ipc::Channel<ChatEvent>,
) -> Result<(), String> {
    // Replies are spoken aloud, so keep them short and free of markup.
    let mut messages = messages;
    messages.insert(
        0,
        ChatMessage {
            role: "system".into(),
            content: "Keep every reply short and conversational: one or two sentences of plain \
                      spoken language, no markdown, lists, or code unless explicitly asked."
                .into(),
        },
    );

    let response = reqwest::Client::new()
        .post(format!("{LMSTUDIO_URL}/chat/completions"))
        .timeout(Duration::from_secs(300))
        .json(&serde_json::json!({ "model": model, "messages": messages, "stream": true }))
        .send()
        .await
        .map_err(|e| format!("LM Studio unreachable: {e}"))?;

    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(format!("LM Studio error {status}: {body}"));
    }

    let mut response = response;
    let mut buffer = String::new();
    while let Some(bytes) = response
        .chunk()
        .await
        .map_err(|e| format!("Chat stream failed: {e}"))?
    {
        buffer.push_str(&String::from_utf8_lossy(&bytes));
        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim_end_matches('\r').to_string();
            buffer.drain(..=pos);
            if let Some(delta) = sse_delta(&line).filter(|d| !d.is_empty()) {
                on_event
                    .send(ChatEvent {
                        delta: Some(delta),
                        done: false,
                    })
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    on_event
        .send(ChatEvent {
            delta: None,
            done: true,
        })
        .map_err(|e| e.to_string())
}

// Returns the raw WAV bytes; the frontend turns them into a Blob and plays them.
#[tauri::command]
async fn synthesize_speech(
    model: String,
    voice: String,
    input: String,
) -> Result<tauri::ipc::Response, String> {
    let response = reqwest::Client::new()
        .post(format!("{VOICESTUDIO_URL}/audio/speech"))
        .timeout(Duration::from_secs(300))
        .json(&serde_json::json!({
            "model": model,
            "voice": voice,
            "input": input,
            "response_format": "wav",
        }))
        .send()
        .await
        .map_err(|e| format!("VoiceStudio unreachable: {e}"))?;

    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(format!("VoiceStudio error {status}: {body}"));
    }

    let wav = response
        .bytes()
        .await
        .map_err(|e| format!("Failed to read audio: {e}"))?;
    Ok(tauri::ipc::Response::new(wav.to_vec()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            synthesize_speech,
            list_tts_models,
            list_voices,
            list_lm_models,
            chat_completion_stream,
            warmup,
            warm_lm
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{sse_delta, tts_model_ids};

    #[test]
    fn keeps_only_tts_models() {
        let body = r#"{"object":"list","data":[
            {"id":"tts-1","object":"model","voicestudio":{"kind":"tts"}},
            {"id":"whisper-1","object":"model","voicestudio":{"kind":"stt"}},
            {"id":"plain","object":"model"}
        ]}"#;
        assert_eq!(tts_model_ids(body).unwrap(), vec!["tts-1"]);
    }

    #[test]
    fn reads_visible_sse_delta_only() {
        assert_eq!(
            sse_delta(r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#),
            Some("Hi".to_string())
        );
        // reasoning-only deltas carry null content
        assert_eq!(
            sse_delta(r#"data: {"choices":[{"delta":{"content":null,"reasoning_content":"hmm"}}]}"#),
            None
        );
        assert_eq!(sse_delta("data: [DONE]"), None);
        assert_eq!(sse_delta("event: message"), None);
    }
}
