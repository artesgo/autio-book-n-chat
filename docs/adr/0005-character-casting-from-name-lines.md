# 0005 — Cast characters from explicit `Name:` lines

- **Status:** Superseded in part by [0006](0006-infer-speakers-from-tags-and-mentions.md)
- **Date:** 2026-12-03

> Revised by 0006: quoted lines now infer their speaker from dialogue tags and
> recent mentions instead of requiring a `Name:` label.

## Context

Readback speaks a pasted story with one voice. Stories have dialogue, so users
want different characters to sound different. The app needs to know who is
speaking each line and let the user map that name to one of the voices the
active TTS engine offers.

Speaker attribution in prose (`"Hello," Alice said.`) needs natural-language
inference and is ambiguous. Screenplay style (a name on its own line followed
by dialogue) is also easy to misread as narration. The app is local-only, so a
model-based attribution pass would add another dependency.

## Decision

Parse only explicit character lines: a line beginning with `Name:` followed by
text, e.g. `ALICE: "Hello there."`.

- `parseStory()` returns an ordered list of `{ speaker, text }` lines and the
  distinct character names in first-seen order.
- Names may contain spaces, dots, apostrophes and hyphens but must start with a
  letter and may not contain a colon. At least one space is required after the
  colon, so times (`10:30`), Windows paths (`C:\...`) and URLs (`https://...`)
  stay narration.
- `Narrator:` is treated as narration with the label removed, not a character.
- Lines without a `Name:` prefix are narration.
- Character names are matched case-insensitively; the first spelling is shown.
- The readback composer shows a **Story cast** panel when characters are
  detected: a narrator dropdown plus one dropdown per character.
- Unassigned characters fall back to the narrator voice; the narrator falls
  back to the voice selected in Speech settings.
- Mappings are stored by lower-case name in `localStorage` and validated
  against the active engine's voice list, so they survive engine switches only
  when the voice exists there.
- Each line is sentence-split and enqueued with its line's voice, so the
  existing TTS queue and playback controls work unchanged.
- Casting applies to readback only; streamed chat replies keep the single
  selected voice.
- Auto-cast characters disabled, let user pick

## Consequences

**Positive**

- Deterministic, testable parsing with no extra model or network call.
- A user can see and correct the cast before speaking; voices are stored per
  character name and reused across stories.
- Mixed narrator/dialogue audio goes through the same queue, reveal and replay
  logic as a single-voice reply.
- Auto-cast takes away the agency away from the user
- Auto-cast also messes up what is a character or isn't

**Negative**

- Stories need `Name:` labels; quoted dialogue from prose is not attributed.
- A prose sentence like `She said: hello` is parsed as a character named
  "She said".
- Character voice mappings accumulate in `localStorage` and are never pruned.
- Speech starts only after readback is pressed; the cast panel disappears once
  the draft is cleared.
- Working Auto-cast would have been nice, revisit if name detection works better

## Alternatives considered

- **Infer speakers from `said Alice` attributions.** Rejected: fragile and
  ambiguous, and wrong guesses are worse than asking for a label.
- **Use the LLM to attribute lines.** Rejected: extra latency, non-determinism
  and a second model call for a formatting problem.
- **One voice per paragraph.** Rejected: does not map characters to voices.
- **Auto-assign a distinct voice per character.** Rejected: arbitrary-sounding
  casts; the user picks, with the narrator as a sensible fallback.
