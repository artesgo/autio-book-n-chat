# 0006 — Infer speakers from dialogue tags and recent mentions

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Requiring `Name:` labels for every dialogue line is accurate but rigid. Pasted
stories normally use quoted dialogue and tags: `"That's right," said Mark.` or
`Mary walked in. "Hello?"`. Users expect Mark to speak the first line and Mary
the second without rewriting the story.

The app is local-only and readback works without a language model, so speaker
detection has to be a deterministic text heuristic.

## Decision

Parse quoted dialogue out of prose and attribute it to one speaker per line.

- Explicit `Name:` and `Narrator:` labels still win over everything else.
- A line is split into narration and quoted segments. Narration and dialogue
  tags keep the narrator voice; only the quoted segments are cast.
- For a quoted line, the speaker is the name nearest a speech verb in the text
  outside the quotes (`said`, `asked`, `mumbled`, `whispered`, ...). This
  handles `"Hi," said Mark`, `Mark said, "Hi"` and
  `Mark said to David, "Hi"` as Mark, while a name inside the quote (David) is
  ignored.
- If there is no speech verb, the first name after the closing quote or the last
  name before the opening quote is used. This catches `"Hi." Mark smiled.` and
  `Alice walked in. "Hi."`.
- If the line names nobody, it goes to the last character mentioned in the
  narration. Consecutive unattributed quotes alternate between the last two
  mentioned characters, so a back-and-forth exchange needs no tags. A tagged
  quote hands the next unattributed reply to the other character.
- Name candidates are capitalised words that are not common sentence starters,
  pronouns, auxiliaries, contractions or titles. Word-boundary guards keep path
  segments and URLs out.
- Only characters who speak enter the cast list. A narration-only name gets a
  dropdown once a line is attributed to it.
- Straight and curly double quotes are supported; single quotes are not because
  they are ambiguous with apostrophes.
- The narrator still falls back to the voice selected in Speech settings, and
  character mappings are persisted by lower-case name.

## Consequences

**Positive**

- Pasted prose works without editing: tags and recent mentions are enough.
- Narration, tags and dialogue get the right voices; only quotes are cast.
- The heuristic is deterministic and unit tested, with no extra model call.
- Explicit labels remain an exact escape hatch when inference is wrong.

**Negative**

- Capitalisation and a stopword list cannot reliably tell names from places,
  titles or unusual sentence starters.
- Multi-word names in narration are tracked by their last word; only the tag
  path understands multi-word names.
- Quotes spanning multiple lines and single-quoted dialogue are not parsed.
- Alternation assumes the two most recently mentioned characters are the two
  speakers; a third character in the scene can be cast into the exchange.
- A quote with no tag and no recent name stays with the narrator, which may be
  wrong, but is the only safe fallback.

## Alternatives considered

- **Keep requiring `Name:` labels.** Rejected: too much editing for pasted
  prose, and it ignores natural dialogue tags.
- **Ask the LLM to attribute lines.** Rejected: non-deterministic, slower, and
  readback is designed to work without a chat model.
- **Attribute every quote to the previous speaker only.** Rejected: wrong as
  soon as a new tag appears.
- **Use a full NLP library or name database.** Rejected: heavy dependency for a
  small heuristic that the user can override by labelling a line.
