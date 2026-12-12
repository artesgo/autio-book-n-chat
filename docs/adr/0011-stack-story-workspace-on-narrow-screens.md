# 0011 — Stack the story workspace on narrow screens

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

On wide screens the story workspace is a two-column grid: the editor (with the
readback lines) on the left at `1.5fr`, and the side panel — cast, chapters,
settings — on the right at a minimum of `15rem`. Each column scrolls
independently, and the readback lines are bottom-anchored inside the editor.

Below about 820px that second column is too narrow to be usable, and two
side-by-side scroll areas fight for the little vertical space available.

## Decision

At `max-width: 820px` the workspace collapses to a single column:

- The workspace becomes a vertical flex column.
- The editor takes the flexible space (`flex: 1`, `min-height: 0`) and is the
  scroll container.
- The readback lines lose their own scroll (`flex: 0 0 auto`,
  `overflow-y: visible`) and ride along with the editor.
- The side panel is pinned at its natural height (`flex: 0 0 auto`) below the
  editor instead of competing for width.

A second breakpoint at `max-width: 640px` tightens chat padding, message width
and the top bar for phones.

## Consequences

**Positive**

- The editor gets the full width and height on narrow screens.
- The side panel stays reachable without being squeezed into a sliver.
- Only one scroll area is active, so scrolling is predictable.

**Negative**

- The cast and chapters move below the editor, so they are off-screen while
  reading a long story.
- Two breakpoints to maintain instead of one fluid grid.

## Alternatives considered

- **Keep the two-column grid and shrink the side panel.** Rejected: below the
  minimum width the panel becomes unusable.
- **Move the side panel into a drawer or modal.** Rejected as more machinery
  than this layout needs; stacking keeps everything on one screen.
- **Let the side panel scroll independently on mobile.** Rejected: two nested
  scroll areas in a short viewport are confusing.