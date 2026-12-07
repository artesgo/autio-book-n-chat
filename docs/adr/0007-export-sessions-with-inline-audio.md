# 0007 — Export sessions as one JSON file with inlined audio

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

Messages and generated clips are session-only: clips are `blob:` URLs created
from TTS WAV bytes and never written to disk. Closing the window loses both the
transcript and the audio, and replaying an old conversation means asking TTS to
synthesize everything again. The user asked to export a session so its audio and
text can be re-imported and replayed as-is.

Audio clips can be large, there can be many of them, and the app must keep
working offline on Windows, macOS and Linux. Any format has to be validated on
import, because a corrupt or foreign file must not half-load into the UI.

## Decision

Export a single JSON file:

```json
{
  "format": "voicestudio-session",
  "version": 1,
  "exportedAt": "2026-12-04T12:00:00.000Z",
  "messages": [
    {
      "role": "assistant",
      "content": "Once upon a time.",
      "sentences": [{ "text": "Once upon a time.", "audio": "<base64 WAV>" }]
    }
  ]
}
```

- Sentence audio is inlined as base64; `audio: null` marks a clip whose synthesis
  failed, so its text still survives.
- `src/session.ts` owns the format constant, the types, base64 helpers and
  `parseSession()`, which validates the shape and throws a readable message.
- Import rebuilds `ChatMessage[]`, turning each clip back into a `blob:` URL and
  revoking the old session's URLs. Messages are shown fully revealed so the
  transcript reads immediately; replay then works with no TTS call.
- Import replaces the current transcript after a confirmation and is refused
  while a reply is streaming or TTS is queued.
- Save and open use native dialogs through the `tauri-plugin-dialog` Rust API
  (`save_session` / `load_session` commands), so the file lands wherever the user
  picks on every platform instead of relying on WebView download behavior.

## Consequences

**Positive**

- One portable file per session; re-import restores both text and exact audio.
- No new network or model dependency; the format is plain JSON and testable.
- Validation happens before any UI state is replaced.

**Negative**

- Base64 inflates the file by roughly a third, and a long spoken session makes a
  large JSON that is held in memory during export and import.
- The format stores only what playback needs (roles, text, readback flag,
  sentences, audio); it does not store settings, character voices or the
  selected engine.
- Version 1 has no forward compatibility: a newer file is rejected rather than
  partially read.

## Alternatives considered

- **A zip of `manifest.json` plus `.wav` files.** Smaller and streamable, but
  needs a zip dependency or a Rust archive command, and complicates import.
- **Store `blob:` URLs or file paths in the export.** Rejected: URLs are
  process-local and paths break on another machine.
- **Rely on `<a download>` and `<input type="file">`.** Rejected: download
  handling differs across the WebView2, WKWebView and WebKitGTK backends, while
  native dialogs behave the same everywhere.
- **Persist every session automatically.** Rejected: unbounded disk growth and
  a session list UI were not asked for.
