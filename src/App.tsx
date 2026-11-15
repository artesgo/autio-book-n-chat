import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import "./App.css";
import { readOut, sentencesLeft, type Playback } from "./playback";
import { takeSentences } from "./sentences";
import { loadSettings, loadVolume, saveSettings, saveVolume } from "./settings";

type Voice = { voice_id: string; name: string };
type Sentence = { text: string; url: string };
type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  sentences?: Sentence[];
  revealed?: number;
  readback?: boolean;
};
type ChatEvent = { delta?: string | null; done: boolean };

// Animated VU bars shown while a TTS request is in flight.
function DecibelMeter() {
  return (
    <span className="meter" role="status" aria-label="VoiceStudio is generating speech">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} />
      ))}
    </span>
  );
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
  const [ttsBusy, setTtsBusy] = useState(0);

  const [lmModels, setLmModels] = useState<string[]>([]);
  const [chatModel, setChatModel] = useState(() => loadSettings().chatModel ?? "");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [paused, setPaused] = useState(false);
  const [mode, setMode] = useState<"chat" | "readback">("chat");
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
    saveSettings({ model, voice, chatModel });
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
    saveVolume(volume);
    if (audio.current) audio.current.volume = volume;
  }, [volume]);

  // The clip URL changing is what starts playback, including each next sentence.
  const clip = playback ? messages[playback.msg]?.sentences?.[playback.index]?.url : undefined;
  const activeSentences = playback ? (messages[playback.msg]?.sentences?.length ?? 0) : 0;

  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
  }, [clip, volume]);

  // Playback drives the reveal: each sentence's text appears when its audio
  // actually starts, not when VoiceStudio returns it.
  useEffect(() => {
    const el = audio.current;
    if (!el || !clip || !playback) return;
    const { msg, index } = playback;
    const show = () =>
      setMessages((old) =>
        old.map((m, i) =>
          i === msg && index + 1 > (m.revealed ?? 0) ? { ...m, revealed: index + 1 } : m,
        ),
      );
    const next = () => setPlayback((p) => (p ? { ...p, index: p.index + 1 } : p));
    el.addEventListener("playing", show);
    el.addEventListener("timeupdate", show);
    el.addEventListener("ended", next);
    // Blocked or unplayable: treat it like a pause so the text is not stuck hidden.
    el.play().catch((err) => {
      if (err?.name !== "AbortError") setPaused(true);
    });
    return () => {
      el.removeEventListener("playing", show);
      el.removeEventListener("timeupdate", show);
      el.removeEventListener("ended", next);
    };
  }, [clip, playback?.msg, playback?.index]);

  // Pausing reveals the rest of the message.
  useEffect(() => {
    if (!playback || !paused || !activeSentences) return;
    setMessages((old) =>
      old.map((m, i) =>
        i === playback.msg && activeSentences > (m.revealed ?? 0)
          ? { ...m, revealed: activeSentences }
          : m,
      ),
    );
  }, [playback, paused, activeSentences]);

  function toggleMessage(msg: number) {
    const el = audio.current;
    modalClip.current?.pause(); // one voice at a time
    if (playback?.msg === msg && clip && el) {
      if (el.paused) {
        setPaused(false);
        el.play().catch(() => {});
      } else {
        setPaused(true);
        el.pause();
      }
      return;
    }
    setPlayback({ msg, index: 0 }); // replay this message from the top
    setPaused(false);
  }

  async function synthesize(input: string) {
    setTtsBusy((n) => n + 1);
    try {
      return await invoke<ArrayBuffer>("synthesize_speech", { model, voice, input });
    } finally {
      setTtsBusy((n) => n - 1);
    }
  }

  async function synthesizeClip(input: string) {
    const wav = await synthesize(input);
    // shortcut: clips are kept for the whole session in memory; add an eviction cap if long sessions exhaust memory
    return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
  }

  // One TTS request at a time, in sentence order. Each sentence is stored with
  // its audio; the bubble reveals its text when that audio starts playing.
  function enqueueSpeech(msg: number, sentence: string) {
    ttsQueue.current = ttsQueue.current.then(async () => {
      let url: string | null = null;
      try {
        url = await synthesizeClip(sentence);
      } catch (err) {
        setError(String(err));
      }
      setMessages((old) =>
        old.map((m, i) =>
          i === msg
            ? {
                ...m,
                content: m.content ? `${m.content} ${sentence}` : sentence,
                sentences: [...(m.sentences ?? []), { text: sentence, url: url ?? "" }],
              }
            : m,
        ),
      );
    });
  }

  async function speak(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const wav = await synthesize(text);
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
    setMode("chat");
    const thread: ChatMessage[] = [...messages, { role: "user", content: draft.trim() }];
    const at = thread.length; // index of the assistant message in the new list
    setMessages([...thread, { role: "assistant", content: "" }]);
    setDraft("");
    setBusy(true);
    setError("");
    setPlayback({ msg: at, index: 0 }); // speak this reply as it streams
    setPaused(false);
    modalClip.current?.pause();
    // Readbacks are local speech, not part of the conversation sent to LM Studio.
    const history = thread.filter((m) => !m.readback);

    let full = "";
    let pending = "";
    const channel = new Channel<ChatEvent>();
    channel.onmessage = (ev) => {
      if (ev.delta) {
        full += ev.delta;
        pending += ev.delta;
        // The bubble is filled by enqueueSpeech, one ready sentence at a time.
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

  // Readback: speak the draft straight from VoiceStudio, no LM Studio.
  function readback() {
    const input = draft.trim();
    if (!input || busy) return;
    setMode("readback");
    const at = messages.length;
    setMessages([...messages, { role: "assistant", content: "", readback: true }]);
    setDraft("");
    setError("");
    setPlayback({ msg: at, index: 0 });
    setPaused(false);
    modalClip.current?.pause();
    const [sentences] = takeSentences(`${input}\n`); // trailing newline flushes the last sentence
    sentences.forEach((s) => enqueueSpeech(at, s));
  }

  const voiceName = voices.find((v) => v.voice_id === voice)?.name ?? voice;
  const isSpeaking = (i: number) => playback?.msg === i && !!clip && !paused;

  return (
		<main className="container">
			<h1>VoiceStudio</h1>

			<form className="chat" onSubmit={send}>
				<div className="log" ref={log}>
					{messages.map((m, i) => (
						<div
							key={i}
							className={`msg ${m.role}${readOut(m, i, playback, busy, ttsBusy) ? " read-out" : ""}`}
						>
							<strong>{m.role === "user" ? "You" : voiceName}</strong>
							<div>
								{m.sentences?.length ? (
									m.sentences
										.slice(0, m.revealed ?? 0)
										.map((s, k) => <p key={k}>{s.text}</p>)
								) : (
									<p className={(busy || ttsBusy > 0) ? "reading" : ""}>
										{m.content}
									</p>
								)}
							</div>
							{m.role === "assistant" &&
							(m.sentences?.length ||
								(i === messages.length - 1 && (busy || ttsBusy > 0))) ? (
								<div className="msg-foot">
									{m.sentences?.length ? (
										<button
											type="button"
											className="msg-play"
											aria-label={isSpeaking(i) ? "Pause" : "Replay message"}
											title={isSpeaking(i) ? "Pause" : "Replay message"}
											onClick={() => toggleMessage(i)}
										>
											{isSpeaking(i) ? (
												<svg
													viewBox="0 0 24 24"
													width="16"
													height="16"
													fill="currentColor"
													aria-hidden="true"
												>
													<path d="M6 5h4v14H6zM14 5h4v14h-4z" />
												</svg>
											) : (
												<svg
													viewBox="0 0 24 24"
													width="16"
													height="16"
													fill="currentColor"
													aria-hidden="true"
												>
													<path d="M8 5v14l11-7z" />
												</svg>
											)}
										</button>
									) : null}
									{sentencesLeft(m, i, playback) > 0 ? (
										<span className="msg-count" title="Sentences left to play">
											{sentencesLeft(m, i, playback)} left
										</span>
									) : null}
									{i === messages.length - 1 && (busy || ttsBusy > 0) ? (
										<DecibelMeter />
									) : null}
								</div>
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

				{clip && <audio ref={audio} src={clip} />}

				<div className="composer">
					<div className="chatbox">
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
							<svg
								viewBox="0 0 24 24"
								width="18"
								height="18"
								fill="currentColor"
								aria-hidden="true"
							>
								<path d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42H9.28a.5.5 0 0 0-.5.42l-.36 2.54a7.03 7.03 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.59.22L1.9 8.87a.5.5 0 0 0 .12.61l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32a.5.5 0 0 0 .59.22l2.39-.96a7.03 7.03 0 0 0 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.84a.5.5 0 0 0 .5-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96a.5.5 0 0 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61zM12 15.6A3.6 3.6 0 1 1 15.6 12 3.6 3.6 0 0 1 12 15.6z" />
							</svg>
						</button>

						<textarea
							aria-label="Message"
							rows={2}
							value={draft}
							onChange={(e) => {
								if (draft === "" && e.target.value !== "")
									invoke("warmup").catch(() => {});
								setDraft(e.target.value);
							}}
							onKeyDown={(e) => {
								if (
									e.key === "Enter" &&
									!e.shiftKey &&
									!e.nativeEvent.isComposing
								) {
									e.preventDefault();
									if (mode === "readback") readback();
									else e.currentTarget.form?.requestSubmit();
								}
							}}
							required
						/>
						<div className="actions">
							<button
								type="submit"
								className={`fab send${mode === "chat" ? " active" : ""}`}
								aria-label="Send to chat"
								title="Send to chat — Enter uses the active mode"
								disabled={busy || !draft.trim() || !chatModel}
							>
								<svg
									viewBox="0 0 24 24"
									width="20"
									height="20"
									fill="currentColor"
									aria-hidden="true"
								>
									<path d="M2 21l21-9L2 3v7l15 2-15 2z" />
								</svg>
							</button>
							<button
								type="button"
								className={`fab readback${mode === "readback" ? " active" : ""}`}
								aria-label="Read back with VoiceStudio"
								title="Read back with VoiceStudio — Enter uses the active mode"
								onClick={readback}
								disabled={busy || !draft.trim()}
							>
								<svg
									viewBox="0 0 24 24"
									width="18"
									height="18"
									fill="currentColor"
									aria-hidden="true"
								>
									<path d="M3 9v6h4l5 5V4L7 9H3z" />
									<path d="M16.5 12a4.5 4.5 0 0 0-2.5-4.03v8.06A4.5 4.5 0 0 0 16.5 12z" />
									<path d="M14 3.23v2.06a6.5 6.5 0 0 1 0 13.42v2.06a8.5 8.5 0 0 0 0-17.54z" />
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
					<div
						className="modal"
						role="dialog"
						aria-modal="true"
						aria-label="Speech settings"
					>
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
									<select
										value={model}
										onChange={(e) => setModel(e.target.value)}
									>
										{models.map((m) => (
											<option key={m} value={m}>
												{m}
											</option>
										))}
									</select>
								) : (
									<input
										value={model}
										onChange={(e) => setModel(e.target.value)}
										required
									/>
								)}
							</label>
							<label>
								Voice
								{voices.length > 0 ? (
									<select
										value={voice}
										onChange={(e) => setVoice(e.target.value)}
									>
										{voices.map((v) => (
											<option key={v.voice_id} value={v.voice_id}>
												{v.name}
											</option>
										))}
									</select>
								) : (
									<input
										value={voice}
										onChange={(e) => setVoice(e.target.value)}
										required
									/>
								)}
							</label>
							<label>
								Chat model
								{lmModels.length > 0 ? (
									<select
										value={chatModel}
										onChange={(e) => setChatModel(e.target.value)}
									>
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
								{busy ? (
									<>
										<DecibelMeter /> Generating…
									</>
								) : (
									"Speak"
								)}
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
