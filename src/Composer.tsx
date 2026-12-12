import { Channel, invoke } from "@tauri-apps/api/core";
import {
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
} from "react";
import type { ChatEvent } from "./chat";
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
	type CharacterBook,
} from "./characters";
import type { Playback } from "./playback";
import { NARRATOR_OPTION, readerHue } from "./readers";
import { applyReword, lineBody, rewordPrompt } from "./reword";
import { PlotMap } from "./PlotMap";
import { loadSettings, saveSettings } from "./settings";
import { takeSentences } from "./sentences";
import { castCharacters, parseStory } from "./story";

/** One piece of story speech, already cast, for the shared readback engine. */
export type SpeechSegment = {
	text: string;
	voice?: string;
	reader?: string;
	line: number;
};

type ComposerProps = {
	voiceOptions: { id: string; label: string }[];
	defaultVoice: string;
	readingLine: number | null;
	readRevealed: number | null;
	composerReading: boolean;
	playback: Playback | null;
	paused: boolean;
	busy: boolean;
	chatModel: string;
	setError: (message: string) => void;
	toggleMessage: (msg: number) => void;
	readAloud: (segments: SpeechSegment[], fromLine: number) => void;
};

// The composer: a story editor per line, its chapters, plot checklist and cast.
function Composer({
	voiceOptions,
	defaultVoice,
	readingLine,
	readRevealed,
	composerReading,
	playback,
	paused,
	busy,
	chatModel,
	setError,
	toggleMessage,
	readAloud,
}: ComposerProps) {
	const [chapters, setChapters] = useState<Chapter[]>(() => [
		newChapter("Chapter 1"),
	]);
	const [activeChapterId, setActiveChapterId] = useState(chapters[0].id);
	const [plotEdges, setPlotEdges] = useState<PlotEdge[]>([]);
	const [narratorVoice, setNarratorVoice] = useState(
		() => loadSettings().narratorVoice ?? "",
	);
	const [characterVoices, setCharacterVoices] = useState<CharacterBook>(
		() => loadSettings().characterVoices ?? {},
	);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [pendingMoniker, setPendingMoniker] = useState<{
		name: string;
		voice: string;
	} | null>(null);
	const [newCharacter, setNewCharacter] = useState("");
	const [newCharacterVoice, setNewCharacterVoice] = useState("");
	// The project file this story was last saved to or loaded from, for autosave.
	const [storyPath, setStoryPath] = useState<string | null>(null);
	const [savingStory, setSavingStory] = useState(false);
	const [loadingStory, setLoadingStory] = useState(false);
	const savedProject = useRef<string | null>(null);
	const projectRef = useRef({ path: null as string | null, json: "" });
	const activeChapter =
		chapters.find((c) => c.id === activeChapterId) ?? chapters[0];
	const storyLines = activeChapter.lines;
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
	// A pasted line holding newlines, offered as a split into story lines.
	const [splitOffer, setSplitOffer] = useState<{
		index: number;
		text: string;
		count: number;
	} | null>(null);
	// Per editor line: a reword is in flight, and the one line it can undo.
	const [rewordBusy, setRewordBusy] = useState<Record<number, boolean>>({});
	const [rewordUndo, setRewordUndo] = useState<{
		chapter: string;
		index: number;
		before: string;
		after: string;
	} | null>(null);
	const story = storyLines.map((line) => line.text).join("\n");
	// The parse behind the cast panel, the reader dropdowns and the line marks.
	const knownMonikers = useMemo(
		() => Object.values(characterVoices).flatMap((c) => c.names),
		[characterVoices],
	);
	const storyCast = useMemo(
		() => parseStory(story, knownMonikers),
		[story, knownMonikers],
	);
	// The auto-detected speaker for each editor line; a line with several parts
	// shows its first spoken one.
	const lineSpeakers = useMemo(() => {
		const speakers: (string | null)[] = storyLines.map(() => null);
		storyCast.lines.forEach((line, i) => {
			const at = storyCast.lineSources[i];
			if (line.speaker && at < speakers.length && speakers[at] === null)
				speakers[at] = line.speaker;
		});
		return speakers;
	}, [storyCast, storyLines]);
	const cast = castCharacters(storyCast, characterVoices);
	const characterCount = Object.keys(characterVoices).length;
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
		cast.forEach(add);
		for (const character of Object.values(characterVoices))
			character.names.forEach(add);
		return names;
	}, [lineSpeakers, cast, characterVoices]);
	const narratorVoiceId = voiceOptions.some((v) => v.id === narratorVoice)
		? narratorVoice
		: defaultVoice;
	// A character may have several monikers; any of them resolves to its voice.
	const characterVoiceId = (name: string) => {
		const id = findCharacter(characterVoices, name)?.character.voice;
		if (id && voiceOptions.some((v) => v.id === id)) return id;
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
	const pendingSource = pendingMoniker
		? storyCast.sources[nameKey(pendingMoniker.name)]
		: "";
	const hasStory = chapters.some((c) =>
		c.lines.some((line) => line.text.trim()),
	);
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
	// The cast and its voices are composer settings, saved with the story.
	useEffect(() => {
		saveSettings({ ...loadSettings(), narratorVoice, characterVoices });
	}, [narratorVoice, characterVoices]);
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
	// The composer's line list follows the same bottom-anchored behavior.
	const [storyAtBottom, setStoryAtBottom] = useState(true);
	const [plotOpen, setPlotOpen] = useState(false);
	const storyLog = useRef<HTMLDivElement>(null);
	const lineRefs = useRef<(HTMLTextAreaElement | null)[]>([]);

	// The composer's modals close on Escape, the innermost first.
	useEffect(() => {
		if (!settingsOpen && !pendingMoniker) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			if (pendingMoniker) setPendingMoniker(null);
			else setSettingsOpen(false);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [settingsOpen, pendingMoniker]);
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
		const line = storyLines[index];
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

	// The staging lines, with struck lines blanked so the parser skips them. The
	// shared engine only sees the finished, already-cast speech segments.
	function readStory(fromLine: number) {
		const lines = storyLines.map((line) => (line.struck ? "" : line.text));
		const text = lines.join("\n").trim();
		if (!text || !lines.slice(fromLine).some((line) => line.trim())) return;
		const parsed = parseStory(text, knownMonikers);
		// Parsing is a forward pass, so parsing the lines above a line tells us
		// how many parsed lines come before it.
		const before =
			fromLine > 0
				? parseStory(lines.slice(0, fromLine).join("\n"), knownMonikers).lines
						.length
				: 0;
		const segments: SpeechSegment[] = [];
		// Plain text reads the whole line with the default voice.
		if (parsed.characters.length === 0) {
			lines.slice(fromLine).forEach((line, j) => {
				const [sentences] = takeSentences(`${line}\n`); // flushes the last sentence
				sentences.forEach((s) =>
					segments.push({ text: s, line: fromLine + j }),
				);
			});
		} else {
			// Cast story lines; unlabelled lines and `Narrator:` use the narrator.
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
				const editorLine = parsed.lineSources[before + j];
				sentences.forEach((s) =>
					segments.push({ text: s, voice, reader, line: editorLine }),
				);
			});
		}
		readAloud(segments, fromLine);
	}

	return (
		<section className="story-workspace" aria-label="Story composer">
			<div className="story-toolbar">
				<button
					type="button"
					className="session-action"
					onClick={() => {
						setError("");
						setSettingsOpen(true);
					}}
					title="Composer settings: project files, cast and characters"
				>
					<svg
						viewBox="0 0 24 24"
						width="16"
						height="16"
						fill="currentColor"
						aria-hidden="true"
					>
						<path d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42H9.28a.5.5 0 0 0-.5.42l-.36 2.54a7.03 7.03 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.59.22L1.9 8.87a.5.5 0 0 0 .12.61l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32a.5.5 0 0 0 .59.22l2.39-.96a7.03 7.03 0 0 0 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.84a.5.5 0 0 0 .5-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96a.5.5 0 0 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61zM12 15.6A3.6 3.6 0 1 1 15.6 12 3.6 3.6 0 0 1 12 15.6z" />
					</svg>
					Composer settings
				</button>
			</div>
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
										} as CSSProperties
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
											readStory(i);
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
									onClick={() => readStory(i)}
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
						{composerReading && readingLine !== null
							? `${readingLine + 1}/${storyLines.length} lines · ${characterCount} characters`
							: storyCast.lines.length
							  ? `${storyCast.lines.length} lines · ${characterCount} characters`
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
							onClick={() => readStory(0)}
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
			</aside>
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
			{settingsOpen && (
				<div
					className="modal-backdrop"
					onClick={(e) => {
						if (e.target === e.currentTarget) setSettingsOpen(false);
					}}
				>
					<div
						className="modal composer-settings"
						role="dialog"
						aria-modal="true"
						aria-label="Composer settings"
					>
						<div className="modal-head">
							<h2>Composer</h2>
							<button
								type="button"
								onClick={() => setSettingsOpen(false)}
								aria-label="Close composer settings"
								autoFocus
							>
								×
							</button>
						</div>
						<div className="session-actions">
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
						</div>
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
							<summary>Story cast ({cast.length})</summary>
							<div className="cast-grid">
								<label className="cast-narrator">
									<span className="cast-name is-narrator">Narrator</span>
									<select
										value={narratorVoiceId}
										onChange={(e) => setNarratorVoice(e.target.value)}
									>
										{voiceOptions.map((v) => (
											<option key={v.id} value={v.id}>
												{v.label}
											</option>
										))}
									</select>
								</label>
								{cast.map((name) => {
									const character = findCharacter(characterVoices, name)?.character;
									const hasPersona = !!(
										character?.personality?.trim() ||
										character?.description?.trim()
									);
									const voice = character?.voice
										? voiceOptions.find((v) => v.id === character.voice)?.label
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
														} as CSSProperties
													}
												>
													{name}
												</span>
												<span
													className={`cast-persona-dot${hasPersona ? " on" : ""}`}
													title={hasPersona ? "Persona written" : "No persona yet"}
												/>
												<span className="cast-voice">
													{voice ?? "Narrator"}
												</span>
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
													{voiceOptions.map((v) => (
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
								Lines written as Name: ... use that character's voice. Quotes use
								a said Name tag or the last character mentioned; other text is
								narration. Characters start on Narrator; pick a voice to cast
								them, or pick Narrator to keep a name out of the cast.
							</p>
						</details>
						<section className="character-manager">
							<h3>Characters</h3>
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
										{voiceOptions.map((v) => (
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
														style={
															{
																"--reader-h": readerHue(character.names[0]),
															} as CSSProperties
														}
														onClick={() =>
															setCharacterVoices((old) =>
																removeMoniker(old, moniker),
															)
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
												{voiceOptions.map((v) => (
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
						</section>
					</div>
				</div>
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
		</section>
	);
}

export default Composer;
