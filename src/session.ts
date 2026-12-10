export const SESSION_FORMAT = "voicestudio-session";
export const SESSION_VERSION = 1;

export type SessionSentence = {
  text: string;
  audio: string | null;
  /** First moniker of the cast character reading the line; absent for narration. */
  reader?: string;
};
export type SessionMessage = {
  role: "user" | "assistant";
  content: string;
  readback?: boolean;
  /** Readback started in the composer; it is kept out of the chat log. */
  composer?: boolean;
  sentences?: SessionSentence[];
};
export type SessionFile = {
  format: typeof SESSION_FORMAT;
  version: number;
  exportedAt: string;
  messages: SessionMessage[];
};

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseMessage(raw: unknown, index: number): SessionMessage {
  const label = `Message ${index + 1}`;
  if (!isRecord(raw)) throw new Error(`${label} is invalid.`);
  if (raw.role !== "user" && raw.role !== "assistant")
    throw new Error(`${label} has an unknown role.`);
  if (typeof raw.content !== "string")
    throw new Error(`${label} has no text.`);

  const message: SessionMessage = { role: raw.role, content: raw.content };
  if (raw.readback === true) message.readback = true;
  if (raw.composer === true) message.composer = true;

  if (raw.sentences !== undefined) {
    if (!Array.isArray(raw.sentences))
      throw new Error(`${label} has invalid sentences.`);
    message.sentences = raw.sentences.map((sentence, sentenceIndex) => {
      if (!isRecord(sentence) || typeof sentence.text !== "string")
        throw new Error(`${label} sentence ${sentenceIndex + 1} has no text.`);
      if (
        sentence.audio !== undefined &&
        sentence.audio !== null &&
        typeof sentence.audio !== "string"
      )
        throw new Error(`${label} sentence ${sentenceIndex + 1} has invalid audio.`);
      if (sentence.reader !== undefined && typeof sentence.reader !== "string")
        throw new Error(`${label} sentence ${sentenceIndex + 1} has an invalid reader.`);
      return {
        text: sentence.text,
        audio: sentence.audio ?? null,
        ...(sentence.reader ? { reader: sentence.reader } : {}),
      };
    });
  }

  return message;
}

// Parses and validates an exported session. Throws with a user-readable reason.
export function parseSession(text: string): SessionFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file is not a VoiceStudio session.");
  }
  if (!isRecord(data) || data.format !== SESSION_FORMAT)
    throw new Error("That file is not a VoiceStudio session.");
  if (data.version !== SESSION_VERSION)
    throw new Error(`Unsupported session version: ${String(data.version)}.`);
  if (!Array.isArray(data.messages))
    throw new Error("The session has no messages.");

  return {
    format: SESSION_FORMAT,
    version: SESSION_VERSION,
    exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : "",
    messages: data.messages.map(parseMessage),
  };
}
