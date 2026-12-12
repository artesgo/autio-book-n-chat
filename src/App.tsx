import { Channel, invoke } from "@tauri-apps/api/core";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import "./App.css";
import type { ChatEvent } from "./chat";
import Composer, { type SpeechSegment } from "./Composer";
import {
	calibrateSilence,
	METER_THRESHOLD_PERCENT,
	meterFill,
	rms,
} from "./dictation";
import {
	holdsPlayback,
	readOut,
	sentenceRead,
	sentencesLeft,
	type Playback,
} from "./playback";
import { readerHue } from "./readers";
import { takeSentences } from "./sentences";
import {
	loadReaders,
	loadSettings,
	loadSilenceThreshold,
	loadVolume,
	saveProgress,
	saveSettings,
	saveSilenceThreshold,
	saveVolume,
} from "./settings";

// A pause this long after speech ends the utterance and sends it to transcribe.
const SILENCE_MS = 1200;
const MAX_RECORDING_MS = 60_000;

// Built-in Pocket TTS voices, the only ones the bundled weights ship with.
const POCKET_VOICES: [id: string, language: string][] = [
	["alba", "en"],
	["giovanni", "it"],
	["lola", "es"],
	["juergen", "de"],
	["rafael", "pt"],
	["estelle", "fr"],
	["anna", "en"],
	["azelma", "en"],
	["bill_boerst", "en"],
	["caro_davy", "en"],
	["charles", "en"],
	["cosette", "en"],
	["eponine", "en"],
	["eve", "en"],
	["fantine", "en"],
	["george", "en"],
	["jane", "en"],
	["jean", "en"],
	["javert", "en"],
	["marius", "en"],
	["mary", "en"],
	["michael", "en"],
	["paul", "en"],
	["peter_yearsley", "en"],
	["stuart_bell", "en"],
	["vera", "en"],
];

type Voice = { voice_id: string; name: string };
type Sentence = { text: string; url: string; reader?: string; line?: number };
type ChatMessage = {
	role: "user" | "assistant";
	content: string;
	sentences?: Sentence[];
	revealed?: number;
	readback?: boolean;
	// Readback started in the composer; it plays but stays out of the chat log.
	composer?: boolean;
};

// Animated VU bars shown while a TTS request is in flight.
function DecibelMeter({
	label = "VoiceStudio is generating speech",
}: {
	label?: string;
}) {
	return (
		<span className="meter" role="status" aria-label={label}>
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
	const [engine, setEngine] = useState<"voicestudio" | "pocket">(
		() => loadSettings().engine ?? "pocket",
	);
	const [pocketVoice, setPocketVoice] = useState(() => {
		const saved = loadSettings().pocketVoice;
		return POCKET_VOICES.some(([id]) => id === saved) ? saved! : "alba";
	});
	const [preloadVoices, setPreloadVoices] = useState<string[]>(
		() => loadSettings().preloadVoices ?? [],
	);
	const [preloadStatus, setPreloadStatus] = useState<
		"idle" | "running" | "done" | "error"
	>("idle");
	const [preloadProgress, setPreloadProgress] = useState<{
		voice: string;
		left: number;
	} | null>(null);
	const [text, setText] = useState("Hello from VoiceStudio.");
	const [models, setModels] = useState<string[]>([]);
	const [voices, setVoices] = useState<Voice[]>([]);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [volume, setVolume] = useState(loadVolume);
	const [ttsBusy, setTtsBusy] = useState(0);
	const [pendingTts, setPendingTts] = useState<Record<number, number>>({});
	const [streaming, setStreaming] = useState<number[]>([]);
	const showReaders = loadReaders();

	const [lmModels, setLmModels] = useState<string[]>([]);
	const [chatModel, setChatModel] = useState(
		() => loadSettings().chatModel ?? "",
	);
	// null = not checked yet; false hides chat/dictation, leaving readback only.
	const [lmUp, setLmUp] = useState<boolean | null>(null);
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [draft, setDraft] = useState("");
	// The composer is a separate workspace from the chat; each keeps its own text.
	const [view, setView] = useState<"chat" | "composer">("chat");
	const [playback, setPlayback] = useState<Playback | null>(null);
	// Editor line currently being read aloud, so the composer can mark it.
	const [readingLine, setReadingLine] = useState<number | null>(null);
	// Editor lines revealed during a composer readback; null hides nothing.
	const [readRevealed, setReadRevealed] = useState<number | null>(null);
	const [paused, setPaused] = useState(false);
	const [atBottom, setAtBottom] = useState(true);
	const [mode, setMode] = useState<"chat" | "stream" | "readback">("chat");
	const [recording, setRecording] = useState(false);
	const [transcribing, setTranscribing] = useState(false);
	const [dictating, setDictating] = useState(false);
	const [silenceThreshold, setSilenceThreshold] =
		useState(loadSilenceThreshold);
	const [calibrating, setCalibrating] = useState(false);
	const [calibrationMsg, setCalibrationMsg] = useState("");
	const log = useRef<HTMLDivElement>(null);
	const audio = useRef<HTMLAudioElement>(null);
	const modalClip = useRef<HTMLAudioElement | null>(null);
	const recorder = useRef<MediaRecorder | null>(null);
	const vadTimer = useRef<number | null>(null);
	const audioContext = useRef<AudioContext | null>(null);
	const micStream = useRef<MediaStream | null>(null);
	const micFill = useRef<HTMLSpanElement>(null);
	const dictatingRef = useRef(false);
	const warmed = useRef(false);
	const preloaded = useRef(false);
	const sessionId = useRef(0);
	const ttsQueue = useRef<Promise<void>>(Promise.resolve());
	const messagesRef = useRef(messages);
	// Composer readbacks share the message list but never appear in the chat.
	const hasChatMessages = messages.some((m) => !m.composer);

	useEffect(() => {
		// Check LM Studio once at launch; a later chat failure marks it offline.
		const checkLm = () =>
			invoke<string[]>("list_lm_models")
				.then((list) => {
					setLmUp(true);
					setLmModels(list);
					setChatModel((current) =>
						list.includes(current) ? current : (list[0] ?? current),
					);
					if (!warmed.current && list[0]) {
						warmed.current = true;
						invoke("warm_lm", { model: list[0] }).catch(() => {}); // preload LM Studio
					}
				})
				.catch(() => setLmUp(false)); // keep the free-text model input if LM Studio is down

		invoke<string[]>("list_tts_models")
			.then((list) => {
				setModels(list);
				if (!list.includes(model)) setModel(list[0] ?? model);
			})
			.catch(); // keep the free-text model input if VoiceStudio is down
		invoke<Voice[]>("list_voices")
			.then((list) => {
				setVoices(list);
				if (!list.some((v) => v.voice_id === voice))
					setVoice(list[0]?.voice_id ?? voice);
			})
			.catch(() => {});
		checkLm();
	}, []);

	// Chat needs LM Studio; when it is offline, open the composer instead.
	useEffect(() => {
		if (lmUp === false) setView("composer");
	}, [lmUp]);

	useEffect(() => {
		// Merge so the composer's cast settings survive a speech change.
		saveSettings({
			...loadSettings(),
			engine,
			model,
			voice,
			pocketVoice,
			chatModel,
			preloadVoices,
		});
	}, [engine, model, voice, pocketVoice, chatModel, preloadVoices]);

	// Warm the chosen VoiceStudio voices. Each voice is loaded by a tiny
	// synthesis request; the audio is discarded. One voice per call so the
	// status can name the voice being warmed.
	const warmVoices = useCallback(async () => {
		if (engine !== "voicestudio" || !model) return;
		const wanted = preloadVoices.filter((id) =>
			voices.some((v) => v.voice_id === id),
		);
		if (!wanted.length) return;
		setPreloadStatus("running");
		let failed = false;
		for (const [i, id] of wanted.entries()) {
			const name = voices.find((v) => v.voice_id === id)?.name ?? id;
			setPreloadProgress({ voice: name, left: wanted.length - i - 1 });
			try {
				await invoke("warm_voices", { model, voices: [id] });
			} catch {
				failed = true;
			}
		}
		setPreloadStatus(failed ? "error" : "done");
	}, [engine, model, preloadVoices, voices]);

	// Warm the chosen VoiceStudio voices once, as soon as their list arrives.
	useEffect(() => {
		if (preloaded.current) return;
		const wanted = preloadVoices.filter((id) =>
			voices.some((v) => v.voice_id === id),
		);
		if (!wanted.length) return;
		preloaded.current = true;
		warmVoices();
	}, [voices, engine, model, preloadVoices, warmVoices]);

	// Let the "voices ready" note fade; a failure stays long enough to notice.
	useEffect(() => {
		if (preloadStatus !== "done" && preloadStatus !== "error") return;
		const timer = setTimeout(() => {
			setPreloadStatus("idle");
			setPreloadProgress(null);
		}, 8000);
		return () => clearTimeout(timer);
	}, [preloadStatus]);

	// Dictation transcribes after a delay, so it must send against the latest thread.
	useEffect(() => {
		messagesRef.current = messages;
	}, [messages]);

	// Release the mic and level timer if the window closes mid-capture.
	useEffect(
		() => () => {
			dictatingRef.current = false;
			if (vadTimer.current !== null) clearInterval(vadTimer.current);
			micStream.current?.getTracks().forEach((t) => t.stop());
			audioContext.current?.close().catch(() => {});
		},
		[],
	);

	// Follow new output only while the reader is already at the bottom.
	useLayoutEffect(() => {
		const el = log.current;
		if (el && atBottom) el.scrollTop = el.scrollHeight;
	}, [messages, atBottom]);

	function onLogScroll() {
		const el = log.current;
		if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
	}

	function scrollToRecent() {
		const el = log.current;
		if (!el) return;
		el.scrollTop = el.scrollHeight;
		setAtBottom(true);
	}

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
	const clip = playback
		? messages[playback.msg]?.sentences?.[playback.index]?.url
		: undefined;

	useEffect(() => {
		if (audio.current) audio.current.volume = volume;
	}, [clip, volume]);

	// Playback drives the reveal: each sentence's text appears when its audio
	// actually starts, not when VoiceStudio returns it.
	useEffect(() => {
		// No playback: drop the reading mark.
		if (!playback) {
			setReadingLine(null);
			setReadRevealed(null);
			return;
		}
		const el = audio.current;
		if (!el || !clip || paused) return;
		const { msg, index } = playback;
		const sentence = messages[msg]?.sentences?.[index];
		// Remember the sentence that started, so a later import can resume here.
		if (sentence) saveProgress({ text: sentence.text, msg, index });
		// Mark the editor line this sentence came from so the composer shows
		// what is being read; sentences without a line clear the mark.
		setReadingLine(sentence?.line ?? null);
		// Only the composer readback reveals editor lines; other playback clears it.
		if (!messages[msg]?.composer) setReadRevealed(null);
		const show = () => {
			setMessages((old) =>
				old.map((m, i) =>
					i === msg && index + 1 > (m.revealed ?? 0)
						? { ...m, revealed: index + 1 }
						: m,
				),
			);
			// Composer readbacks reveal the editor line as its audio starts.
			if (sentence?.line !== undefined) setReadRevealed(sentence.line);
		};
		const next = () =>
			setPlayback((p) => (p ? { ...p, index: p.index + 1 } : p));
		el.addEventListener("playing", show);
		el.addEventListener("timeupdate", show);
		el.addEventListener("ended", next);
		// Blocked or unplayable: treat it like a pause so play can retry the clip.
		el.play().catch((err) => {
			if (err?.name !== "AbortError") setPaused(true);
		});
		return () => {
			el.removeEventListener("playing", show);
			el.removeEventListener("timeupdate", show);
			el.removeEventListener("ended", next);
		};
	}, [clip, playback?.msg, playback?.index, paused]);

	// A clip with no audio (its synthesis failed, or an import had none) is
	// skipped instead of stalling the replay.
	const clipMissing =
		!!playback &&
		messages[playback.msg]?.sentences?.[playback.index] !== undefined &&
		!messages[playback.msg]?.sentences?.[playback.index]?.url;
	useEffect(() => {
		if (!clipMissing) return;
		setPlayback((p) => (p ? { ...p, index: p.index + 1 } : p));
	}, [clipMissing, playback?.index]);

	// Show only up to the sentence being played; anything queued behind it stays
	// hidden, the same way a fresh reply reveals as it speaks.
	function revealUpTo(msg: number, index: number) {
		setMessages((old) =>
			old.map((m, i) =>
				i === msg
					? {
							...m,
							revealed: Math.min(m.revealed ?? index + 1, index + 1),
						}
					: m,
			),
		);
	}

	// Reveal every sentence so the user can scan the reply and pick one to play.
	function expandMessage(msg: number) {
		setMessages((old) =>
			old.map((m, i) =>
				i === msg ? { ...m, revealed: m.sentences?.length ?? m.revealed } : m,
			),
		);
	}

	function toggleMessage(msg: number) {
		const el = audio.current;
		modalClip.current?.pause(); // one voice at a time
		if (playback?.msg === msg && clip && el) {
			if (!el.paused) {
				setPaused(true); // keep `revealed` where it stopped
				el.pause();
				return;
			}
			// Resume the paused sentence; hide whatever is still queued after it.
			setPaused(false);
			revealUpTo(msg, playback.index);
			el.play().catch(() => {});
			return;
		}
		// A finished or different message replays from the top with its text
		// hidden again, reusing the clips already generated.
		setMessages((old) =>
			old.map((m, i) => (i === msg ? { ...m, revealed: 0 } : m)),
		);
		setPlayback({ msg, index: 0 }); // replay this message from the top
		setPaused(false);
	}

	// Resume from a sentence the user picked. Earlier text stays visible.
	function playFrom(msg: number, index: number) {
		const el = audio.current;
		modalClip.current?.pause();
		if (playback?.msg === msg && playback.index === index && el) {
			setPaused(false);
			el.play().catch(() => {});
			return;
		}
		revealUpTo(msg, index);
		setPlayback({ msg, index });
		setPaused(false);
	}

	async function synthesize(input: string, voiceOverride?: string) {
		setTtsBusy((n) => n + 1);
		try {
			return engine === "pocket"
				? await invoke<ArrayBuffer>("synthesize_pocket", {
						text: input,
						voice: voiceOverride ?? pocketVoice,
					})
				: await invoke<ArrayBuffer>("synthesize_speech", {
						model,
						voice: voiceOverride ?? voice,
						input,
					});
		} finally {
			setTtsBusy((n) => n - 1);
		}
	}

	async function synthesizeClip(input: string, voiceOverride?: string) {
		const wav = await synthesize(input, voiceOverride);
		// shortcut: clips are kept for the whole session in memory; add an eviction cap if long sessions exhaust memory
		return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
	}

	// One TTS request at a time, in sentence order. Each sentence is stored with
	// its audio; the bubble reveals its text when that audio starts playing.
	function enqueueSpeech(
		msg: number,
		sentence: string,
		voiceOverride?: string,
		reader?: string,
		line?: number,
	) {
		setPendingTts((old) => ({ ...old, [msg]: (old[msg] ?? 0) + 1 }));
		ttsQueue.current = ttsQueue.current.then(async () => {
			let url: string | null = null;
			try {
				url = await synthesizeClip(sentence, voiceOverride);
			} catch (err) {
				setError(String(err));
			}
			setMessages((old) =>
				old.map((m, i) =>
					i === msg
						? {
								...m,
								content: m.content ? `${m.content} ${sentence}` : sentence,
								sentences: [
									...(m.sentences ?? []),
									{ text: sentence, url: url ?? "", reader, line },
								],
							}
						: m,
				),
			);
			setPendingTts((old) => {
				const left = (old[msg] ?? 1) - 1;
				const next = { ...old };
				if (left > 0) next[msg] = left;
				else delete next[msg];
				return next;
			});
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

	function send(e: React.FormEvent) {
		e.preventDefault();
		if (recording || dictating) return;
		sendText(draft);
	}

	// speak = false streams the raw reply into the bubble without reading it aloud.
	async function sendText(input: string, speak = true) {
		const content = input.trim();
		if (!content || !chatModel) return;
		setMode(speak ? "chat" : "stream");
		const thread: ChatMessage[] = [
			...messagesRef.current,
			{ role: "user", content },
		];
		const at = thread.length; // index of the assistant message in the new list
		const nextMessages: ChatMessage[] = [
			...thread,
			{ role: "assistant", content: "" },
		];
		// Keep the ref current so a second send in the same tick does not drop this reply.
		messagesRef.current = nextMessages;
		setMessages(nextMessages);
		setDraft("");
		setBusy(true);
		setStreaming((old) => [...old, at]);
		setError("");
		if (speak) {
			// If an earlier reply is still streaming or waiting on TTS, let it keep
			// the floor instead of jumping to the newest message.
			const playbackActive = holdsPlayback(
				playback,
				playback ? (messages[playback.msg]?.sentences?.length ?? 0) : 0,
				playback ? streaming.includes(playback.msg) : false,
				playback ? (pendingTts[playback.msg] ?? 0) : 0,
			);
			if (!playbackActive) {
				setPlayback({ msg: at, index: 0 }); // speak this reply as it streams
				setPaused(false);
				modalClip.current?.pause();
			}
		}
		// Readbacks are local speech, not part of the conversation sent to LM Studio.
		const history = thread.filter((m) => !m.readback);

		let full = "";
		let pending = "";
		const channel = new Channel<ChatEvent>();
		channel.onmessage = (ev) => {
			if (ev.delta) {
				const delta = ev.delta;
				full += delta;
				if (speak) {
					pending += delta;
					// The bubble is filled by enqueueSpeech, one ready sentence at a time.
					const [ready, rest] = takeSentences(pending);
					pending = rest;
					ready.forEach((s) => enqueueSpeech(at, s));
				} else {
					setMessages((old) =>
						old.map((m, i) =>
							i === at ? { ...m, content: m.content + delta } : m,
						),
					);
				}
			}
			if (speak && ev.done && pending.trim()) {
				enqueueSpeech(at, pending.trim());
				pending = "";
			}
		};

		try {
			await invoke("chat_completion_stream", {
				model: chatModel,
				messages: history,
				onEvent: channel,
			});
		} catch (err) {
			// An HTTP error means LM Studio answered; anything else means it went away.
			if (!String(err).startsWith("LM Studio error ")) setLmUp(false);
			if (!full) {
				setMessages((old) => old.slice(0, at));
				if (speak) setPlayback((p) => (p?.msg === at ? null : p));
			}
			setError(String(err));
		} finally {
			setStreaming((old) => old.filter((i) => i !== at));
			setBusy(false);
		}
	}

	// Play a composer readback from already-cast speech segments.
	function readAloud(segments: SpeechSegment[], fromLine: number) {
		if (segments.length === 0 || busy) return;
		setMode("readback");
		const at = messages.length;
		setMessages([
			...messages,
			{ role: "assistant", content: "", readback: true, composer: true },
		]);
		setError("");
		setPlayback({ msg: at, index: 0 });
		// Composer readbacks hide lines until they are read.
		setReadRevealed(fromLine - 1);
		setPaused(false);
		modalClip.current?.pause();
		segments.forEach(({ text, voice, reader, line }) =>
			enqueueSpeech(at, text, voice, reader, line),
		);
	}

	// Dictation stays on across utterances: each pause transcribes and sends,
	// then the same mic listens again until the user turns the mode off.
	async function toggleDictation() {
		if (dictatingRef.current) {
			stopDictation();
			return;
		}
		setError("");
		dictatingRef.current = true;
		setDictating(true);
		const id = ++sessionId.current;
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true },
			});
		} catch (err) {
			dictatingRef.current = false;
			setDictating(false);
			setError(String(err));
			return;
		}
		if (!dictatingRef.current || sessionId.current !== id) {
			stream.getTracks().forEach((t) => t.stop());
			return;
		}
		micStream.current = stream;
		try {
			const ctx = new AudioContext();
			audioContext.current = ctx;
			if (ctx.state === "suspended") await ctx.resume();
			const analyser = ctx.createAnalyser();
			analyser.fftSize = 2048;
			ctx.createMediaStreamSource(stream).connect(analyser);
			if (!dictatingRef.current || sessionId.current !== id) return;
			listenForUtterance(stream, analyser, id);
		} catch (err) {
			stopDictation();
			setError(String(err));
		}
	}

	function listenForUtterance(
		stream: MediaStream,
		analyser: AnalyserNode,
		id: number,
	) {
		const chunks: Blob[] = [];
		const mr = new MediaRecorder(stream);
		recorder.current = mr;
		mr.ondataavailable = (e) => {
			if (e.data.size) chunks.push(e.data);
		};
		mr.onstop = async () => {
			if (recorder.current === mr) recorder.current = null;
			if (sessionId.current === id) {
				setRecording(false);
				setTranscribing(true);
			}
			try {
				const audio = new Blob(chunks, { type: mr.mimeType });
				const text = await invoke<string>(
					"transcribe_speech",
					await audio.arrayBuffer(),
					{
						headers: { "x-audio-type": audio.type },
					},
				);
				if (text.trim()) await sendText(text);
				else setError("No speech detected.");
			} catch (err) {
				setError(String(err));
			} finally {
				if (sessionId.current === id) setTranscribing(false);
				if (dictatingRef.current && sessionId.current === id) {
					listenForUtterance(stream, analyser, id);
				}
			}
		};

		const samples = new Float32Array(analyser.fftSize);
		const startedAt = performance.now();
		let heardSpeech = false;
		let lastLoudAt = startedAt;
		vadTimer.current = window.setInterval(() => {
			analyser.getFloatTimeDomainData(samples);
			const now = performance.now();
			const level = rms(samples);
			// Written straight to the DOM: 20 updates a second must not re-render the log.
			if (micFill.current) {
				micFill.current.style.transform = `scaleX(${meterFill(level, silenceThreshold)})`;
			}
			if (level >= silenceThreshold) {
				heardSpeech = true;
				lastLoudAt = now;
			}
			if (
				(heardSpeech && now - lastLoudAt >= SILENCE_MS) ||
				now - startedAt >= MAX_RECORDING_MS
			) {
				stopUtterance();
			}
		}, 50);

		mr.start();
		setRecording(true);
	}

	function stopUtterance() {
		if (vadTimer.current !== null) {
			clearInterval(vadTimer.current);
			vadTimer.current = null;
		}
		if (recorder.current?.state === "recording") recorder.current.stop();
	}

	function stopDictation() {
		dictatingRef.current = false;
		setDictating(false);
		setRecording(false);
		setTranscribing(false);
		sessionId.current++;
		stopUtterance();
		micStream.current?.getTracks().forEach((t) => t.stop());
		micStream.current = null;
		audioContext.current?.close().catch(() => {});
		audioContext.current = null;
	}

	// Measures the room while the user stays quiet, then stores the threshold.
	async function calibrateSilenceLevel() {
		setError("");
		setCalibrationMsg("");
		setCalibrating(true);
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true },
			});
		} catch (err) {
			setCalibrating(false);
			setError(String(err));
			return;
		}
		let ctx: AudioContext | null = null;
		try {
			ctx = new AudioContext();
			if (ctx.state === "suspended") await ctx.resume();
			const analyser = ctx.createAnalyser();
			analyser.fftSize = 2048;
			ctx.createMediaStreamSource(stream).connect(analyser);
			const samples = new Float32Array(analyser.fftSize);
			const readings: number[] = [];
			await new Promise<void>((resolve) => {
				const startedAt = performance.now();
				const timer = window.setInterval(() => {
					analyser.getFloatTimeDomainData(samples);
					readings.push(rms(samples));
					if (performance.now() - startedAt >= 2500) {
						clearInterval(timer);
						resolve();
					}
				}, 50);
			});
			const threshold = calibrateSilence(readings);
			setSilenceThreshold(threshold);
			saveSilenceThreshold(threshold);
			setCalibrationMsg("Silence threshold saved.");
		} catch (err) {
			setError(String(err));
		} finally {
			stream.getTracks().forEach((t) => t.stop());
			await ctx?.close().catch(() => {});
			setCalibrating(false);
		}
	}

	const voiceName =
		engine === "pocket"
			? pocketVoice
			: (voices.find((v) => v.voice_id === voice)?.name ?? voice);
	const isSpeaking = (i: number) => playback?.msg === i && !!clip && !paused;
	const isLoading = (i: number) =>
		streaming.includes(i) || (pendingTts[i] ?? 0) > 0;
	// A composer readback is still reading while sentences remain or TTS is
	// still arriving; the composer offers Pause/Resume for it.
	const composerReading =
		playback !== null &&
		messages[playback.msg]?.composer === true &&
		(playback.index < (messages[playback.msg]?.sentences?.length ?? 0) ||
			(pendingTts[playback.msg] ?? 0) > 0);

	// Voice ids and labels the composer offers for the narrator and cast.
	const voiceOptions =
		engine === "pocket"
			? POCKET_VOICES.map(([id, language]) => ({
					id,
					label: `${id} (${language})`,
				}))
			: voices.length > 0
				? voices.map((v) => ({ id: v.voice_id, label: v.name }))
				: [{ id: voice, label: voice || "default" }];
	const defaultVoice = engine === "pocket" ? pocketVoice : voice;

	return (
		<main className="container">
			<header className="topbar">
				<h1>StoryChatter</h1>
				{preloadStatus !== "idle" && (
					<span
						className={`preload-status ${preloadStatus}`}
						role="status"
						aria-live="polite"
					>
						{preloadStatus === "running"
							? preloadProgress
								? `Warming ${preloadProgress.voice}…${
										preloadProgress.left ? ` ${preloadProgress.left} left` : ""
									}`
								: "Warming voices…"
							: preloadStatus === "done"
								? "Voices ready"
								: "Voice pre-load failed"}
					</span>
				)}
			</header>

			<nav className="tabs" role="tablist" aria-label="View">
				<button
					type="button"
					role="tab"
					aria-selected={view === "chat"}
					onClick={() => setView("chat")}
				>
					Chat
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={view === "composer"}
					onClick={() => setView("composer")}
				>
					Composer
				</button>
			</nav>

			{error && !settingsOpen && <p className="error">{error}</p>}

			{clip && <audio ref={audio} src={clip} />}

			<form className="chat" hidden={view !== "chat"} onSubmit={send}>
					<div className="log-wrap">
						<div className="log" ref={log} onScroll={onLogScroll}>
							{messages.map((m, i) =>
								m.composer ? null : (
									<div
										key={i}
										className={`msg ${m.role}${readOut(m, i, playback, busy, ttsBusy) ? " read-out" : ""}`}
									>
										<strong>
											{m.role === "user"
												? "You"
												: m.readback
													? "Readback"
													: voiceName}
										</strong>
										<div>
											{m.sentences?.length ? (
												m.sentences.slice(0, m.revealed ?? 0).map((s, k) => (
													<div className="sentence" key={k}>
														{showReaders && s.reader && (
															<span
																className="sentence-reader"
																title={`Read by ${s.reader}`}
																style={
																	{
																		"--reader-h": readerHue(s.reader),
																	} as React.CSSProperties
																}
															>
																{s.reader}
															</span>
														)}
														<p
															className={
																sentenceRead(m, i, k, playback, busy, ttsBusy)
																	? "read"
																	: undefined
															}
														>
															{s.text}
														</p>
														{s.url && (
															<button
																type="button"
																className="sentence-play"
																aria-label={`Play from sentence ${k + 1}`}
																title="Play from here"
																onClick={() => playFrom(i, k)}
															>
																<svg
																	viewBox="0 0 24 24"
																	width="12"
																	height="12"
																	fill="currentColor"
																	aria-hidden="true"
																>
																	<path d="M8 5v14l11-7z" />
																</svg>
															</button>
														)}
													</div>
												))
											) : (
												<p className={isLoading(i) ? "reading" : ""}>
													{m.content}
												</p>
											)}
										</div>
										{m.role === "assistant" &&
										(m.sentences?.some((s) => s.url) || isLoading(i)) ? (
											<div className="msg-foot">
												{m.sentences?.some((s) => s.url) ? (
													<button
														type="button"
														className="msg-play"
														aria-label={
															isSpeaking(i) ? "Pause" : "Replay message"
														}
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
												{m.sentences &&
												(m.revealed ?? 0) < m.sentences.length ? (
													<button
														type="button"
														className="msg-play msg-expand"
														aria-label="Show all sentences"
														title="Show all sentences"
														onClick={() => expandMessage(i)}
													>
														<svg
															viewBox="0 0 24 24"
															width="16"
															height="16"
															fill="currentColor"
															aria-hidden="true"
														>
															<path d="M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6z" />
														</svg>
													</button>
												) : null}
												{sentencesLeft(m, i, playback) > 0 ? (
													<span
														className="msg-count"
														title="Sentences left to play"
													>
														{sentencesLeft(m, i, playback)} left
													</span>
												) : null}
												{isLoading(i) ? (
													<DecibelMeter
														label={
															engine === "pocket"
																? "Pocket TTS is generating speech"
																: "VoiceStudio is generating speech"
														}
													/>
												) : null}
											</div>
										) : null}
									</div>
								),
							)}
							{!hasChatMessages && (
								<div className="empty">
									<svg
										className="empty-mark"
										viewBox="0 0 48 48"
										fill="none"
										aria-hidden="true"
									>
										<rect
											x="6"
											y="20"
											width="4"
											height="8"
											rx="2"
											fill="currentColor"
											opacity=".45"
										/>
										<rect
											x="14"
											y="14"
											width="4"
											height="20"
											rx="2"
											fill="currentColor"
											opacity=".65"
										/>
										<rect
											x="22"
											y="8"
											width="4"
											height="32"
											rx="2"
											fill="currentColor"
										/>
										<rect
											x="30"
											y="16"
											width="4"
											height="16"
											rx="2"
											fill="currentColor"
											opacity=".65"
										/>
										<rect
											x="38"
											y="21"
											width="4"
											height="6"
											rx="2"
											fill="currentColor"
											opacity=".45"
										/>
									</svg>
									<p className="hint">
										{lmUp === false
											? "LM Studio is offline - readback only."
											: chatModel
												? `Replies are spoken with "${voiceName}".`
												: "No chat model selected - open settings to pick one."}
									</p>
									<p className="empty-tip">
										Messages and generated audio stay on this machine.
									</p>
								</div>
							)}
						</div>
						{!atBottom && (
							<button
								type="button"
								className="jump-recent"
								onClick={scrollToRecent}
							>
								Go to recent
							</button>
						)}
					</div>

					<div className="composer">
						{(recording || transcribing) && (
							<p className="dictation-status" aria-live="polite">
								{recording ? (
									<>
										<span className="rec-dot" aria-hidden="true" /> Listening…
										<span
											className="mic-meter"
											title={`Silence threshold: ${(silenceThreshold * 100).toFixed(1)}%`}
											aria-hidden="true"
										>
											<span className="mic-fill" ref={micFill} />
											<span
												className="mic-threshold"
												style={{ left: `${METER_THRESHOLD_PERCENT}%` }}
											/>
										</span>
										pause to send
									</>
								) : (
									<>
										<DecibelMeter label="Transcribing speech" /> Transcribing…
									</>
								)}
							</p>
						)}
						<div className="chatbox">
							<div className="fab-menu">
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
							</div>

							<textarea
								aria-label="Message"
								rows={2}
								placeholder="Type a message or paste a story…"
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
										if (mode === "stream") sendText(draft, false);
										else e.currentTarget.form?.requestSubmit();
									}
								}}
								required
							/>
							<div className={`actions${lmUp === false ? " solo" : ""}`}>
								{lmUp !== false && (
									<>
										<button
											type="submit"
											className={`fab send${mode === "chat" ? " active" : ""}`}
											aria-label="Send to chat"
											title="Send to chat — Enter uses the active mode"
											disabled={
												busy || dictating || !draft.trim() || !chatModel
											}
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
											className={`fab stream${mode === "stream" ? " active" : ""}`}
											aria-label="Stream reply from LM Studio"
											title="Stream reply as text — Enter uses the active mode"
											onClick={() => sendText(draft, false)}
											disabled={
												busy || dictating || !draft.trim() || !chatModel
											}
										>
											<svg
												viewBox="0 0 24 24"
												width="18"
												height="18"
												fill="currentColor"
												aria-hidden="true"
											>
												<path d="M13 2 4 14h6l-1 8 9-12h-6z" />
											</svg>
										</button>
									</>
								)}
								{lmUp === true && (
									<>
										<button
											type="button"
											className={`fab dictation${dictating ? " active" : ""}${recording ? " recording" : ""}`}
											aria-label={
												dictating ? "Stop dictation" : "Start dictation"
											}
											title={
												dictating
													? "Stop dictation"
													: "Dictate messages hands-free"
											}
											onClick={toggleDictation}
											disabled={!chatModel}
										>
											<svg
												viewBox="0 0 24 24"
												width="18"
												height="18"
												fill="currentColor"
												aria-hidden="true"
											>
												<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z" />
												<path d="M19 11a7 7 0 0 1-14 0H3a9 9 0 0 0 8 8.94V23h2v-3.06A9 9 0 0 0 21 11h-2z" />
											</svg>
										</button>
									</>
								)}
							</div>
						</div>
					</div>
				</form>
			<div className="composer-view" hidden={view !== "composer"}>
				<Composer
					voiceOptions={voiceOptions}
					defaultVoice={defaultVoice}
					readingLine={readingLine}
					readRevealed={readRevealed}
					composerReading={composerReading}
					playback={playback}
					paused={paused}
					busy={busy}
					chatModel={chatModel}
					setError={setError}
					toggleMessage={toggleMessage}
					readAloud={readAloud}
				/>
			</div>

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
								TTS engine
								<select
									value={engine}
									onChange={(e) =>
										setEngine(e.target.value as "voicestudio" | "pocket")
									}
								>
									<option value="pocket">Pocket TTS</option>
									<option value="voicestudio">VoiceStudio</option>
								</select>
							</label>
							{engine === "voicestudio" ? (
								<>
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
									<div className="preload-picker">
										<span>Pre-load on launch</span>
										<div className="preload-list">
											{voices.map((v) => (
												<label key={v.voice_id} className="preload-option">
													<input
														type="checkbox"
														checked={preloadVoices.includes(v.voice_id)}
														onChange={(e) =>
															setPreloadVoices((old) =>
																e.target.checked
																	? [...old, v.voice_id]
																	: old.filter((id) => id !== v.voice_id),
															)
														}
													/>
													{v.name}
												</label>
											))}
										</div>
										<span className="calibration-info">
											Voices to warm when the app starts. Select none to skip.
										</span>
									</div>
								</>
							) : (
								<label>
									Pocket voice
									<select
										value={pocketVoice}
										onChange={(e) => setPocketVoice(e.target.value)}
									>
										{POCKET_VOICES.map(([id, language]) => (
											<option key={id} value={id}>
												{id} ({language})
											</option>
										))}
									</select>
									<span className="calibration-info">
										Bundled on Windows; on macOS run `pocket-tts serve`. The
										first launch downloads ~440 MB.
									</span>
								</label>
							)}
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
							<div className="calibrate">
								<span>Dictation silence</span>
								<button
									type="button"
									onClick={calibrateSilenceLevel}
									disabled={calibrating || busy || recording}
								>
									{calibrating ? "Listening to the room…" : "Calibrate silence"}
								</button>
								<span className="calibration-info">
									{calibrating
										? "Stay quiet for a few seconds."
										: `Silence threshold: ${(silenceThreshold * 100).toFixed(1)}%`}
								</span>
								{calibrationMsg && (
									<span className="calibration-info">{calibrationMsg}</span>
								)}
							</div>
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
										<DecibelMeter
											label={
												engine === "pocket"
													? "Pocket TTS is generating speech"
													: "VoiceStudio is generating speech"
											}
										/>{" "}
										Generating…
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
