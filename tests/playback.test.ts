import { describe, expect, test } from "vitest";
import {
  findSentence,
  holdsPlayback,
  readOut,
  sentenceRead,
  sentencesLeft,
} from "../src/playback";

const msg = (count: number, revealed = count) => ({
  sentences: Array.from({ length: count }, (_, k) => ({ text: `s${k}`, url: "" })),
  revealed,
});

describe("Playback reading progress", () => {
  test("Remaining sentences are counted only for the message being played", () => {
    expect(sentencesLeft(msg(3), 0, null)).toBe(0);
    expect(sentencesLeft(msg(3), 0, { msg: 1, index: 0 })).toBe(0);
    expect(sentencesLeft(msg(3), 0, { msg: 0, index: 0 })).toBe(2);
    expect(sentencesLeft(msg(3), 0, { msg: 0, index: 2 })).toBe(0);
    expect(sentencesLeft(msg(3), 0, { msg: 0, index: 9 })).toBe(0);
    expect(sentencesLeft(undefined, 0, { msg: 0, index: 0 })).toBe(0);
  });

  test("Sentences stay greyed out until playback of the queue finishes", () => {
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

  test("Read-out completes only when every sentence is revealed and streaming has stopped", () => {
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
});

describe("Playback ownership", () => {
  test("Playback stays held while a reply is streaming or waiting for speech", () => {
    expect(holdsPlayback(null, 0, false, 0)).toBe(false);
    expect(holdsPlayback({ msg: 0, index: 0 }, 0, true, 0)).toBe(true);
    expect(holdsPlayback({ msg: 0, index: 0 }, 0, false, 2)).toBe(true);
    expect(holdsPlayback({ msg: 0, index: 0 }, 2, false, 0)).toBe(true);
    // Last sentence played and nothing pending: the next send may take over.
    expect(holdsPlayback({ msg: 0, index: 2 }, 2, false, 0)).toBe(false);
  });
});

describe("Playback progress restore", () => {
  test("The last played sentence is found again after messages move during import", () => {
    const messages = [msg(2), msg(3)];
    // Exact position still holds the same text.
    expect(findSentence(messages, { text: "s1", msg: 1, index: 1 })).toEqual({
      msg: 1,
      index: 1,
    });
    // Messages moved: the text is searched instead.
    expect(findSentence(messages, { text: "s2", msg: 0, index: 0 })).toEqual({
      msg: 1,
      index: 2,
    });
    expect(findSentence(messages, { text: "gone", msg: 0, index: 0 })).toBeNull();
    expect(findSentence(messages, null)).toBeNull();
    expect(findSentence([], { text: "s0", msg: 0, index: 0 })).toBeNull();
  });
});
