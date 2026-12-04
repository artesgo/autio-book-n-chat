import { expect, test } from "vitest";
import {
  holdsPlayback,
  readOut,
  sentenceRead,
  sentencesLeft,
} from "../src/playback";

const msg = (count: number, revealed = count) => ({
  sentences: Array.from({ length: count }, (_, k) => ({ text: `s${k}`, url: "" })),
  revealed,
});

test("sentences left counts only the playing message", () => {
  expect(sentencesLeft(msg(3), 0, null)).toBe(0);
  expect(sentencesLeft(msg(3), 0, { msg: 1, index: 0 })).toBe(0);
  expect(sentencesLeft(msg(3), 0, { msg: 0, index: 0 })).toBe(2);
  expect(sentencesLeft(msg(3), 0, { msg: 0, index: 2 })).toBe(0);
  expect(sentencesLeft(msg(3), 0, { msg: 0, index: 9 })).toBe(0);
  expect(sentencesLeft(undefined, 0, { msg: 0, index: 0 })).toBe(0);
});

test("read sentences grey out until the queue is done", () => {
  const m = msg(3);
  // Another message is playing, so this one is not being read.
  expect(sentenceRead(m, 0, 0, { msg: 1, index: 0 }, false, 0)).toBe(false);
  // While playing: earlier sentences are read, the current one is not.
  expect(sentenceRead(m, 0, 0, { msg: 0, index: 1 }, false, 0)).toBe(true);
  expect(sentenceRead(m, 0, 1, { msg: 0, index: 1 }, false, 0)).toBe(false);
  // Queue done: every sentence fades back.
  expect(sentenceRead(m, 0, 0, { msg: 0, index: 3 }, false, 0)).toBe(false);
  // Queue done, but more sentences still arriving: keep them grey.
  expect(sentenceRead(m, 0, 0, { msg: 0, index: 3 }, true, 0)).toBe(true);
});

test("read out needs every sentence revealed and nothing still arriving", () => {
  expect(readOut(msg(0), 0, { msg: 0, index: 0 }, false, 0)).toBe(false);
  expect(readOut(msg(2, 1), 0, { msg: 0, index: 1 }, false, 0)).toBe(false);
  // Last sentence still playing.
  expect(readOut(msg(2), 0, { msg: 0, index: 1 }, false, 0)).toBe(false);
  // All spoken, but static text could still be arriving.
  expect(readOut(msg(2), 0, { msg: 0, index: 2 }, true, 0)).toBe(false);
  expect(readOut(msg(2), 0, { msg: 0, index: 2 }, false, 1)).toBe(false);
  expect(readOut(msg(2), 0, { msg: 0, index: 2 }, false, 0)).toBe(true);
  // An older, fully revealed message is done even while another plays.
  expect(readOut(msg(2), 0, { msg: 1, index: 0 }, true, 1)).toBe(true);
});

test("a reply keeps playback while streaming or waiting on TTS", () => {
  expect(holdsPlayback(null, 0, false, 0)).toBe(false);
  expect(holdsPlayback({ msg: 0, index: 0 }, 0, true, 0)).toBe(true);
  expect(holdsPlayback({ msg: 0, index: 0 }, 0, false, 2)).toBe(true);
  expect(holdsPlayback({ msg: 0, index: 0 }, 2, false, 0)).toBe(true);
  // Last sentence played and nothing pending: the next send may take over.
  expect(holdsPlayback({ msg: 0, index: 2 }, 2, false, 0)).toBe(false);
});
