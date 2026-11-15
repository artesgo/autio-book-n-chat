import { beforeEach, expect, test } from "vitest";
import { loadSettings, loadVolume, saveSettings, saveVolume } from "../src/settings";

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
