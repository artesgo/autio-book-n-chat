export type SavedSettings = { model?: string; voice?: string; chatModel?: string };

const SETTINGS_KEY = "voicestudio.settings";
const VOLUME_KEY = "voicestudio.volume";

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
