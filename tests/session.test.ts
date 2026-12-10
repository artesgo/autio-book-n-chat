import { describe, expect, test } from "vitest";
import {
  base64ToBytes,
  bytesToBase64,
  parseSession,
  SESSION_FORMAT,
  SESSION_VERSION,
} from "../src/session";

describe("Session audio encoding", () => {
  test("Audio bytes survive a base64 encode and decode round trip", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(bytesToBase64(new Uint8Array())).toBe("");
  });
});

describe("Session round trip", () => {
  test("An exported session preserves message text and attached audio", () => {
    const file = {
      format: SESSION_FORMAT,
      version: SESSION_VERSION,
      exportedAt: "2026-12-04T12:00:00.000Z",
      messages: [
        { role: "user", content: "Tell me a story." },
        {
          role: "assistant",
          content: "Once upon a time.",
          sentences: [
            { text: "Once upon a time.", audio: bytesToBase64(new Uint8Array([1, 2])) },
            { text: "The end.", audio: null },
          ],
        },
      ],
    };
    expect(parseSession(JSON.stringify(file))).toEqual(file);
  });

  test("A sentence's reader survives a session round trip", () => {
    const file = {
      format: SESSION_FORMAT,
      version: SESSION_VERSION,
      exportedAt: "2026-12-04T12:00:00.000Z",
      messages: [
        {
          role: "assistant",
          content: "Hello.",
          readback: true,
          sentences: [{ text: "Hello.", audio: null, reader: "Tomas" }],
        },
      ],
    };
    expect(parseSession(JSON.stringify(file))).toEqual(file);
  });

  test("A composer readback stays marked so it is hidden from the chat", () => {
    const file = {
      format: SESSION_FORMAT,
      version: SESSION_VERSION,
      exportedAt: "2026-12-04T12:00:00.000Z",
      messages: [
        {
          role: "assistant",
          content: "Once.",
          readback: true,
          composer: true,
          sentences: [{ text: "Once.", audio: null }],
        },
      ],
    };
    expect(parseSession(JSON.stringify(file))).toEqual(file);
    expect(
      parseSession(
        JSON.stringify({ ...file, messages: [{ role: "assistant", content: "Hi." }] }),
      ).messages[0].composer,
    ).toBeUndefined();
  });
});

describe("Session validation", () => {
  test("Files from another app or an unsupported version are rejected", () => {
    expect(() => parseSession("not json")).toThrow(/not a VoiceStudio session/);
    expect(() =>
      parseSession(JSON.stringify({ format: "other", version: 1, messages: [] })),
    ).toThrow(/not a VoiceStudio session/);
    expect(() =>
      parseSession(
        JSON.stringify({ format: SESSION_FORMAT, version: 99, messages: [] }),
      ),
    ).toThrow(/Unsupported session version/);
    expect(() =>
      parseSession(JSON.stringify({ format: SESSION_FORMAT, version: 1 })),
    ).toThrow(/no messages/);
  });

  test("Messages with unknown roles, missing text or invalid audio are rejected", () => {
    const wrap = (messages: unknown[]) =>
      JSON.stringify({
        format: SESSION_FORMAT,
        version: SESSION_VERSION,
        messages,
      });
    expect(() => parseSession(wrap([{ role: "system", content: "x" }]))).toThrow(
      /unknown role/,
    );
    expect(() => parseSession(wrap([{ role: "user" }]))).toThrow(/no text/);
    expect(() =>
      parseSession(
        wrap([{ role: "assistant", content: "", sentences: [{ audio: null }] }]),
      ),
    ).toThrow(/has no text/);
    expect(() =>
      parseSession(
        wrap([
          { role: "assistant", content: "", sentences: [{ text: "x", audio: 4 }] },
        ]),
      ),
    ).toThrow(/invalid audio/);
  });

  test("A sentence reader must be text", () => {
    const wrap = (sentences: unknown[]) =>
      JSON.stringify({
        format: SESSION_FORMAT,
        version: SESSION_VERSION,
        messages: [{ role: "assistant", content: "", sentences }],
      });
    expect(() =>
      parseSession(wrap([{ text: "x", audio: null, reader: 4 }])),
    ).toThrow(/invalid reader/);
  });
});
