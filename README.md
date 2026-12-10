# VoiceStudio Chat

A desktop, voice-first chat client built with Tauri 2, React 19 and TypeScript.
It talks to models running on your own machine: **LM Studio** for chat and
**VoiceStudio** or **Pocket TTS** for speech. Nothing leaves the machine.

## Features

### Conversation

| Mode | What it does | Requires |
| --- | --- | --- |
| **Chat** | Streams a reply from LM Studio and speaks it sentence by sentence as it arrives. | LM Studio + a TTS engine |
| **Stream** | Streams a reply as text only, no speech. | LM Studio |
| **Readback** | Speaks the draft directly with the selected TTS engine, no LLM involved. Characters in a pasted story can each get their own voice. | A TTS engine |

The active mode is shown on the composer (the highlighted button) and is what
`Enter` uses. `Shift+Enter` inserts a newline. The mode persists for the next
message, so dictation and readback stay hands-free.

If LM Studio is unreachable, the app degrades to readback only instead of
failing: chat and dictation buttons are hidden, and the hint line says
"LM Studio is offline - readback only."

### Streaming speech

- The chat reply is split into sentences on the fly, so the first sentence is
  synthesized while the model is still writing the rest.
- Text appears in the bubble only when its audio actually starts playing, so
  the transcript never runs ahead of the voice.
- Synthesis is queued one sentence at a time, in order, to avoid competing TTS
  requests.
- Each assistant message gets a play/pause button, plus a "N left" counter.
  Pausing stops at the current sentence and keeps the revealed text; play
  resumes from there and keeps anything still queued hidden until it is spoken.
  Play on a finished message replays from the first sentence, hides every
  sentence again and reuses the audio already generated, with no new TTS
  request. Hovering a sentence shows a small play button that resumes from that
  sentence, hiding the ones after it. A chevron button on a message with hidden
  sentences reveals all of them so you can scan the reply and pick a sentence to
  play from; playing from there hides the rest again. Only one voice plays at a
  time.
- Spoken sentences grey out while the queue is playing and fade back when the
  message is fully read.
- While a reply is being prepared or spoken, an animated VU meter marks the
  message that is still working. If several replies are waiting on speech at
  once, each of them shows its own meter.
- Playback stays with the first reply that started; a newer send does not cut it
  off. The later reply keeps its generated audio and can be played from its
  message controls.

### Session export and import

`Export` in the header opens a native save dialog and writes the whole
transcript, plus every generated audio clip, to a single `.json` file. `Import`
opens a native file picker and reads that file back: messages, roles, readback
flags and sentence order are restored, and each clip is turned back into a
playable audio URL, so a re-imported session replays without calling any TTS
service again.

- The file is `{ format: "voicestudio-session", version, exportedAt, messages }`.
  Each sentence stores its text, its WAV bytes as base64 (`audio: null` when
  synthesis had failed), and the reader's first moniker when a cast character
  spoke it.
- Import replaces the current transcript after a confirmation. It is refused
  while a reply is streaming or TTS is still running.
- Unknown formats, newer versions and malformed messages are rejected with a
  readable error instead of a partial load.
- The app remembers the sentence that was last playing (`voicestudio.progress`).
  If an imported session still contains that sentence, the transcript opens at
  it, paused, with the earlier sentences greyed. Sentences still queued behind
  it stay hidden, exactly like a fresh reply, and the message shows how many are
  left; they appear only as they are spoken. The saved position is tried first,
  then the sentence text is searched in reading order.
- Audio is inlined as base64, so the file is roughly a third larger than the raw
  WAVs and a long, fully spoken session makes a large file.

### Two TTS engines

**VoiceStudio** (`http://127.0.0.1:3900`) is an OpenAI-compatible local
service. The app lists its TTS models and voices over `/v1/models` and
`/v1/audio/voices`, then requests WAV audio from `/v1/audio/speech`. Only
models tagged `kind: "tts"` are offered; speech-to-text models would fail on
that endpoint.

**Pocket TTS** (`http://localhost:8000`) is a Kyutai Pocket TTS server. On
Windows the binary ships as a Tauri sidecar, starts with the app, and is killed
on exit. On other platforms the app expects a standalone service
(`pocket-tts serve`). It exposes 26 built-in voices across English, French,
German, Italian, Portuguese and Spanish. The first launch downloads roughly
440 MB of model weights.

The engine is chosen in Speech settings; both are exposed through the same
`synthesize` path in the frontend, so message playback and readback work
identically with either.

### Voice pre-load

Speech settings has a **Pre-load on launch** list of the VoiceStudio voices.
On the next start, once VoiceStudio's voice list arrives, the app sends one
short synthesis request per selected voice and throws the audio away. A voice
is only loaded by being used, so this is what makes its first real sentence
instant instead of paying the model-load cost mid-reply.

- The work runs once at launch, only when the active engine is VoiceStudio and
  the chosen voices still exist in the list. Selecting none disables it.
- A pill in the header reads "Warming <voice>… N left" while it runs, then
  "Voices ready", which fades after 8 seconds. If a request fails the pill says
  "Voice pre-load failed"; one bad voice does not stop the others.
- Pre-load is best-effort: a failure never blocks chat or readback.

### Dictation

Dictation turns the app into a hands-free chat loop:

1. The mic is opened with echo cancellation and noise suppression.
2. A 50 ms RMS check watches the input level. Speech above the silence
   threshold starts an utterance.
3. After 1.2 s of silence (or 60 s of recording) the utterance is transcribed
   through VoiceStudio's `/transcribe` endpoint and sent as the next chat
   message.
4. The same mic immediately listens again, until dictation is switched off.

While listening, a live mic-level bar sits next to the status text. Its mark is
the silence threshold, so the bar reaching the mark means the input counts as
speech.

Because dictation sends after a delay, it always reads the latest conversation
thread rather than the one present when recording began. A second press of the
mic button stops dictation and releases the device.

**Silence calibration** (Speech settings) records the room for 2.5 s, takes the
90th percentile of the RMS readings, multiplies it by 2.5 and clamps the result
to 1–20%. That threshold is stored and used for all later utterances, so fan
hum and breathing do not count as speech. Without calibration the default is
2%.

### Story cast

Paste a story into the message box and press readback. A **Story cast** panel
appears above the composer with a narrator dropdown and one voice dropdown per
speaking character. Characters are found in three ways:

- `Name: text` labels the whole line to that character.
- A quoted line with a dialogue tag goes to the name nearest the speech verb:
  `"That's right," said Mark.` and `Mark said to David, "Hello."` both go to
  Mark. Names inside the quote, such as David, are ignored.
- A bare quote goes to the last character mentioned in the narration, or to the
  previous speaker. `Mark walked in.` followed by `"Hello?"` casts Mark.
- Consecutive unattributed quotes alternate between the last two mentioned
  characters, so a back-and-forth exchange needs no dialogue tags. With
  `Tomas and Smith argued.` the first quote is Smith, the second Tomas, and so
  on; a tagged quote hands the next reply to the other character.

```
Mark walked into the room.
"That's right," said Mark.
"I'm alright, David," mumbled Mary.
"Are you sure?"
```

The first two lines cast Mark, the third casts Mary, and the bare fourth line
continues with Mary. Narration and dialogue tags keep the narrator voice; only
the quoted part is synthesized with the character's voice. A character line or
quote is generated as one clip, so a multi-sentence quote keeps its prosody and
appears at once; narration is still split sentence by sentence.

- Both straight (`"..."`) and curly (`“...”`) double quotes are supported.
- Character names are matched ignoring case, spaces and punctuation, so
  `Alice Smith`, `Alice-Smith` and `alice smith` are one character. The first
  spelling seen is shown.
- A character can have several monikers (`Tomas`, `Smith`, `Engineer`). They
  resolve to one character and one voice, and the cast list shows a single row
  under the first name. When the story uses a specific moniker, that row is
  labelled with the moniker actually used, so a mention of `Engineer` is not
  shown as an unrelated alias such as `Richmond`.
- Saved monikers are also matched in narration, ignoring case and punctuation,
  so a line like `the engineer awoke` or `said the engineer,` followed by a quote
  casts that character even when the text is lower-case. A moniker such as
  `the engineer` matches as a whole phrase, not a substring of `engineering`.
  Punctuation in a moniker is optional in the text, so `Dr. Smith` also matches
  `Dr Smith`.
- A lowercase role in a dialogue tag (`said the engineer`, `asked the doctor`)
  names the speaker even when no moniker is saved. A leading `the`/`a`/`an` is
  ignored when resolving that name, so it still finds a character saved as
  `Engineer`.
- Inline mentions have priority: a name or moniker in the quote's line beats both
  the pronoun's referent and any character mentioned in an earlier paragraph. A
  name after a pronoun tag (`she said to Mark`) is treated as the addressee, not
  the speaker. After a tagged quote, the next bare quote is handed to the other
  speaker only if that speaker is a saved character or has already spoken; it is
  never handed to a place name from narration.
- Only characters who actually speak enter the cast list. Each character row has
  a voice dropdown that starts on `Narrator`. Picking a voice for a new name
  opens a dialog showing the sentence it was found in and asks whether to merge
  it into an existing character's monikers (keeping that character's voice) or
  keep it as a new character. Picking `Narrator` hands the line back to the
  narrator and removes the name from any character.
- A `Readers` toggle in the top bar labels each spoken line with the first
  moniker of the cast character reading it. Narrator lines and unassigned names
  stay unlabelled, and the toggle's state is remembered across launches.
- Unassigned characters fall back to the narrator voice, and the narrator falls
  back to the voice currently selected in Speech settings.
- The narrator choice and character mappings persist in `localStorage`, so
  reusing a name in a later story keeps its voice.
- Mappings apply to the active engine and are ignored if that voice is not
  offered by it; switching back restores them.

The **Characters** button above the speech settings gear opens a panel for
casting without a story: enter one or more comma-separated names (`Tomas, Smith,
Engineer`), pick a voice and add them. The voice list is whichever engine is
active (VoiceStudio or Pocket TTS), and any of the names speaks that character
when it appears in a pasted story. Adding names to an existing character merges
them into its list. Characters can be removed there too.

### Settings and persistence

All preferences live in `localStorage`; messages and generated audio are
session-only and are lost when the window closes unless you export the session.

| Key | Contents |
| --- | --- |
| `voicestudio.settings` | `engine`, `model`, `voice`, `pocketVoice`, `chatModel`, `narratorVoice`, `preloadVoices`, `characterVoices` |
| `voicestudio.volume` | Playback volume, clamped to 0–1 |
| `voicestudio.silence` | Dictation RMS threshold |
| `voicestudio.progress` | Last played sentence: `{ text, msg, index }`, used to resume an imported session |

The speech settings dialog also contains volume, TTS input/preview, engine and
voice selectors, and the silence calibration control. Corrupt or unparsable
values fall back to defaults instead of crashing.

## Architecture

```
React (src/)                       Rust (src-tauri/src/lib.rs)
┌──────────────────────┐          ┌──────────────────────────────┐
│ App.tsx              │  invoke  │ Tauri commands               │
│  chat / stream /     │ ───────► │  chat_completion_stream ─────┼──► LM Studio :1234
│  readback / dictation│          │  list_lm_models, warm_lm     │
│  playback, VAD       │          │  list_tts_models, list_voices│──► VoiceStudio :3900
│ sentences.ts         │ ◄─────── │  synthesize_speech           │
│ playback.ts          │  events  │  synthesize_pocket ──────────┼──► Pocket TTS :8000
│ settings.ts          │  / WAV   │  transcribe_speech           │
│ dictation.ts         │          │  warmup                      │
└──────────────────────┘          │ PocketServer sidecar manager │
                                  └──────────────────────────────┘
```

The frontend never makes network calls itself. Every service request goes
through a Tauri command, which keeps CORS out of the picture, lets the Rust
side own the sidecar lifecycle, and keeps audio as raw bytes over IPC.

### Frontend modules

| File | Responsibility |
| --- | --- |
| `src/App.tsx` | All UI state: messages, modes, playback, dictation, settings dialog. |
| `src/sentences.ts` | Incremental sentence splitter for the streaming reply. |
| `src/story.ts` | Parses pasted stories into narrator and `Name:` character lines. |
| `src/characters.ts` | Character monikers: alias lookup and merging name lists. |
| `src/playback.ts` | Pure helpers for "sentences left", "sentence read" and "message read out". |
| `src/dictation.ts` | RMS level measurement and silence-threshold calibration. |
| `src/session.ts` | Session export format: validation, base64 audio helpers. |
| `src/settings.ts` | Typed `localStorage` load/save helpers. |

### Tauri commands

| Command | Purpose |
| --- | --- |
| `list_lm_models` | Lists LM Studio models at startup; also the initial health check. |
| `warm_lm` | One-token request so the first reply does not pay the model load cost. |
| `chat_completion_stream` | Streams visible SSE deltas over a Tauri channel; injects the "short spoken replies" system prompt. |
| `list_tts_models` | Lists VoiceStudio models filtered to `kind: "tts"`. |
| `list_voices` | Lists VoiceStudio voices. |
| `warmup` | Warms the VoiceStudio TTS engine. |
| `warm_voices` | Loads each chosen VoiceStudio voice with a tiny synthesis request; audio is discarded. |
| `synthesize_speech` | Returns WAV bytes from VoiceStudio. |
| `synthesize_pocket` | Returns WAV bytes from Pocket TTS; waits up to 60 s for the bundled sidecar to load. |
| `transcribe_speech` | Accepts raw audio over IPC, forwards it as multipart to VoiceStudio, returns text. |
| `save_session` | Native save dialog, then writes the exported session JSON. |
| `load_session` | Native open dialog, then returns the chosen session file's text. |

### Sentence splitting rules

Punctuation ends a sentence only when followed by whitespace, so `3.14` and a
stream boundary right after a decimal point never split. Newlines always end a
sentence. A fixed list of titles (`Mr`, `Mrs`, `Ms`, `Dr`, `Prof`, `Sr`, `Jr`,
`St`) does not end one, including when quoted (`"Mr. Smith...`). The trade-off
is documented in [ADR 0003](docs/adr/0003-sentence-streaming-and-audio-gated-reveal.md).

## Prerequisites

- **Windows** for the bundled Pocket TTS sidecar; macOS/Linux can use a
  standalone Pocket TTS server or VoiceStudio.
- **LM Studio** with a chat model loaded, serving the OpenAI-compatible API on
  port `1234`.
- **VoiceStudio** on port `3900` for VoiceStudio TTS and all dictation
  transcription. Dictation is unavailable without it.
- **Pocket TTS** only if that engine is selected.

LM Studio is checked once when the app starts. If a chat request later fails to
reach it, the UI switches to readback-only until the app is restarted. VoiceStudio
is also checked at startup.

## Development

```bash
pnpm install
pnpm tauri dev        # run the desktop app
pnpm test             # frontend unit tests (Vitest)
pnpm spec             # refresh the test spec in README-SPEC.md
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
pnpm tauri build      # production bundle
pnpm build:windows    # Windows bundle
```

## Releases

Push a `v*` tag to build and publish the desktop bundles:

```bash
# bump the version in package.json, src-tauri/tauri.conf.json and src-tauri/Cargo.toml
git tag v0.2.0
git push origin v0.2.0
```

`.github/workflows/release.yml` builds Windows, Linux and both macOS
architectures, runs the frontend tests, and uploads the installers to a GitHub
Release named after the tag. A manual run from the Actions tab builds the
bundles without creating a release.

Tests cover the pure logic: sentence splitting, playback helpers, RMS and
calibration, settings persistence, story parsing, character monikers, SSE delta
parsing, TTS model filtering and audio filename selection. The UI and the live
services are exercised manually.

## Known limits

- Conversation history and generated audio are held in memory for the session
  only. Blob URLs are not evicted, so very long sessions grow memory.
- Playback assumes the TTS service returns valid WAV; other formats would need
  decoding first.
- Dictation records one utterance at a time; there is no barge-in during
  playback.
- The sentence splitter uses a small abbreviation list; acronyms such as
  `U.S.` still split.
- Story speaker detection is a capitalized-name heuristic for names that are
  not saved: unsaved names must be capitalized, a multi-word name in narration is
  tracked by its last word, and unusual capitalized words such as place names
  can be mistaken for people. Saved monikers are matched ignoring case and
  punctuation. A lowercase role tag (`said the engineer`) is only used when the
  phrase ends at punctuation or the end of the line.
- Unattributed dialogue alternates between the last two mentioned characters;
  with three or more people in a scene it can pick the wrong reply. With saved
  characters, it only alternates to a saved character or one who has already
  spoken, never to a place name picked up from narration.
- Only double-quoted dialogue is cast. Single quotes, quotes spanning lines and
  screenplay-style names on their own line are read as narration.
- The window opens at 800×600 and is freely resizable. Theming follows the OS
  color scheme; there is no manual light/dark toggle.
- Exported sessions inline their audio as base64, so a long spoken session makes
  a large JSON file that is held in memory during export and import.

## ADRs

- [0001 — Run AI services locally behind the Rust bridge](docs/adr/0001-local-services-behind-rust-bridge.md)
- [0002 — Ship two TTS engines behind one synthesis path](docs/adr/0002-dual-tts-engines.md)
- [0003 — Stream chat as sentences and reveal text when audio starts](docs/adr/0003-sentence-streaming-and-audio-gated-reveal.md)
- [0004 — Calibrated voice-activity dictation](docs/adr/0004-calibrated-vad-dictation.md)
- [0005 — Cast characters from explicit Name: lines](docs/adr/0005-character-casting-from-name-lines.md)
- [0006 — Infer speakers from dialogue tags and recent mentions](docs/adr/0006-infer-speakers-from-tags-and-mentions.md)
- [0007 — Export sessions as one JSON file with inlined audio](docs/adr/0007-export-sessions-with-inline-audio.md)
