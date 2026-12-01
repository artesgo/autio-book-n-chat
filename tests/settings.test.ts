import { beforeEach, expect, test } from "vitest";
import { DEFAULT_SILENCE_THRESHOLD } from "../src/dictation";
import {
  loadSettings,
  loadSilenceThreshold,
  loadVolume,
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

test("empty storage uses defaults", () => {
  expect(loadSettings()).toEqual({});
  expect(loadVolume()).toBe(1);
});

test("settings round-trip", () => {
  saveSettings({ model: "tts-1", voice: "alice", chatModel: "qwen" });
  expect(loadSettings()).toEqual({ model: "tts-1", voice: "alice", chatModel: "qwen" });
});

test("corrupt settings are ignored", () => {
  localStorage.setItem("voicestudio.settings", "{not json");
  expect(loadSettings()).toEqual({});
});

test("volume is clamped and defaults when unparsable", () => {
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

test("silence threshold defaults and round-trips", () => {
  expect(loadSilenceThreshold()).toBe(DEFAULT_SILENCE_THRESHOLD);
  saveSilenceThreshold(0.045);
  expect(loadSilenceThreshold()).toBe(0.045);
  localStorage.setItem("voicestudio.silence", "0");
  expect(loadSilenceThreshold()).toBe(DEFAULT_SILENCE_THRESHOLD);
  localStorage.setItem("voicestudio.silence", "loud");
  expect(loadSilenceThreshold()).toBe(DEFAULT_SILENCE_THRESHOLD);
});
