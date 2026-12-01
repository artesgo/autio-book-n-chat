import { DEFAULT_SILENCE_THRESHOLD } from "./dictation";

export type SavedSettings = {
  engine?: "voicestudio" | "pocket";
  model?: string;
  voice?: string;
  pocketVoice?: string;
  chatModel?: string;
};

const SETTINGS_KEY = "voicestudio.settings";
const VOLUME_KEY = "voicestudio.volume";
const SILENCE_KEY = "voicestudio.silence";

export function loadSettings(): SavedSettings {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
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
