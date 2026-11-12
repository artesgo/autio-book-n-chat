import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import "./App.css";

type Voice = { voice_id: string; name: string };
type ChatMessage = { role: "user" | "assistant"; content: string; clips?: string[] };
type ChatEvent = { delta?: string | null; done: boolean };

const VOLUME_KEY = "voicestudio.volume";
const SETTINGS_KEY = "voicestudio.settings";

type SavedSettings = { model?: string; voice?: string; chatModel?: string };

function loadSettings(): SavedSettings {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function loadVolume() {
  const saved = parseFloat(localStorage.getItem(VOLUME_KEY) ?? "1");
  return Number.isFinite(saved) ? Math.min(1, Math.max(0, saved)) : 1;
}

// Pulls off complete sentences so they can be synthesized while the reply streams.
// Punctuation only ends a sentence when followed by whitespace, so "3.14" and
// buffer boundaries right after a decimal point don't split it.
function takeSentences(buf: string): [string[], string] {
  const out: string[] = [];
  let rest = buf;
  for (;;) {
    const match = /(?:[.!?…]+["')\]]*\s+|\n+)/.exec(rest);
    if (!match) break;
    const end = match.index + match[0].length;
    const sentence = rest.slice(0, end).trim();
    if (sentence) out.push(sentence);
    rest = rest.slice(end);
  }
  return [out, rest];
}

function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [model, setModel] = useState(() => loadSettings().model ?? "tts-1");
  const [voice, setVoice] = useState(() => loadSettings().voice ?? "default");
  const [text, setText] = useState("Hello from VoiceStudio.");
  const [models, setModels] = useState<string[]>([]);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [volume, setVolume] = useState(loadVolume);

  const [lmModels, setLmModels] = useState<string[]>([]);
  const [chatModel, setChatModel] = useState(() => loadSettings().chatModel ?? "");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [playback, setPlayback] = useState<{ msg: number; index: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const modalClip = useRef<HTMLAudioElement | null>(null);
  const ttsQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    invoke<string[]>("list_tts_models")
      .then((list) => {
        setModels(list);
        if (!list.includes(model)) setModel(list[0] ?? model);
      })
      .catch(() => {}); // keep the free-text model input if VoiceStudio is down
    invoke<Voice[]>("list_voices")
      .then((list) => {
        setVoices(list);
        if (!list.some((v) => v.voice_id === voice)) setVoice(list[0]?.voice_id ?? voice);
      })
      .catch(() => {});
    invoke<string[]>("list_lm_models")
      .then((list) => {
        setLmModels(list);
        setChatModel((current) => (list.includes(current) ? current : list[0] ?? current));
        if (list[0]) invoke("warm_lm", { model: list[0] }).catch(() => {}); // preload LM Studio
      })
      .catch(() => {}); // keep the free-text model input if LM Studio is down
  }, []);

  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ model, voice, chatModel }));
  }, [model, voice, chatModel]);

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSettingsOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen]);

  useEffect(() => {
    localStorage.setItem(VOLUME_KEY, String(volume));
    if (audio.current) audio.current.volume = volume;
  }, [volume]);

  // The clip URL changing is what starts playback, including each next sentence.
  const clip = playback ? messages[playback.msg]?.clips?.[playback.index] : undefined;

  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
  }, [clip, volume]);

  useEffect(() => {
    if (!clip) return;
    audio.current?.play().catch(() => {}); // may be blocked by autoplay policy
  }, [clip]);

  function toggleMessage(msg: number) {
    const el = audio.current;
    modalClip.current?.pause(); // one voice at a time
    if (playback?.msg === msg && clip && el) {
      if (el.paused) el.play().catch(() => {});
      else el.pause();
      return;
    }
    setPlayback({ msg, index: 0 }); // replay this message from the top
  }

  async function speakText(msg: number, input: string) {
    const wav = await invoke<ArrayBuffer>("synthesize_speech", { model, voice, input });
    const url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
    // shortcut: clips are kept for the whole session in memory; add an eviction cap if long sessions exhaust memory
    setMessages((old) =>
      old.map((m, i) => (i === msg ? { ...m, clips: [...(m.clips ?? []), url] } : m)),
    );
  }

  // One TTS request at a time, in sentence order, while playback keeps up.
  function enqueueSpeech(msg: number, input: string) {
    ttsQueue.current = ttsQueue.current
      .then(() => speakText(msg, input))
      .catch((err) => setError(String(err)));
  }

  async function speak(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const wav = await invoke<ArrayBuffer>("synthesize_speech", { model, voice, input: text });
      const url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      modalClip.current?.pause();
      audio.current?.pause(); // one voice at a time
      const player = new Audio(url);
      modalClip.current = player;
      player.volume = volume;
      player.onended = () => URL.revokeObjectURL(url);
      await player.play().catch(() => {});
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() || !chatModel) return;
    const history: ChatMessage[] = [...messages, { role: "user", content: draft.trim() }];
    const at = history.length; // index of the assistant message in the new list
    setMessages([...history, { role: "assistant", content: "" }]);
    setDraft("");
    setBusy(true);
    setError("");
    setPlayback({ msg: at, index: 0 }); // speak this reply as it streams
    modalClip.current?.pause();

    let full = "";
    let pending = "";
    const channel = new Channel<ChatEvent>();
    channel.onmessage = (ev) => {
      if (ev.delta) {
        full += ev.delta;
        pending += ev.delta;
        setMessages((old) => old.map((m, i) => (i === at ? { ...m, content: full } : m)));
        const [ready, rest] = takeSentences(pending);
        pending = rest;
        ready.forEach((s) => enqueueSpeech(at, s));
      }
      if (ev.done && pending.trim()) {
        enqueueSpeech(at, pending.trim());
        pending = "";
      }
    };

    try {
      await invoke("chat_completion_stream", { model: chatModel, messages: history, onEvent: channel });
    } catch (err) {
      if (!full) {
        setMessages((old) => old.slice(0, at));
        setPlayback(null);
      }
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  const voiceName = voices.find((v) => v.voice_id === voice)?.name ?? voice;
  const isSpeaking = (i: number) => playback?.msg === i && !!clip && !paused;

  return (
    <main className="container">
      <h1>VoiceStudio</h1>

      <form className="chat" onSubmit={send}>
        <div className="log" ref={log}>
          {messages.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              <strong>{m.role === "user" ? "You" : voiceName}</strong>
              <p>{m.content}</p>
              {m.role === "assistant" && m.clips?.length ? (
                <button
                  type="button"
                  className="msg-play"
                  aria-label={isSpeaking(i) ? "Pause" : "Replay message"}
                  title={isSpeaking(i) ? "Pause" : "Replay message"}
                  onClick={() => toggleMessage(i)}
                >
                  {isSpeaking(i) ? (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                      <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  )}
                </button>
              ) : null}
            </div>
          ))}
          {messages.length === 0 && (
            <p className="hint">
              {chatModel
                ? `Replies are spoken with “${voiceName}”.`
                : "No chat model selected — open settings to pick one."}
            </p>
          )}
        </div>

        {error && !settingsOpen && <p className="error">{error}</p>}

        {clip && (
          <audio
            ref={audio}
            src={clip}
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
            onEnded={() => setPlayback((p) => (p ? { ...p, index: p.index + 1 } : p))}
          />
        )}

        <div className="composer">
          <div className="chatbox">
            <textarea
              aria-label="Message"
              rows={2}
              value={draft}
              onChange={(e) => {
                if (draft === "" && e.target.value !== "") invoke("warmup").catch(() => {});
                setDraft(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              required
            />
            <div className="actions">
              <button
                type="submit"
                className="fab send"
                aria-label="Send"
                title="Send"
                disabled={busy || !draft.trim() || !chatModel}
              >
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                  <path d="M2 21l21-9L2 3v7l15 2-15 2z" />
                </svg>
              </button>
              <button
                type="button"
                className="fab settings"
                aria-label="Speech settings"
                title="Speech settings"
                onClick={() => {
                  setError("");
                  setSettingsOpen(true);
                }}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                  <path d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42H9.28a.5.5 0 0 0-.5.42l-.36 2.54a7.03 7.03 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.59.22L1.9 8.87a.5.5 0 0 0 .12.61l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32a.5.5 0 0 0 .59.22l2.39-.96a7.03 7.03 0 0 0 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.84a.5.5 0 0 0 .5-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96a.5.5 0 0 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61zM12 15.6A3.6 3.6 0 1 1 15.6 12 3.6 3.6 0 0 1 12 15.6z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </form>

      {settingsOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsOpen(false);
          }}
        >
          <div className="modal" role="dialog" aria-modal="true" aria-label="Speech settings">
            <div className="modal-head">
              <h2>Speech</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                autoFocus
              >
                ×
              </button>
            </div>

            <form className="stack" onSubmit={speak}>
              <label>
                TTS model
                {models.length > 0 ? (
                  <select value={model} onChange={(e) => setModel(e.target.value)}>
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input value={model} onChange={(e) => setModel(e.target.value)} required />
                )}
              </label>
              <label>
                Voice
                {voices.length > 0 ? (
                  <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                    {voices.map((v) => (
                      <option key={v.voice_id} value={v.voice_id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input value={voice} onChange={(e) => setVoice(e.target.value)} required />
                )}
              </label>
              <label>
                Chat model
                {lmModels.length > 0 ? (
                  <select value={chatModel} onChange={(e) => setChatModel(e.target.value)}>
                    {lmModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={chatModel}
                    onChange={(e) => setChatModel(e.target.value)}
                    placeholder="e.g. qwen/qwen3-14b"
                  />
                )}
              </label>
              <label>
                Volume
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  aria-label="Playback volume"
                />
              </label>
              <label>
                Input
                <textarea
                  rows={4}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  required
                />
              </label>
              <button type="submit" disabled={busy}>
                {busy ? "Generating…" : "Speak"}
              </button>
            </form>

            {error && <p className="error">{error}</p>}
          </div>
        </div>
      )}
    </main>
  );
}

export default App;
