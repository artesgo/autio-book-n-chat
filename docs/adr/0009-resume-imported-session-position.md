# 0009 — Resume an imported session at the last-played sentence

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

Sessions can be exported and imported (ADR 0007), and the app remembers the
sentence that was playing when it last stopped. When an imported session is
opened, the user expects to pick up where they left off, not restart from the
top of the transcript.

The saved position is a `{ text, msg, index }` triple. The message and sentence
indices are only meaningful for the session they were recorded in: an imported
or edited session can have different messages, reordered sentences, or a
different number of them, so the indices may point at the wrong place or past
the end.

## Decision

`findSentence` resolves the saved position against the imported transcript:

1. If the saved `msg`/`index` still holds the saved sentence **text**, resume
   exactly there — the position is trusted.
2. Otherwise, search every message in reading order for the first sentence whose
   text matches, and resume there.
3. If no sentence matches, return `null` and playback starts from the top.

Text is the stable anchor; indices are a fast path that is only believed when
they still agree with the text.

## Consequences

**Positive**

- An unchanged session resumes at the exact sentence.
- A reordered or edited session still resumes near the right place via the text
  fallback instead of jumping to a stale index.
- The rule is a pure function covered by unit tests.

**Negative**

- If the same sentence text appears more than once, the fallback resumes at the
  first occurrence, which may not be the one that was playing.
- A session whose saved sentence was deleted starts from the top.

## Alternatives considered

- **Trust the saved indices blindly.** Rejected: an imported session can make
  them point at the wrong sentence or past the end.
- **Always search by text, ignore indices.** Rejected: the index fast path is
  exact and cheap for the common case where the session is unchanged.
- **Resume from the top always.** Rejected: loses the place the user left off,
  which is the point of persisting the position.