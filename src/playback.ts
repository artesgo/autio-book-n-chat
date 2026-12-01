export type Playback = { msg: number; index: number };

type MessageLike = { sentences?: readonly unknown[]; revealed?: number };

// Sentences of message i not played yet.
export function sentencesLeft(m: MessageLike | undefined, i: number, playback: Playback | null) {
  return playback?.msg === i ? Math.max(0, (m?.sentences?.length ?? 0) - playback.index - 1) : 0;
}

// Sentence k has been spoken and greys out until the whole queue is done reading.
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

// Done being read: every sentence revealed and nothing still arriving.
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
