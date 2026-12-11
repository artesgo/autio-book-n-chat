use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;
use tauri_plugin_shell::{process::CommandChild, ShellExt};

const VOICESTUDIO_URL: &str = "http://127.0.0.1:3900/v1";
const TRANSCRIBE_URL: &str = "http://127.0.0.1:3900/transcribe";
// Pocket TTS binds to localhost (IPv6 ::1 on Windows), so don't force 127.0.0.1 here.
const POCKET_URL: &str = "http://localhost:8000/tts";
const RUSTINGSTRAVA: &str = "http://127.0.0.1:8080/v1";

// The bundled Pocket TTS process, kept so it can be stopped when the app exits.
struct PocketServer {
    child: Mutex<Option<CommandChild>>,
    error: Option<String>,
}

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

#[derive(serde::Deserialize)]
struct Transcription {
    text: String,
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

// Loads each chosen voice so its first real sentence doesn't pay the model
// load. A voice is only loaded by using it, so this sends one tiny synthesis
// request per voice and discards the audio. One bad voice does not stop the rest.
#[tauri::command]
async fn warm_voices(model: String, voices: Vec<String>) -> Result<(), String> {
    let client = reqwest::Client::new();
    let mut first_error: Option<String> = None;
    for voice in voices {
        let result = client
            .post(format!("{VOICESTUDIO_URL}/audio/speech"))
            .timeout(Duration::from_secs(120))
            .json(&serde_json::json!({
                "model": model,
                "voice": voice,
                "input": "Ready.",
                "response_format": "wav",
            }))
            .send()
            .await;
        match result {
            Ok(response) if response.status().is_success() => {}
            Ok(response) => {
                first_error.get_or_insert_with(|| {
                    format!("VoiceStudio rejected the warm-up: {}", response.status())
                });
            }
            Err(err) => {
                first_error.get_or_insert(format!("VoiceStudio unreachable: {err}"));
            }
        }
    }
    match first_error {
        Some(err) => Err(err),
        None => Ok(()),
    }
}

// Loads the chat model the same way, with a one-token request.
#[tauri::command]
async fn warm_lm(model: String) -> Result<(), String> {
    let _ = reqwest::Client::new()
        .post(format!("{RUSTINGSTRAVA}/chat/completions"))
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
    let body = get_text(&format!("{RUSTINGSTRAVA}/models")).await?;
    let parsed: ModelsResponse =
        serde_json::from_str(&body).map_err(|e| format!("Bad LM Studio /v1/models: {e}"))?;
    Ok(parsed.data.into_iter().map(|m| m.id).collect())
}

// Streams visible reply text over the channel as LM Studio produces it.
#[tauri::command]
async fn chat_completion_stream(
    model: String,
    messages: Vec<ChatMessage>,
    system: Option<String>,
    on_event: tauri::ipc::Channel<ChatEvent>,
) -> Result<(), String> {
    // Replies are spoken aloud, so keep them short and free of markup. A caller
    // with its own job (reword) replaces this instruction.
    let mut messages = messages;
    messages.insert(
        0,
        ChatMessage {
            role: "system".into(),
            content: system.unwrap_or_else(|| {
                "Keep every reply short and conversational: one or two sentences of plain \
                 spoken language, no markdown, lists, or code unless explicitly asked."
                    .into()
            }),
        },
    );

    let response = reqwest::Client::new()
        .post(format!("{RUSTINGSTRAVA}/chat/completions"))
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

// VoiceStudio/ffmpeg picks the decoder from the extension, and MediaRecorder
// reports a different container per platform.
fn audio_filename(content_type: &str) -> &'static str {
    if content_type.contains("ogg") {
        "dictation.ogg"
    } else if content_type.contains("mp4") {
        "dictation.m4a"
    } else if content_type.contains("wav") {
        "dictation.wav"
    } else {
        "dictation.webm"
    }
}

// Takes the recorded audio as a raw IPC body, transcribes it, and returns the
// text for the frontend to send as the user's chat message.
#[tauri::command]
async fn transcribe_speech(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(audio) = request.body() else {
        return Err("Expected raw audio bytes".into());
    };
    let content_type = request
        .headers()
        .get("x-audio-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();

    let form = reqwest::multipart::Form::new()
        .part(
            "audio",
            reqwest::multipart::Part::bytes(audio.clone()).file_name(audio_filename(content_type)),
        )
        .text("dictation", "true");

    let response = reqwest::Client::new()
        .post(TRANSCRIBE_URL)
        .timeout(Duration::from_secs(300))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("VoiceStudio unreachable: {e}"))?;

    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(format!("VoiceStudio error {status}: {body}"));
    }

    let body = response
        .text()
        .await
        .map_err(|e| format!("Failed to read transcription: {e}"))?;
    let parsed: Transcription =
        serde_json::from_str(&body).map_err(|e| format!("Bad /transcribe response: {e}"))?;
    Ok(parsed.text)
}

async fn wav_bytes(
    response: reqwest::Response,
    service: &str,
) -> Result<tauri::ipc::Response, String> {
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(format!("{service} error {status}: {body}"));
    }

    let wav = response
        .bytes()
        .await
        .map_err(|e| format!("Failed to read audio: {e}"))?;
    Ok(tauri::ipc::Response::new(wav.to_vec()))
}

// Native save dialog + write, so the exported JSON lands wherever the user
// picks on every platform. Returns the saved path, or None if cancelled.
#[tauri::command]
async fn save_session(app: tauri::AppHandle, contents: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("VoiceStudio session", &["json"])
        .set_file_name("voicestudio-session.json")
        .blocking_save_file();
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, contents).map_err(|e| format!("Could not save the session: {e}"))?;
    Ok(Some(path.display().to_string()))
}

// Save the composer's chapter project to the file the user picks.
#[tauri::command]
async fn save_story(app: tauri::AppHandle, contents: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("Story project", &["json"])
        .set_file_name("story.json")
        .blocking_save_file();
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, contents).map_err(|e| format!("Could not save the story: {e}"))?;
    Ok(Some(path.display().to_string()))
}

// Read a story project (or a plain text file) the user picks, with its path so
// the frontend can autosave back to the same file.
#[derive(serde::Serialize)]
struct LoadedStory {
    path: String,
    text: String,
}

#[tauri::command]
async fn load_story(app: tauri::AppHandle) -> Result<Option<LoadedStory>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("Story project", &["json"])
        .add_filter("Text", &["txt", "md"])
        .blocking_pick_file();
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("Could not read the story: {e}"))?;
    Ok(Some(LoadedStory {
        path: path.display().to_string(),
        text,
    }))
}

// Write the project back to the file it came from, without a dialog.
#[tauri::command]
async fn save_story_to(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("Could not autosave the story: {e}"))
}

// Native open dialog + read. Returns the file text, or None if cancelled.
#[tauri::command]
async fn load_session(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("VoiceStudio session", &["json"])
        .blocking_pick_file();
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("Could not read the session: {e}"))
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

    wav_bytes(response, "VoiceStudio").await
}

// The bundled server takes several seconds to load its model after launch, so
// requests wait for the port instead of failing on the first sentence. The
// voice is a built-in name; cloning URLs need Kyutai's gated weights.
#[tauri::command]
async fn synthesize_pocket(
    text: String,
    voice: String,
    server: tauri::State<'_, PocketServer>,
) -> Result<tauri::ipc::Response, String> {
    let mut last = String::new();
    // Only our own sidecar needs time to load; a standalone service is either
    // answering now or not running.
    let attempts = if server.child.lock().unwrap().is_some() {
        120
    } else {
        1
    };
    for _ in 0..attempts {
        let form = reqwest::multipart::Form::new()
            .text("text", text.clone())
            .text("voice_url", voice.clone());
        match reqwest::Client::new()
            .post(POCKET_URL)
            .timeout(Duration::from_secs(300))
            .multipart(form)
            .send()
            .await
        {
            Ok(response) => return wav_bytes(response, "Pocket TTS").await,
            // Another Pocket TTS may already own the port, so only report a
            // spawn failure once the request itself can't connect.
            Err(e) if e.is_connect() => {
                if let Some(error) = &server.error {
                    return Err(error.clone());
                }
                last = e.to_string();
            }
            Err(e) => return Err(format!("Pocket TTS error: {e}")),
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    if server.child.lock().unwrap().is_some() {
        Err(format!("Pocket TTS did not start: {last}"))
    } else {
        Err(format!(
            "Pocket TTS is not running on localhost:8000 (start `pocket-tts serve`): {last}"
        ))
    }
}

// Windows ships the sidecar binary and starts it with the app.
#[cfg(target_os = "windows")]
fn start_pocket(app: &tauri::AppHandle) -> PocketServer {
    match app
        .shell()
        .sidecar("pocket-tts")
        .and_then(|cmd| cmd.args(["serve", "--port", "8000"]).spawn())
    {
        Ok((mut events, child)) => {
            // Drain the log so a full pipe can never stall the server.
            tauri::async_runtime::spawn(async move {
                use tauri_plugin_shell::process::CommandEvent;
                while let Some(event) = events.recv().await {
                    if let CommandEvent::Stdout(line) | CommandEvent::Stderr(line) = event {
                        eprintln!("[pocket-tts] {}", String::from_utf8_lossy(&line));
                    }
                }
            });
            PocketServer {
                child: Mutex::new(Some(child)),
                error: None,
            }
        }
        Err(e) => PocketServer {
            child: Mutex::new(None),
            error: Some(format!("Pocket TTS sidecar failed to start: {e}")),
        },
    }
}

// Other platforms have no bundled binary; look for a standalone service instead.
#[cfg(not(target_os = "windows"))]
fn start_pocket(_app: &tauri::AppHandle) -> PocketServer {
    tauri::async_runtime::spawn(async {
        let found = reqwest::Client::new()
            .get("http://localhost:8000/")
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success());
        eprintln!(
            "[pocket-tts] {}",
            if found {
                "standalone service found on http://localhost:8000"
            } else {
                "no standalone service on http://localhost:8000; start `pocket-tts serve`"
            }
        );
    });
    PocketServer {
        child: Mutex::new(None),
        error: None,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .on_permission_request(|_, kind| match kind {
            tauri::webview::PermissionKind::Microphone => tauri::webview::PermissionResponse::Allow,
            _ => tauri::webview::PermissionResponse::Default,
        })
        .setup(|app| {
            app.manage(start_pocket(app.handle()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            synthesize_speech,
            synthesize_pocket,
            transcribe_speech,
            list_tts_models,
            list_voices,
            list_lm_models,
            chat_completion_stream,
            warmup,
            warm_lm,
            warm_voices,
            save_session,
            save_story,
            save_story_to,
            load_story,
            load_session
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(server) = app.try_state::<PocketServer>() {
                    if let Some(child) = server.child.lock().unwrap().take() {
                        let _ = child.kill();
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{audio_filename, sse_delta, tts_model_ids};

    #[test]
    fn picks_audio_extension_from_content_type() {
        assert_eq!(audio_filename("audio/webm;codecs=opus"), "dictation.webm");
        assert_eq!(audio_filename("audio/ogg;codecs=opus"), "dictation.ogg");
        assert_eq!(audio_filename("audio/mp4"), "dictation.m4a");
        assert_eq!(audio_filename("audio/wav"), "dictation.wav");
        assert_eq!(audio_filename(""), "dictation.webm");
    }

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
