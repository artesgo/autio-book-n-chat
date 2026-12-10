import { Channel, invoke } from "@tauri-apps/api/core";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "./App.css";
import {
	chapterLines,
	newChapter,
	parseProject,
	serializeProject,
	type Chapter,
	type ChapterLine,
	type PlotEdge,
} from "./chapters";
import {
	addCharacter,
	applyPersonas,
	findCharacter,
	nameKey,
	projectCharacters,
	removeMoniker,
	setPersona,
	storyName,
	type CharacterBook,
} from "./characters";
import {
	calibrateSilence,
	METER_THRESHOLD_PERCENT,
	meterFill,
	rms,
} from "./dictation";
import {
	findSentence,
	holdsPlayback,
	readOut,
	sentenceRead,
	sentencesLeft,
	type Playback,
} from "./playback";
import { PlotMap } from "./PlotMap";
import { applyReword, lineBody, rewordPrompt } from "./reword";
import { takeSentences } from "./sentences";
import {
	base64ToBytes,
	bytesToBase64,
	parseSession,
	SESSION_FORMAT,
	SESSION_VERSION,
	type SessionFile,
} from "./session";
import {
	loadProgress,
	loadReaders,
	loadSettings,
	loadSilenceThreshold,
	loadVolume,
	saveProgress,
	saveReaders,
	saveSettings,
	saveSilenceThreshold,
	saveVolume,
} from "./settings";
import { parseStory } from "./story";

// A pause this long after speech ends the utterance and sends it to transcribe.
const SILENCE_MS = 1200;
const MAX_RECORDING_MS = 60_000;
// Cast-row value that hands a line back to the narrator instead of a character.
const NARRATOR_OPTION = "__narrator";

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
type ChatEvent = { delta?: string | null; done: boolean };

// Stable color per character, so a name reads the same everywhere it appears.
const READER_HUES = [212, 265, 320, 178, 28, 292, 198, 340];
function readerHue(name: string) {
	const hash = Array.from(name).reduce(
		(h, ch) => (h * 31 + (ch.codePointAt(0) ?? 0)) % 360,
		0,
	);
	return READER_HUES[hash % READER_HUES.length];
}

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
	const [narratorVoice, setNarratorVoice] = useState(
		() => loadSettings().narratorVoice ?? "",
	);
	const [characterVoices, setCharacterVoices] = useState<CharacterBook>(
		() => loadSettings().characterVoices ?? {},
	);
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
	const [charactersOpen, setCharactersOpen] = useState(false);
	// A story name waiting to be cast, with the voice the user picked for it.
	const [pendingMoniker, setPendingMoniker] = useState<{
		name: string;
		voice: string;
	} | null>(null);
	// A pasted line holding newlines, offered as a split into story lines.
	const [splitOffer, setSplitOffer] = useState<{
		index: number;
		text: string;
		count: number;
	} | null>(null);
	const [newCharacter, setNewCharacter] = useState("");
	const [newCharacterVoice, setNewCharacterVoice] = useState("");
	const [text, setText] = useState("Hello from VoiceStudio.");
	const [models, setModels] = useState<string[]>([]);
	const [voices, setVoices] = useState<Voice[]>([]);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [savingStory, setSavingStory] = useState(false);
	const [loadingStory, setLoadingStory] = useState(false);
	const [volume, setVolume] = useState(loadVolume);
	const [ttsBusy, setTtsBusy] = useState(0);
	const [pendingTts, setPendingTts] = useState<Record<number, number>>({});
	const [streaming, setStreaming] = useState<number[]>([]);
	const [showReaders, setShowReaders] = useState(loadReaders);

	const [lmModels, setLmModels] = useState<string[]>([]);
	const [chatModel, setChatModel] = useState(
		() => loadSettings().chatModel ?? "",
	);
	// null = not checked yet; false hides chat/dictation, leaving readback only.
	const [lmUp, setLmUp] = useState<boolean | null>(null);
	const [vsUp, setVsUp] = useState<boolean | null>(null);
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [draft, setDraft] = useState("");
	// The composer is a separate workspace from the chat; each keeps its own text.
	const [view, setView] = useState<"chat" | "composer">("chat");
	// One editor per story line, so each line can be played from.
	const [chapters, setChapters] = useState<Chapter[]>(() => [
		newChapter("Chapter 1"),
	]);
	const [activeChapterId, setActiveChapterId] = useState(chapters[0].id);
	const activeChapter =
		chapters.find((c) => c.id === activeChapterId) ?? chapters[0];
	// Strings between plot beats; the notes themselves live on their chapter.
	const [plotEdges, setPlotEdges] = useState<PlotEdge[]>([]);
	const [plotOpen, setPlotOpen] = useState(false);
	// Per editor line: a reword is in flight, and the one line it can undo.
	const [rewordBusy, setRewordBusy] = useState<Record<number, boolean>>({});
	const [rewordUndo, setRewordUndo] = useState<{
		chapter: string;
		index: number;
		before: string;
		after: string;
	} | null>(null);
	const storyLines = activeChapter.lines;
	// The project file this story was last saved to or loaded from, for autosave.
	const [storyPath, setStoryPath] = useState<string | null>(null);
	const projectRef = useRef({ path: null as string | null, json: "" });
	const savedProject = useRef<string | null>(null);
	const projectJson = useMemo(
		() =>
			serializeProject(
				chapters,
				activeChapter.id,
				plotEdges,
				projectCharacters(characterVoices),
			),
		[chapters, activeChapter.id, plotEdges, characterVoices],
	);
	const storyLinesRef = useRef(storyLines);
	useEffect(() => {
		storyLinesRef.current = storyLines;
	}, [storyLines]);
	// Keep the autosave timer pointed at the newest state without resetting it.
	useEffect(() => {
		projectRef.current = { path: storyPath, json: projectJson };
	}, [storyPath, projectJson]);
	// Autosave: rewrite the known project file only when it has changed.
	useEffect(() => {
		const timer = setInterval(() => {
			const { path, json } = projectRef.current;
			if (!path || json === savedProject.current) return;
			invoke("save_story_to", { path, contents: json }).then(
				() => {
					savedProject.current = json;
				},
				() => {},
			);
		}, 5 * 60 * 1000);
		return () => clearInterval(timer);
	}, []);
	// Edit the open chapter's lines without disturbing the others.
	function setStoryLines(
		update: ChapterLine[] | ((old: ChapterLine[]) => ChapterLine[]),
	) {
		setChapters((old) =>
			old.map((chapter) =>
				chapter.id === activeChapter.id
					? {
							...chapter,
							lines:
								typeof update === "function" ? update(chapter.lines) : update,
						}
					: chapter,
			),
		);
	}
	const story = useMemo(
		() => storyLines.map((line) => line.text).join("\n"),
		[storyLines],
	);
	const hasStory = chapters.some((c) =>
		c.lines.some((line) => line.text.trim()),
	);
	const knownMonikers = useMemo(
		() => Object.values(characterVoices).flatMap((c) => c.names),
		[characterVoices],
	);
	const activeText = view === "composer" ? story : draft;
	const storyCast = useMemo(
		() => parseStory(activeText, knownMonikers),
		[activeText, knownMonikers],
	);
	// The auto-detected speaker for each composer line, from the same parse the
	// cast panel uses. A line with several parts shows its first spoken one.
	const lineSpeakers = useMemo(() => {
		const speakers: (string | null)[] = storyLines.map(() => null);
		storyCast.lines.forEach((line, i) => {
			const at = storyCast.lineSources[i];
			if (line.speaker && at < speakers.length && speakers[at] === null)
				speakers[at] = line.speaker;
		});
		return speakers;
	}, [storyCast, storyLines]);
	const [playback, setPlayback] = useState<Playback | null>(null);
	// Editor line currently being read aloud, so the composer can mark it.
	const [readingLine, setReadingLine] = useState<number | null>(null);
	// Editor lines revealed during a composer readback; null hides nothing.
	const [readRevealed, setReadRevealed] = useState<number | null>(null);
	const [paused, setPaused] = useState(false);
	const [atBottom, setAtBottom] = useState(true);
	// The composer's line list follows the same bottom-anchored behavior.
	const [storyAtBottom, setStoryAtBottom] = useState(true);
	const [mode, setMode] = useState<"chat" | "stream" | "readback">("chat");
	const [recording, setRecording] = useState(false);
	const [transcribing, setTranscribing] = useState(false);
	const [dictating, setDictating] = useState(false);
	const [silenceThreshold, setSilenceThreshold] =
		useState(loadSilenceThreshold);
	const [calibrating, setCalibrating] = useState(false);
	const [calibrationMsg, setCalibrationMsg] = useState("");
	const log = useRef<HTMLDivElement>(null);
	const storyLog = useRef<HTMLDivElement>(null);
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
	const lineRefs = useRef<(HTMLTextAreaElement | null)[]>([]);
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
				setVsUp(true);
				if (!list.includes(model)) setModel(list[0] ?? model);
			})
			.catch(() => setVsUp(false)); // keep the free-text model input if VoiceStudio is down
		invoke<Voice[]>("list_voices")
			.then((list) => {
				setVoices(list);
				if (!list.some((v) => v.voice_id === voice))
					setVoice(list[0]?.voice_id ?? voice);
			})
			.catch(() => {});
		checkLm();
	}, []);

	useEffect(() => {
		saveSettings({
			engine,
			model,
			voice,
			pocketVoice,
			chatModel,
			narratorVoice,
			preloadVoices,
			characterVoices,
		});
	}, [
		engine,
		model,
		voice,
		pocketVoice,
		chatModel,
		narratorVoice,
		preloadVoices,
		characterVoices,
	]);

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

	// Composer readback reveals lines at the bottom; follow them the same way
	// the chat log follows new messages, while the reader stays at the bottom.
	useLayoutEffect(() => {
		const el = storyLog.current;
		if (el && storyAtBottom) el.scrollTop = el.scrollHeight;
	}, [readRevealed, storyAtBottom]);

	function onStoryScroll() {
		const el = storyLog.current;
		if (el)
			setStoryAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
	}

	function scrollToRecent() {
		const el = log.current;
		if (!el) return;
		el.scrollTop = el.scrollHeight;
		setAtBottom(true);
	}

	useEffect(() => {
		if (!settingsOpen && !charactersOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setSettingsOpen(false);
				setCharactersOpen(false);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [settingsOpen, charactersOpen]);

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

	// Speak story lines into a new readback message, starting at input line
	// `fromLine`. The whole text is parsed so cross-line attribution stays intact.
	function perform(
		lines: string[],
		fromLine = 0,
		clearDraft = false,
		composer = false,
	) {
		const text = lines.join("\n").trim();
		if (!text || busy) return;
		if (!lines.slice(fromLine).some((line) => line.trim())) return;
		setMode("readback");
		const parsed = parseStory(text, knownMonikers);
		// Parsing is a forward pass, so parsing the lines above a line tells us
		// how many parsed lines come before it.
		const before =
			fromLine > 0
				? parseStory(lines.slice(0, fromLine).join("\n"), knownMonikers).lines
						.length
				: 0;
		const at = messages.length;
		setMessages([
			...messages,
			{ role: "assistant", content: "", readback: true, composer },
		]);
		if (clearDraft) setDraft("");
		setError("");
		setPlayback({ msg: at, index: 0 });
		// Composer readback hides lines until they are read; others show all.
		setReadRevealed(composer ? fromLine - 1 : null);
		setPaused(false);
		modalClip.current?.pause();
		// Plain text keeps the old behavior: the whole draft with the current voice.
		if (parsed.characters.length === 0) {
			const [sentences] = takeSentences(
				`${lines.slice(fromLine).join("\n")}\n`, // flushes the last sentence
			);
			sentences.forEach((s) => enqueueSpeech(at, s));
			return;
		}
		// Cast story lines; unlabelled lines and `Narrator:` use the narrator voice.
		parsed.lines.slice(before).forEach((line, j) => {
			const voice = line.speaker
				? characterVoiceId(line.speaker)
				: narratorVoiceId;
			// Only a saved character gets a reader label; narrator lines stay bare.
			const reader = line.speaker
				? findCharacter(characterVoices, line.speaker)?.character.names[0]
				: undefined;
			// A character line or a quote is one clip, so its prosody stays
			// unbroken; narration is still split sentence by sentence.
			// shortcut: a very long quote is one TTS request; split it if a provider caps input length.
			const whole = line.speaker !== null || /^["“]/.test(line.text);
			const sentences = whole
				? [line.text]
				: takeSentences(`${line.text}\n`)[0]; // flushes the last sentence
			// Composer readbacks carry the editor line so the composer can
			// mark the line being read; chat readbacks have no editor line.
			const editorLine = composer ? parsed.lineSources[before + j] : undefined;
			sentences.forEach((s) => enqueueSpeech(at, s, voice, reader, editorLine));
		});
	}

	// Speak the composer's story from one of its lines. Struck lines become
	// blanks, so the parser and the sentence offsets skip them.
	function playStory(fromLine = 0) {
		perform(
			storyLines.map((line) => (line.struck ? "" : line.text)),
			fromLine,
			false,
			true,
		);
	}

	// Hand a line to a different speaker by rewriting its `Name:` prefix. The
	// parser, the readback voice and the reword persona all follow the new text.
	function setLineSpeaker(index: number, value: string) {
		const line = storyLines[index];
		if (!line) return;
		const speaker = value === NARRATOR_OPTION ? "Narrator" : value;
		const text = `${speaker}: ${lineBody(line.text)}`;
		if (text === line.text) return;
		setStoryLines((old) =>
			old.map((l, k) => (k === index ? { ...l, text } : l)),
		);
	}

	// Rewrite one line with the speaker's persona. The `Name:` prefix and quotes
	// stay outside the model's reach so casting keeps working.
	async function rewordLine(index: number) {
		const line = storyLinesRef.current[index];
		if (!line || line.struck || !line.text.trim() || rewordBusy[index]) return;
		if (!chatModel) {
			setError("Choose a chat model in Speech settings before rewording.");
			return;
		}
		const speaker = lineSpeakers[index] ?? null;
		const persona = (speaker && findCharacter(characterVoices, speaker)?.character) || {};
		const { system, user } = rewordPrompt(lineBody(line.text), speaker, persona);
		setRewordBusy((old) => ({ ...old, [index]: true }));
		setError("");
		try {
			let reply = "";
			const channel = new Channel<ChatEvent>();
			channel.onmessage = (ev) => {
				if (ev.delta) reply += ev.delta;
			};
			await invoke("chat_completion_stream", {
				model: chatModel,
				messages: [{ role: "user", content: user }],
				system,
				onEvent: channel,
			});
			const next = applyReword(line.text, reply, speaker);
			if (!next || next === line.text) {
				setError("The model made no change.");
				return;
			}
			setRewordUndo({
				chapter: activeChapter.id,
				index,
				before: line.text,
				after: next,
			});
			setStoryLines((old) =>
				old.map((l, k) =>
					k === index && l.text === line.text ? { ...l, text: next } : l,
				),
			);
		} catch (err) {
			setError(String(err));
		} finally {
			setRewordBusy((old) => {
				const next = { ...old };
				delete next[index];
				return next;
			});
		}
	}

	// Insert a blank line after `index` and put the cursor in it.
	function addLineAt(index: number) {
		setRewordUndo(null);
		setStoryLines((old) => {
			const next = [...old];
			next.splice(index + 1, 0, { text: "" });
			return next;
		});
		setTimeout(() => lineRefs.current[index + 1]?.focus(), 0);
	}

	// Replace one line with the pasted text broken into several story lines.
	function splitLine(index: number) {
		if (!splitOffer || splitOffer.index !== index) return;
		const parts = splitOffer.text
			.split(/\r?\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const replaced = parts.map((text) => ({ text }));
		setStoryLines((old) => {
			const next = [...old];
			next.splice(index, 1, ...replaced);
			return next;
		});
		setSplitOffer(null);
	}

	// Toggle a line out of (or back into) the performance.
	function toggleStruck(index: number) {
		setStoryLines((old) =>
			old.map((line, k) =>
				k === index ? { ...line, struck: !line.struck } : line,
			),
		);
	}

	// Delete a line, keeping one blank editor when the last line goes.
	function removeLine(index: number) {
		setRewordUndo(null);
		setStoryLines((old) => {
			const next = old.filter((_, k) => k !== index);
			return next.length ? next : [{ text: "" }];
		});
	}

	// Open a chapter in the editor; the others stay untouched.
	function loadChapter(id: string) {
		setActiveChapterId(id);
	}

	function addChapter() {
		const chapter = newChapter(`Chapter ${chapters.length + 1}`);
		setChapters((old) => [...old, chapter]);
		setActiveChapterId(chapter.id);
	}

	function renameChapter(title: string) {
		setChapters((old) =>
			old.map((c) => (c.id === activeChapter.id ? { ...c, title } : c)),
		);
	}

	function removeChapter(id: string) {
		if (chapters.length <= 1) return;
		// A removed lane takes its beats and every string touching them.
		const gone = new Set(
			chapters.find((c) => c.id === id)?.plot.map((node) => node.id),
		);
		setPlotEdges((old) =>
			old.filter((edge) => !gone.has(edge.from) && !gone.has(edge.to)),
		);
		const next = chapters.filter((c) => c.id !== id);
		setChapters(next);
		if (id === activeChapter.id) setActiveChapterId(next[0].id);
	}

	// Export the transcript and every generated clip so the same audio can be
	// played again later without calling TTS.
	async function exportSession() {
		if (!hasChatMessages || exporting) return;
		setExporting(true);
		setError("");
		try {
			const file: SessionFile = {
				format: SESSION_FORMAT,
				version: SESSION_VERSION,
				exportedAt: new Date().toISOString(),
				messages: await Promise.all(
					messages.map(async (m) => ({
						role: m.role,
						content: m.content,
						readback: m.readback,
						...(m.composer ? { composer: true } : {}),
						sentences: m.sentences
							? await Promise.all(
									m.sentences.map(async (s) => {
										const reader = s.reader ? { reader: s.reader } : {};
										if (!s.url) return { text: s.text, audio: null, ...reader };
										const blob = await (await fetch(s.url)).blob();
										return {
											text: s.text,
											audio: bytesToBase64(
												new Uint8Array(await blob.arrayBuffer()),
											),
											...reader,
										};
									}),
								)
							: undefined,
					})),
				),
			};
			await invoke("save_session", { contents: JSON.stringify(file) });
		} catch (err) {
			setError(String(err));
		} finally {
			setExporting(false);
		}
	}

	// Save every chapter, plus which one is open, to a project file.
	async function saveStory() {
		if (!hasStory || savingStory) return;
		setSavingStory(true);
		setError("");
		try {
			const contents = projectJson;
			const path = await invoke<string | null>("save_story", { contents });
			if (path) {
				setStoryPath(path);
				savedProject.current = contents;
			}
		} catch (err) {
			setError(String(err));
		} finally {
			setSavingStory(false);
		}
	}

	// Load a project, or import a plain text file as a single chapter.
	async function loadStory() {
		if (loadingStory) return;
		setLoadingStory(true);
		setError("");
		try {
			const picked = await invoke<{ path: string; text: string } | null>(
				"load_story",
			);
			if (picked === null) return; // cancelled
			if (hasStory && !window.confirm("Replace the current chapters?")) return;
			const { path, text } = picked;
			const project = parseProject(text);
			if (project) {
				// Only a real project file is autosaved; a text import must not be
				// rewritten as JSON later.
				setStoryPath(path);
				savedProject.current = null;
				const loaded = project.chapters.map((c) =>
					newChapter(
						c.title,
						c.lines.length ? c.lines : [{ text: "" }],
						c.plot,
					),
				);
				setChapters(loaded);
				setPlotEdges(project.edges);
				setCharacterVoices((old) => applyPersonas(old, project.characters));
				setActiveChapterId(
					loaded[Math.min(project.active, loaded.length - 1)].id,
				);
			} else {
				setStoryPath(null);
				const chapter = newChapter("Imported story", chapterLines(text));
				setChapters([chapter]);
				setPlotEdges([]);
				setActiveChapterId(chapter.id);
			}
		} catch (err) {
			setError(String(err));
		} finally {
			setLoadingStory(false);
		}
	}

	async function importSession() {
		if (busy || ttsBusy > 0) {
			setError("Wait for the current reply to finish before importing.");
			return;
		}
		const created: string[] = [];
		try {
			const text = await invoke<string | null>("load_session");
			if (text === null) return; // cancelled
			const parsed = parseSession(text);
			if (hasChatMessages && !window.confirm("Replace the current session?"))
				return;
			const resume = findSentence(parsed.messages, loadProgress());
			const next: ChatMessage[] = parsed.messages.map((m, msg) => ({
				role: m.role,
				content: m.content,
				readback: m.readback,
				composer: m.composer,
				sentences: m.sentences?.map((s) => {
					const reader = s.reader ? { reader: s.reader } : {};
					if (!s.audio) return { text: s.text, url: "", ...reader };
					const url = URL.createObjectURL(
						new Blob([base64ToBytes(s.audio)], { type: "audio/wav" }),
					);
					created.push(url);
					return { text: s.text, url, ...reader };
				}),
				// A resumed message starts with only its played part visible, like a
				// fresh reply; the rest appears as it is spoken.
				revealed:
					resume && resume.msg === msg
						? resume.index + 1
						: (m.sentences?.length ?? 0),
			}));
			for (const m of messages)
				m.sentences?.forEach((s) => s.url && URL.revokeObjectURL(s.url));
			audio.current?.pause();
			modalClip.current?.pause();
			setDraft("");
			setAtBottom(true);
			setError("");
			messagesRef.current = next;
			setMessages(next);
			// Jump to the sentence that was playing when this session was left.
			setPlayback(resume);
			setPaused(resume !== null);
		} catch (err) {
			for (const url of created) URL.revokeObjectURL(url);
			setError(String(err));
		}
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

	// Readback casting: the narrator is the default voice, and unassigned
	// characters speak with it until another voice is picked.
	const storyVoices =
		engine === "pocket"
			? POCKET_VOICES.map(([id, language]) => ({
					id,
					label: `${id} (${language})`,
				}))
			: voices.length > 0
				? voices.map((v) => ({ id: v.voice_id, label: v.name }))
				: [{ id: voice, label: voice || "default" }];
	const defaultStoryVoice = engine === "pocket" ? pocketVoice : voice;
	const narratorVoiceId = storyVoices.some((v) => v.id === narratorVoice)
		? narratorVoice
		: defaultStoryVoice;
	// A character may have several monikers; any of them resolves to its voice.
	const characterVoiceId = (name: string) => {
		const id = findCharacter(characterVoices, name)?.character.voice;
		if (id && storyVoices.some((v) => v.id === id)) return id;
		return narratorVoiceId;
	};
	function setCharacterVoice(name: string, voice: string) {
		setCharacterVoices((old) => {
			const found = findCharacter(old, name);
			return found
				? { ...old, [found.key]: { ...found.character, voice } }
				: { ...old, [nameKey(name)]: { names: [name], voice } };
		});
	}
	// Casting a detected name also asks whether it is an alias of a character.
	function castStoryVoice(name: string, voice: string) {
		const exists =
			findCharacter(characterVoices, name) || nameKey(name) === "narrator";
		if (exists || characterEntries.length === 0) setCharacterVoice(name, voice);
		else setPendingMoniker({ name, voice });
	}
	// Merge the pending name into a character, keeping its current voice.
	function mergePendingMoniker(key: string) {
		const name = pendingMoniker?.name;
		if (!name) return;
		setCharacterVoices((old) => {
			const character = old[key];
			return character
				? addCharacter(old, [...character.names, name], character.voice)
				: old;
		});
		setPendingMoniker(null);
	}
	function keepPendingMoniker() {
		if (pendingMoniker)
			setCharacterVoice(pendingMoniker.name, pendingMoniker.voice);
		setPendingMoniker(null);
	}
	// Narrator means the name is not cast, so drop any character that owns it.
	function unassignMoniker(name: string) {
		setCharacterVoices((old) => removeMoniker(old, name));
	}
	// Every detected character has a section, even outside the open chapter.
	const characterEntries = Object.entries(characterVoices);
	// One cast row per story character, deduplicated by the character it resolves to.
	const seenCast = new Set<string>();
	const castCharacters = storyCast.characters
		.filter((name) => {
			const key = findCharacter(characterVoices, name)?.key ?? nameKey(name);
			if (seenCast.has(key)) return false;
			seenCast.add(key);
			return true;
		})
		.map((name) => storyName(characterVoices, name));
	// Names the reader dropdown offers: each line's current speaker first, then
	// the story's cast and the saved characters, deduplicated, so a misattributed
	// line can be handed to anyone already known.
	const speakerOptions = useMemo(() => {
		const names: string[] = [];
		const seen = new Set<string>();
		const add = (name: string) => {
			const key = nameKey(name);
			if (!key || seen.has(key)) return;
			seen.add(key);
			names.push(name);
		};
		lineSpeakers.forEach((speaker) => {
			if (speaker) add(speaker);
		});
		castCharacters.forEach(add);
		for (const character of Object.values(characterVoices))
			character.names.forEach(add);
		return names;
	}, [lineSpeakers, castCharacters, characterVoices]);
	const pendingSource = pendingMoniker
		? storyCast.sources[nameKey(pendingMoniker.name)]
		: "";

	// Shared by the chat dock and the composer so either view can cast the text.
	const castPanel =
		(
			<details
				className="cast"
				open
				onKeyDown={(e) => {
					// Enter on a select would submit the form and send the draft.
					if (
						e.key === "Enter" &&
						(e.target as HTMLElement).tagName === "SELECT"
					)
						e.preventDefault();
				}}
			>
				<summary>
					Story cast ({castCharacters.length})
					<button
						type="button"
						className="characters-open"
						onClick={(e) => {
							e.preventDefault();
							e.stopPropagation();
							setError("");
							setCharactersOpen(true);
						}}
						title="Manage characters"
					>
						Characters
					</button>
				</summary>
				<div className="cast-grid">
					<label className="cast-narrator">
						<span className="cast-name is-narrator">Narrator</span>
						<select
							value={narratorVoiceId}
							onChange={(e) => setNarratorVoice(e.target.value)}
						>
							{storyVoices.map((v) => (
								<option key={v.id} value={v.id}>
									{v.label}
								</option>
							))}
						</select>
					</label>
					{castCharacters.map((name) => {
						const character = findCharacter(characterVoices, name)?.character;
						const hasPersona = !!(
							character?.personality?.trim() || character?.description?.trim()
						);
						const voice = character?.voice
							? storyVoices.find((v) => v.id === character.voice)?.label
							: null;
						return (
							<details
								className="cast-member"
								key={name}
								title={
									findCharacter(characterVoices, name)
										? undefined
										: storyCast.sources[nameKey(name)]
								}
							>
								<summary>
									<span
										className="cast-name"
										style={
											{
												"--reader-h": readerHue(name),
											} as React.CSSProperties
										}
									>
										{name}
									</span>
									<span
										className={`cast-persona-dot${hasPersona ? " on" : ""}`}
										title={hasPersona ? "Persona written" : "No persona yet"}
									/>
									<span className="cast-voice">{voice ?? "Narrator"}</span>
								</summary>
								<label>
									Voice
									<select
										value={
											character?.voice
												? characterVoiceId(name)
												: NARRATOR_OPTION
										}
										onChange={(e) => {
											if (e.target.value === NARRATOR_OPTION)
												unassignMoniker(name);
											else castStoryVoice(name, e.target.value);
										}}
									>
										<option value={NARRATOR_OPTION}>Narrator</option>
										{storyVoices.map((v) => (
											<option key={v.id} value={v.id}>
												{v.label}
											</option>
										))}
									</select>
								</label>
								<label>
									Personality
									<textarea
										rows={2}
										value={character?.personality ?? ""}
										placeholder={`How ${name} speaks and thinks`}
										onChange={(e) =>
											setCharacterVoices((old) =>
												setPersona(old, name, "personality", e.target.value),
											)
										}
									/>
								</label>
								<label>
									Description
									<textarea
										rows={3}
										value={character?.description ?? ""}
										placeholder={`Who ${name} is: age, role, history`}
										onChange={(e) =>
											setCharacterVoices((old) =>
												setPersona(old, name, "description", e.target.value),
											)
										}
									/>
								</label>
							</details>
						);
					})}
				</div>
				<p className="cast-hint">
					Lines written as Name: ... use that character's voice. Quotes use a
					said Name tag or the last character mentioned; other text is
					narration. Characters start on Narrator; pick a voice to cast them,
					or pick Narrator to keep a name out of the cast.
				</p>
			</details>
		);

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
				<div className="session-actions">
					{view === "chat" ? (
						<>
							<label
								className="reader-toggle"
								title="Show which character reads each line"
							>
								<input
									type="checkbox"
									checked={showReaders}
									onChange={(e) => {
										setShowReaders(e.target.checked);
										saveReaders(e.target.checked);
									}}
								/>
								Readers
							</label>
							<button
								type="button"
								className="session-action"
								onClick={exportSession}
								disabled={!hasChatMessages || exporting}
								title="Export the transcript and generated audio"
							>
								{exporting ? "Exporting…" : "Export"}
							</button>
							<button
								type="button"
								className="session-action"
								onClick={importSession}
								disabled={busy || ttsBusy > 0 || exporting}
								title="Import a previously exported session"
							>
								Import
							</button>
						</>
					) : (
						<>
							<button
								type="button"
								className="session-action"
								onClick={loadStory}
								disabled={loadingStory || savingStory}
								title="Load a chapter project from a file"
							>
								{loadingStory ? "Loading…" : "Load project"}
							</button>
							<button
								type="button"
								className="session-action"
								onClick={saveStory}
								disabled={!hasStory || savingStory || loadingStory}
								title="Save all chapters to a project file"
							>
								{savingStory ? "Saving…" : "Save project"}
							</button>
						</>
					)}
				</div>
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

			{view === "chat" ? (
				<form className="chat" onSubmit={send}>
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
								{lmUp === true && vsUp === true && (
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
			) : (
				<section className="story-workspace" aria-label="Story composer">
					<div className="story-editor">
						<input
							className="story-chapter-title"
							aria-label="Chapter title"
							placeholder="Chapter title"
							value={activeChapter.title}
							onChange={(e) => renameChapter(e.target.value)}
						/>
						{splitOffer && (
							<div className="story-split-offer">
								<span>Split this paste into {splitOffer.count} story lines?</span>
								<button type="button" onClick={() => splitLine(splitOffer.index)}>Split</button>
								<button type="button" onClick={() => setSplitOffer(null)}>Keep as one</button>
							</div>
						)}
						<div className="story-lines" ref={storyLog} onScroll={onStoryScroll}>
							{storyLines.map((line, i) => {
								const speaker = lineSpeakers[i] ?? null;
								return (
									<div
										className={`story-line${line.struck ? " struck" : ""}${readingLine === i ? " reading" : ""}${readRevealed !== null && i > readRevealed ? " hidden" : ""}`}
										key={i}
									>
										<select
											className={`story-line-reader-select${speaker ? "" : " is-narrator"}`}
											style={
												{
													"--reader-h": readerHue(speaker ?? "Narrator"),
												} as React.CSSProperties
											}
											value={speaker ?? NARRATOR_OPTION}
											onChange={(e) => setLineSpeaker(i, e.target.value)}
											title={speaker ? `Read by ${speaker}` : "Narrated"}
											aria-label={`Reader for line ${i + 1}`}
										>
											<option value={NARRATOR_OPTION}>Narrator</option>
											{speakerOptions.map((name) => (
												<option key={name} value={name}>
													{name}
												</option>
											))}
										</select>
										<textarea
											ref={(el) => {
												lineRefs.current[i] = el;
											}}
											className="story-line-text"
											aria-label={`Story line ${i + 1}`}
											rows={1}
											placeholder={
												i === 0
													? "Write the first line… Use Name: or quoted dialogue to cast characters."
													: "Next line…"
											}
											value={line.text}
											onChange={(e) => {
												if (rewordUndo?.index === i) setRewordUndo(null);
												if (story === "" && e.target.value !== "")
													invoke("warmup").catch(() => {});
												setStoryLines((old) =>
													old.map((l, k) =>
														k === i ? { ...l, text: e.target.value } : l,
													),
												);
											}}
											onKeyDown={(e) => {
												if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
													e.preventDefault();
													playStory(i);
												} else if (
													e.key === "Enter" &&
													!e.shiftKey &&
													!e.nativeEvent.isComposing
												) {
													e.preventDefault();
													addLineAt(i);
												}
											}}
											onPaste={(e) => {
												const pasted = e.clipboardData.getData("text");
												const parts = pasted
													.split(/\r?\n/)
													.filter((part) => part.trim());
												if (parts.length > 1)
													setSplitOffer({ index: i, text: pasted, count: parts.length });
											}}
										/>
										<button
											type="button"
											className={`story-line-reword${rewordBusy[i] ? " busy" : ""}`}
											onClick={() => rewordLine(i)}
											disabled={
												!line.text.trim() ||
												line.struck ||
												busy ||
												!!rewordBusy[i] ||
												!chatModel
											}
											aria-label={`Reword line ${i + 1}`}
											title={
												line.struck
													? "Restore the line before rewording"
													: speaker
														? `Reword as ${speaker} (uses the character's persona)`
														: "Reword this narration (no persona sent)"
											}
										>
											{rewordBusy[i] ? (
												"…"
											) : (
												<svg
													viewBox="0 0 24 24"
													width="16"
													height="16"
													fill="currentColor"
													aria-hidden="true"
												>
													<path d="M12 2l1.8 4.2L18 8l-4.2 1.8L12 14l-1.8-4.2L6 8l4.2-1.8zM4.5 14l.9 2.1L7.5 17l-2.1.9L4.5 20l-.9-2.1L1.5 17l2.1-.9z" />
												</svg>
											)}
										</button>
										<button
											type="button"
											className="story-line-play"
											onClick={() => playStory(i)}
											disabled={!line.text.trim() || line.struck || busy}
											aria-label={`Play the story from line ${i + 1}`}
											title="Play the story from this line (Ctrl+Enter)"
										>
											<svg
												viewBox="0 0 24 24"
												width="16"
												height="16"
												fill="currentColor"
												aria-hidden="true"
											>
												<path d="M8 5v14l11-7z" />
											</svg>
										</button>
										<button
											type="button"
											className={`story-line-strike${line.struck ? " active" : ""}`}
											onClick={() => toggleStruck(i)}
											aria-pressed={!!line.struck}
											aria-label={
												line.struck
													? `Restore line ${i + 1}`
													: `Strike out line ${i + 1}`
											}
											title={
												line.struck
													? "Restore line"
													: "Strike out (skipped when reading)"
											}
										>
											<svg
												viewBox="0 0 24 24"
												width="16"
												height="16"
												fill="currentColor"
												aria-hidden="true"
											>
												<path d="M10 19h4v-3h-4v3zM5 4v3h5v3h4V7h5V4H5zM3 14h18v-2H3v2z" />
											</svg>
										</button>
										{line.struck && (
											<button
												type="button"
												className="story-line-delete"
												onClick={() => removeLine(i)}
												aria-label={`Delete line ${i + 1}`}
												title="Delete line"
											>
												<svg
													viewBox="0 0 24 24"
													width="16"
													height="16"
													fill="currentColor"
													aria-hidden="true"
												>
													<path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
												</svg>
											</button>
										)}
										{rewordUndo?.chapter === activeChapter.id &&
											rewordUndo.index === i &&
											line.text === rewordUndo.after && (
											<button
												type="button"
												className="story-line-undo"
												onClick={() => {
													const before = rewordUndo.before;
													setStoryLines((old) =>
														old.map((l, k) =>
															k === i ? { ...l, text: before } : l,
														),
													);
													setRewordUndo(null);
												}}
												aria-label={`Undo reword of line ${i + 1}`}
												title="Put the line back the way it was"
											>
												Undo
											</button>
										)}
									</div>
								);
							})}
						</div>
						<div className="story-actions">
							<button
								type="button"
								className="story-add"
								onClick={() => addLineAt(storyLines.length - 1)}
							>
								+ Add line
							</button>
							<span className="story-hint">
								{storyCast.lines.length
									? `${storyCast.lines.length} lines · ${characterEntries.length} characters`
									: "Start writing to build the script."}
							</span>
							<div className="story-perform-row">
								{composerReading && playback && (
									<button
										type="button"
										className="story-perform story-pause"
										onClick={() => toggleMessage(playback.msg)}
										title={
											paused
												? "Resume the read aloud"
												: "Pause the read aloud"
										}
									>
										{paused ? "Resume" : "Pause"}
									</button>
								)}
								<button
									type="button"
									className="story-perform"
									onClick={() => playStory(0)}
									disabled={!story.trim() || busy}
									title="Read the whole story aloud (Ctrl+Enter plays from a line)"
								>
									Read aloud
								</button>
							</div>
						</div>
					</div>
					<aside className="story-side">
						<details className="chapters" open>
							<summary>
								Chapters ({chapters.length})
								<button
									type="button"
									className="plot-open"
									onClick={(e) => {
										e.preventDefault();
										e.stopPropagation();
										setPlotOpen(true);
									}}
									title="Open the plot map"
								>
									Plot map
								</button>
							</summary>
							<ul className="chapter-list">
								{chapters.map((chapter) => {
									const count = chapter.lines.filter((line) =>
										line.text.trim(),
									).length;
									const isActive = chapter.id === activeChapter.id;
									return (
										<li
											key={chapter.id}
											className={isActive ? "active" : undefined}
										>
											<button
												type="button"
												className="chapter-open"
												onClick={() => loadChapter(chapter.id)}
												aria-current={isActive ? "true" : undefined}
											>
												<span className="chapter-title">
													{chapter.title.trim() || "Untitled"}
												</span>
												<span className="chapter-count">
													{count} {count === 1 ? "line" : "lines"}
												</span>
											</button>
											{chapters.length > 1 && (
												<button
													type="button"
													className="chapter-remove"
													aria-label={`Delete ${chapter.title.trim() || "Untitled"}`}
													title="Delete chapter"
													onClick={() => removeChapter(chapter.id)}
												>
													×
												</button>
											)}
										</li>
									);
								})}
							</ul>
							<button
								type="button"
								className="chapter-add"
								onClick={addChapter}
							>
								+ New chapter
							</button>
						</details>
						<details className="chapters">
							<summary>Plot checklist</summary>
							{chapters.some((c) => c.plot.length) ? (
								<ul className="plot-check-list">
									{chapters.map((chapter) =>
										chapter.plot.length ? (
											<li key={chapter.id}>
												<span className="plot-check-chapter">
													{chapter.title.trim() || "Untitled"}
												</span>
												<ul>
													{chapter.plot.map((node) => (
														<li key={node.id}>
															<label className={node.done ? "done" : undefined}>
																<input
																	type="checkbox"
																	checked={!!node.done}
																	onChange={() =>
																		setChapters((old) =>
																			old.map((c) =>
																				c.id === chapter.id
																					? {
																							...c,
																							plot: c.plot.map((n) =>
																								n.id === node.id
																									? { ...n, done: !n.done }
																									: n,
																							),
																						}
																					: c,
																			),
																		)
																	}
																/>
																<span>{node.text || "Empty beat"}</span>
															</label>
														</li>
													))}
												</ul>
											</li>
										) : null,
									)}
								</ul>
							) : (
								<p className="story-hint">No plot beats yet.</p>
							)}
						</details>
						{castPanel}
					</aside>
				</section>
			)}

			{plotOpen && (
				<PlotMap
					chapters={chapters}
					edges={plotEdges}
					onChange={(nextChapters, nextEdges) => {
						setChapters(nextChapters);
						setPlotEdges(nextEdges);
					}}
					onClose={() => setPlotOpen(false)}
				/>
			)}

			{pendingMoniker && (
				<div
					className="modal-backdrop"
					onClick={(e) => {
						if (e.target === e.currentTarget) setPendingMoniker(null);
					}}
				>
					<div
						className="modal"
						role="dialog"
						aria-modal="true"
						aria-label="Add moniker"
					>
						<div className="modal-head">
							<h2>Add moniker</h2>
							<button
								type="button"
								onClick={() => setPendingMoniker(null)}
								aria-label="Close add moniker"
								autoFocus
							>
								×
							</button>
						</div>
						<p>
							<strong>{pendingMoniker.name}</strong> is a new speaker. Is it
							another name for a character you already have? Merging keeps that
							character's voice.
						</p>
						{pendingSource && (
							<blockquote className="moniker-source">
								{pendingSource}
							</blockquote>
						)}
						<ul className="merge-list">
							{characterEntries.map(([key, character]) => (
								<li key={key}>
									<button
										type="button"
										onClick={() => mergePendingMoniker(key)}
									>
										Merge into {character.names.join(", ")}
									</button>
								</li>
							))}
						</ul>
						<div className="modal-actions">
							<button type="button" onClick={keepPendingMoniker}>
								Keep as a new character
							</button>
							<button type="button" onClick={() => setPendingMoniker(null)}>
								Cancel
							</button>
						</div>
					</div>
				</div>
			)}

			{charactersOpen && (
				<div
					className="modal-backdrop"
					onClick={(e) => {
						if (e.target === e.currentTarget) setCharactersOpen(false);
					}}
				>
					<div
						className="modal"
						role="dialog"
						aria-modal="true"
						aria-label="Characters"
					>
						<div className="modal-head">
							<h2>Characters</h2>
							<button
								type="button"
								onClick={() => setCharactersOpen(false)}
								aria-label="Close characters"
								autoFocus
							>
								×
							</button>
						</div>

						<form
							className="stack"
							onSubmit={(e) => {
								e.preventDefault();
								setCharacterVoices((old) =>
									addCharacter(
										old,
										newCharacter.split(","),
										newCharacterVoice || undefined,
									),
								);
								setNewCharacter("");
							}}
						>
							<label>
								Names (comma separated)
								<input
									value={newCharacter}
									onChange={(e) => setNewCharacter(e.target.value)}
									placeholder="e.g. Tomas, Smith, Engineer"
									required
								/>
							</label>
							<label>
								Voice
								<select
									value={newCharacterVoice || narratorVoiceId}
									onChange={(e) => setNewCharacterVoice(e.target.value)}
								>
									{storyVoices.map((v) => (
										<option key={v.id} value={v.id}>
											{v.label}
										</option>
									))}
								</select>
							</label>
							<button type="submit" disabled={!newCharacter.trim()}>
								Add character
							</button>
						</form>

						{characterEntries.length === 0 ? (
							<p className="calibration-info">
								No characters yet. Add one here, or paste a story with quoted
								lines and cast the characters it finds.
							</p>
						) : (
							<ul className="character-list">
								{characterEntries.map(([key, character]) => (
									<li key={key}>
										<span className="character-names">
											{character.names.map((moniker) => (
												<button
													key={moniker}
													type="button"
													className="character-name"
													title={`Remove ${moniker}`}
													style={{
														"--reader-h": readerHue(character.names[0]),
														} as React.CSSProperties}
													onClick={() =>
														setCharacterVoices((old) => ({
															...old,
															[key]: {
																...old[key],
																names: old[key].names.filter(
																	(n) => n !== moniker,
																),
															},
														}))
													}
												>
													{moniker}
												</button>
											))}
										</span>
										<select
											aria-label={`Voice for ${character.names[0]}`}
											value={characterVoiceId(character.names[0])}
											onChange={(e) =>
												setCharacterVoice(character.names[0], e.target.value)
											}
										>
											{storyVoices.map((v) => (
												<option key={v.id} value={v.id}>
													{v.label}
												</option>
											))}
										</select>
										<button
											type="button"
											aria-label={`Remove ${character.names[0]}`}
											title={`Remove ${character.names.join(", ")}`}
											onClick={() =>
												setCharacterVoices((old) => {
													const next = { ...old };
													delete next[key];
													return next;
												})
											}
										>
											×
										</button>
									</li>
								))}
							</ul>
						)}
					</div>
				</div>
			)}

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
