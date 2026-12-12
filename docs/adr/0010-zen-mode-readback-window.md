# 0010 — Zen mode reads a fixed window of lines around the current one

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

Reading a long story in the composer, the editor chrome — toolbar, cast panel,
chapter list, per-line reader selects and actions — competes for attention, and
a full transcript scrolling past the readback is distracting. The user wants the
text being read to be the only thing on screen, with a stable viewport that
follows the voice.

## Decision

A Zen toggle (button, Escape to leave) hides the editor chrome and shows only a
window of lines centred on the line being read (`readRevealed`):

- The current line and the two nearest each way render at full size.
- The outermost line each way (distance 3) is the animated edge: it collapses
  (`grid-template-rows: 0fr`, zero margin, opacity and scale to 0) as the
  readback moves past it.
- Everything beyond distance 3 is hidden.

The collapse and expand transition over 700ms (grid rows, margin, opacity,
transform), so lines glide out of the window instead of jumping, and the window
feels like a conveyor following the voice. Only the outermost line animates;
everything nearer stays at full size.

## Consequences

**Positive**

- Attention stays on the text being read; chrome and distant lines are gone.
- The viewport is stable and follows playback, so the reader is not hunting for
  the current line.
- The animation makes the window feel continuous rather than snapping.

**Negative**

- Lines outside the window are not visible, so scanning ahead or back requires
  leaving Zen.
- The 700ms transition is not covered by the `prefers-reduced-motion` block,
  which only disables the chat and dictation animations.

## Alternatives considered

- **Hide all chrome but keep the full transcript.** Rejected: the scrolling
  transcript still pulls attention away from the current line.
- **Show a fixed number of lines without animation.** Rejected: lines would pop
  in and out as the readback moves, which is jarring.
- **Centre the window on the last revealed line instead of the playing line.**
  Rejected: the playing line is what the user is listening to, so it is the
  right anchor.