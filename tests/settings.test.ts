import { beforeEach, describe, expect, test } from "vitest";
import { DEFAULT_SILENCE_THRESHOLD } from "../src/dictation";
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
} from "../src/settings";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, String(value)),
    removeItem: (key) => void store.delete(key),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
});

describe("Saved settings", () => {
  test("Empty storage falls back to default settings and volume", () => {
    expect(loadSettings()).toEqual({});
    expect(loadVolume()).toBe(1);
  });

  test("Saved settings load back unchanged", () => {
    const characterVoices = {
      alice: { names: ["Alice", "Al"], voice: "lola" },
    };
    saveSettings({
      model: "tts-1",
      voice: "alice",
      chatModel: "qwen",
      narratorVoice: "alba",
      preloadVoices: ["lola", "ryan"],
      characterVoices,
    });
    expect(loadSettings()).toEqual({
      model: "tts-1",
      voice: "alice",
      chatModel: "qwen",
      narratorVoice: "alba",
      preloadVoices: ["lola", "ryan"],
      characterVoices,
    });
  });

  test("Older character saves are migrated to the current name-list format", () => {
    localStorage.setItem(
      "voicestudio.settings",
      JSON.stringify({
        characterVoices: {
          alice: "lola",
          bob: { name: "Bob", voice: "ryan" },
          carol: { names: ["Carol", "Caz"], voice: "alba" },
        },
      }),
    );
    expect(loadSettings().characterVoices).toEqual({
      alice: { names: ["alice"], voice: "lola" },
      bob: { names: ["Bob"], voice: "ryan" },
      carol: { names: ["Carol", "Caz"], voice: "alba" },
    });
  });

  test("Corrupt stored settings are ignored instead of crashing", () => {
    localStorage.setItem("voicestudio.settings", "{not json");
    expect(loadSettings()).toEqual({});
  });
});

describe("Volume", () => {
  test("Volume is clamped between 0 and 1 and falls back when unparsable", () => {
    expect(loadVolume()).toBe(1);
    saveVolume(0.35);
    expect(loadVolume()).toBe(0.35);
    localStorage.setItem("voicestudio.volume", "2");
    expect(loadVolume()).toBe(1);
    localStorage.setItem("voicestudio.volume", "-3");
    expect(loadVolume()).toBe(0);
    localStorage.setItem("voicestudio.volume", "loud");
    expect(loadVolume()).toBe(1);
  });
});

describe("Silence threshold", () => {
  test("The silence threshold round-trips and rejects invalid values", () => {
    expect(loadSilenceThreshold()).toBe(DEFAULT_SILENCE_THRESHOLD);
    saveSilenceThreshold(0.045);
    expect(loadSilenceThreshold()).toBe(0.045);
    localStorage.setItem("voicestudio.silence", "0");
    expect(loadSilenceThreshold()).toBe(DEFAULT_SILENCE_THRESHOLD);
    localStorage.setItem("voicestudio.silence", "loud");
    expect(loadSilenceThreshold()).toBe(DEFAULT_SILENCE_THRESHOLD);
  });
});

describe("Readers toggle", () => {
  test("The Readers toggle round-trips and starts hidden", () => {
    expect(loadReaders()).toBe(false);
    saveReaders(true);
    expect(loadReaders()).toBe(true);
    saveReaders(false);
    expect(loadReaders()).toBe(false);
  });
});

describe("Playback progress", () => {
  test("Saved playback progress round-trips and rejects malformed entries", () => {
    expect(loadProgress()).toBeNull();
    const progress = { text: "Once upon a time.", msg: 1, index: 2 };
    saveProgress(progress);
    expect(loadProgress()).toEqual(progress);
    localStorage.setItem("voicestudio.progress", '{"text":"x","msg":"0","index":1}');
    expect(loadProgress()).toBeNull();
    localStorage.setItem("voicestudio.progress", "nope");
    expect(loadProgress()).toBeNull();
  });
});
