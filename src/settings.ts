import { DEFAULT_SILENCE_THRESHOLD } from "./dictation";

/** One character and the names that refer to it. `names[0]` is the label. */
export type CharacterVoice = {
  names: string[];
  voice: string;
  /** Feeds the reword prompt; empty means the model gets no persona. */
  personality?: string;
  description?: string;
};

export type SavedSettings = {
  engine?: "voicestudio" | "pocket";
  model?: string;
  voice?: string;
  pocketVoice?: string;
  chatModel?: string;
  narratorVoice?: string;
  /** VoiceStudio voices to warm at launch; empty means no pre-load. */
  preloadVoices?: string[];
  /** Keyed by lower-case character name. */
  characterVoices?: Record<string, CharacterVoice>;
};

const SETTINGS_KEY = "voicestudio.settings";
const VOLUME_KEY = "voicestudio.volume";
const SILENCE_KEY = "voicestudio.silence";
const PROGRESS_KEY = "voicestudio.progress";
const READERS_KEY = "voicestudio.readers";

/** The sentence that was playing when the app last stopped. */
export type SavedProgress = { text: string; msg: number; index: number };

export function loadSettings(): SavedSettings {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(SETTINGS_KEY) ?? "{}",
    ) as Omit<SavedSettings, "characterVoices"> & {
      // Older saves stored one name, or only the voice id, per character.
      characterVoices?: Record<
        string,
        { names?: unknown; name?: string; voice: string;
          personality?: unknown; description?: unknown } | string
      >;
    };
    const { characterVoices: saved, ...rest } = parsed;
    if (!saved) return rest;
    const migrated: Record<string, CharacterVoice> = {};
    for (const [key, value] of Object.entries(saved)) {
      if (typeof value === "string") {
        migrated[key] = { names: [key], voice: value };
        continue;
      }
      if (!value || typeof value.voice !== "string") continue;
      const names = Array.isArray(value.names)
        ? value.names.filter(
            (name): name is string => typeof name === "string" && !!name.trim(),
          )
        : typeof value.name === "string" && value.name
          ? [value.name]
          : [key];
      migrated[key] = {
        names: names.length ? names : [key],
        voice: value.voice,
        ...(typeof value.personality === "string"
          ? { personality: value.personality }
          : {}),
        ...(typeof value.description === "string"
          ? { description: value.description }
          : {}),
      };
    }
    return { ...rest, characterVoices: migrated };
  } catch {
    return {};
  }
}

export function saveSettings(settings: SavedSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function loadVolume(): number {
  const saved = parseFloat(localStorage.getItem(VOLUME_KEY) ?? "1");
  return Number.isFinite(saved) ? Math.min(1, Math.max(0, saved)) : 1;
}

export function saveVolume(volume: number) {
  localStorage.setItem(VOLUME_KEY, String(volume));
}

export function loadSilenceThreshold(): number {
  const saved = parseFloat(localStorage.getItem(SILENCE_KEY) ?? "");
  return Number.isFinite(saved) && saved > 0 ? saved : DEFAULT_SILENCE_THRESHOLD;
}

export function saveSilenceThreshold(threshold: number) {
  localStorage.setItem(SILENCE_KEY, String(threshold));
}

export function loadReaders(): boolean {
  return localStorage.getItem(READERS_KEY) === "1";
}

export function saveReaders(shown: boolean) {
  localStorage.setItem(READERS_KEY, shown ? "1" : "0");
}

export function loadProgress(): SavedProgress | null {
  try {
    const saved = JSON.parse(
      localStorage.getItem(PROGRESS_KEY) ?? "null",
    ) as Partial<SavedProgress> | null;
    return saved &&
      typeof saved.text === "string" &&
      typeof saved.msg === "number" &&
      Number.isInteger(saved.msg) &&
      typeof saved.index === "number" &&
      Number.isInteger(saved.index)
      ? { text: saved.text, msg: saved.msg, index: saved.index }
      : null;
  } catch {
    return null;
  }
}

export function saveProgress(progress: SavedProgress) {
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
}
