# 0002 — Ship two TTS engines behind one synthesis path

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Two local speech engines were available:

- **VoiceStudio** on port 3900, OpenAI-compatible, with selectable models and
  voices, and a transcription endpoint the dictation feature needs.
- **Pocket TTS** on port 8000, a small Kyutai model with 26 built-in voices
  that can be bundled as a Windows sidecar.

Neither is universally available. VoiceStudio has better voice selection but
must be installed and run; Pocket TTS works out of the box on Windows but needs
a separate server elsewhere and downloads ~440 MB of weights on first launch.

## Decision

Support both, selectable in Speech settings, behind a single frontend
`synthesize()` function. Each engine has its own Tauri command because their
APIs differ:

- `synthesize_speech` posts JSON to VoiceStudio's `/v1/audio/speech`.
- `synthesize_pocket` posts multipart form data to Pocket TTS (`text` +
  `voice_url`), and retries for up to 60 s when the bundled sidecar is still
  loading.

Both commands return WAV bytes, so message playback, sentence queueing,
readback and volume behave identically. On Windows the Pocket sidecar is
started at app setup and killed on exit; on other platforms the app only
probes for a standalone service and tells the user to run `pocket-tts serve`.

Only VoiceStudio models tagged `kind: "tts"` are listed, because STT models
would fail on `/audio/speech`.

## Consequences

**Positive**

- VoiceStudio users keep model and voice choice; Pocket users need no install
  or cloud account.
- One code path for playback, readback and sentence queueing.
- Dictation still works when only VoiceStudio is running, independent of the
  selected TTS engine.

**Negative**

- Two commands and two failure modes to keep working.
- The bundled sidecar is Windows-only and adds ~440 MB of downloads.
- Pocket TTS voices are fixed to the bundled list.

## Alternatives considered

- **Pocket TTS only.** Rejected: loses VoiceStudio model/voice choice and the
  install-free path on macOS/Linux.
- **VoiceStudio only.** Rejected: requires a separate service even on Windows,
  where a sidecar could make the app self-contained.
- **Abstract both behind a Rust trait.** Rejected as unnecessary: the frontend
  already has one `synthesize()` branch and each command is small.
