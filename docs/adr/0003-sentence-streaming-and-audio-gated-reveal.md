# 0003 — Stream chat as sentences and reveal text when audio starts

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Waiting for an LLM to finish a reply before starting TTS makes the app feel
broken: silence for several seconds, then a burst of speech. TTS also speaks
naturally in sentences, not arbitrary token chunks. Streaming raw deltas
straight into TTS would produce choppy, mid-word synthesis.

A second problem is the transcript. If the whole reply is shown before its
audio is ready, the user reads ahead of the voice; if nothing is shown until
the end, there is no feedback that anything is happening.

## Decision

1. The reply streams from LM Studio over an SSE channel into the frontend.
2. `takeSentences()` pulls complete sentences off the accumulated buffer.
   Punctuation ends a sentence only when followed by whitespace, newlines
   always end one, and a small title list (`Mr`, `Mrs`, `Ms`, `Dr`, `Prof`,
   `Sr`, `Jr`, `St`) suppresses the split. Quoted titles work because leading
   non-letters are stripped before the check.
3. Complete sentences go into a promise chain (`ttsQueue`) that synthesizes
   them one at a time, in order. The chain guarantees non-overlapping TTS
   requests; `ttsBusy` counts in-flight work for the UI.
4. Finished sentences are stored on the message as `{ text, url }`. The bubble
   renders only `revealed` sentences, and `revealed` advances on the audio
   element's `playing`/`timeupdate` events, not when synthesis completes.
5. `ended` advances to the next sentence. Pausing reveals the remaining
   sentences so the text is never stuck hidden behind a blocked or broken
   clip.
6. `playback.ts` derives "sentences left", per-sentence grey-out and
   "message fully read" from `playback.index`, `busy` and `ttsBusy`, and is
   covered by unit tests.
7. The Rust command injects a system prompt asking for one or two short spoken
   sentences with no markdown, since replies are heard, not read.

## Consequences

**Positive**

- Speech starts after the first sentence instead of after the full reply.
- Synthesis order matches reading order; no overlapping voices.
- Transcript and audio stay in sync; text cannot outrun the voice.
- Splitting and playback rules are pure, tested functions.

**Negative**

- Sentence boundaries can be wrong for abbreviations not in the fixed list
  (notably `U.S.`), which only affects where a clip is cut.
- The reply cannot be spoken until punctuation arrives; a very long first
  sentence delays the first clip.
- Audio clips are kept as Blob URLs for the session with no eviction.

## Alternatives considered

- **Speak token chunks as they arrive.** Rejected: unintelligible prosody and
  many tiny TTS requests.
- **Wait for the full reply, then split.** Rejected: loses the latency win that
  motivates streaming.
- **Use a library sentence splitter.** Rejected: the incremental, whitespace
  aware version is small and already handles the cases this app sees.
- **Reveal text when synthesis completes.** Rejected: the user reads ahead of
  the voice.
