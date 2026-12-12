export type Playback = { msg: number; index: number };

type MessageLike = { sentences?: readonly unknown[]; revealed?: number };

type SentenceText = { text: string };
type TranscriptLike = readonly { sentences?: readonly SentenceText[] }[];
export type Progress = { text: string; msg: number; index: number };

export function findSentence(
  messages: TranscriptLike,
  progress: Progress | null,
): Playback | null {
  if (!progress) return null;
  if (messages[progress.msg]?.sentences?.[progress.index]?.text === progress.text)
    return { msg: progress.msg, index: progress.index };
  for (let msg = 0; msg < messages.length; msg++) {
    const sentences = messages[msg].sentences ?? [];
    for (let index = 0; index < sentences.length; index++) {
      if (sentences[index].text === progress.text) return { msg, index };
    }
  }
  return null;
}

export function sentencesLeft(m: MessageLike | undefined, i: number, playback: Playback | null) {
  return playback?.msg === i ? Math.max(0, (m?.sentences?.length ?? 0) - playback.index - 1) : 0;
}

export function sentenceRead(
  m: MessageLike,
  i: number,
  k: number,
  playback: Playback | null,
  busy: boolean,
  ttsBusy: number,
) {
  return playback?.msg === i && k < playback.index && !readOut(m, i, playback, busy, ttsBusy);
}

export function readOut(
  m: MessageLike,
  i: number,
  playback: Playback | null,
  busy: boolean,
  ttsBusy: number,
) {
  const n = m.sentences?.length ?? 0;
  if (!n || (m.revealed ?? 0) < n) return false;
  if (playback?.msg !== i) return true;
  return playback.index >= n && !busy && ttsBusy === 0;
}

export function holdsPlayback(
  playback: Playback | null,
  sentenceCount: number,
  streaming: boolean,
  pendingTts: number,
) {
  return (
    playback !== null &&
    (streaming || pendingTts > 0 || playback.index < sentenceCount)
  );
}
