# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The developer and a few technical friends who already run LM Studio and a local
text-to-speech engine on their own machines. They use it at the desk, hands-free,
to talk with a local model, hear replies spoken, and read pasted stories aloud
with a different voice per character.

## Product Purpose

A desktop, voice-first chat client that keeps every word and every spoken clip on
the local machine. It exists so spoken conversation with a local model, and
multi-voice story readback, need no cloud service. Success means the user can
send a message or paste a story and hear it read in the right voices without
leaving the app or the machine.

## Positioning

The app combines two things a normal chat client does not: it runs entirely
against localhost services, and it casts a pasted story into characters, each
with its own saved local voice. Character names, aliases and quoted dialogue are
parsed from the text itself, so the same story can be read back in distinct
voices with no manual scripting.

## Operating Context

- Windows desktop app built with Tauri 2, React 19 and TypeScript.
- Chat comes from LM Studio on the local machine.
- Speech comes from VoiceStudio (`127.0.0.1:3900`) or Pocket TTS, switchable at
  runtime; a bundled Pocket TTS sidecar ships with the Windows build.
- Users paste prose into the draft for readback, or chat with the model and hear
  each sentence as it streams.
- Sessions are exported to and re-imported from a single JSON file containing the
  transcript, audio clips and reader labels.

## Capabilities and Constraints

- Three modes: Chat (streamed reply, spoken sentence by sentence), Stream (text
  only) and Readback (speak the draft with no model).
- Characters may have several monikers; any moniker resolves to the same
  character and voice.
- Story parsing handles explicit `Name:` lines, dialogue tags, the
  latest-mentioned character, alternating unattributed quotes, and inline
  mentions; place names are never cast.
- New cast names default to the narrator voice; assigning a character from the
  cast list can merge names into an existing character or create a new one.
- A Readers toggle labels cast-read lines with the character's first moniker;
  narrator lines stay unlabelled.
- Exported sessions re-import with text, audio and reader metadata intact, and
  resume at the last-played sentence, paused.
- Constraint confirmed by the user: local-only, no cloud service; nothing may
  leave the machine.
- Releases are unsigned, and the Windows build bundles the Pocket TTS sidecar.

## Brand Commitments

The product name is VoiceStudio Chat. No other identity constraint was
established.

## Evidence on Hand

- `README.md`: user-facing feature documentation, commands and known limits.
- `README-SPEC.md`: generated functional test specification.
- `tests/`: 84 tests in 8 grouped files covering parsing, characters, sessions
  and playback.
- `docs/`: architecture decision records.
- No customer quotes, benchmarks, pricing or testimonials exist; future work must
  not invent them.

## Product Principles

1. Keep it on the machine. Local-only is a product promise, not a default.
2. The voice leads. Text appears when its audio actually plays, so the transcript
   never runs ahead of the speech.
3. Respect the text. Story casting follows what the writing actually says,
   including aliases, tags and inline mentions.
4. A session is durable. Exported text, audio and reader labels come back intact.
5. Degrade instead of failing. If LM Studio is unreachable, readback still works.
