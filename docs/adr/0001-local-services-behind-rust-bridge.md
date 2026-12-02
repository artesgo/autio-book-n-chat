# 0001 — Run AI services locally behind the Rust bridge

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The app is a chat client for models the user already runs on their machine.
LM Studio, VoiceStudio and Pocket TTS all listen on loopback ports. The
frontend is a webview, so calling those ports directly would introduce CORS
handling, expose service URLs and keys to page code, and leave audio bytes to
be moved through `fetch` and Blob URLs.

The app also needs behaviour a webview cannot provide: spawning and killing a
bundled TTS sidecar, and auto-allowing microphone access.

## Decision

All network calls go through Tauri commands in `src-tauri/src/lib.rs`. The
frontend calls `invoke` and receives either JSON or raw audio bytes; it makes
no HTTP requests of its own.

- Fixed loopback endpoints live in Rust constants.
- VoiceStudio and LM Studio are reached with a TLS-less `reqwest` client, since
  the traffic never leaves `127.0.0.1`.
- TTS responses are returned as `tauri::ipc::Response` raw bytes, which the
  frontend turns into a Blob URL.
- Dictation audio travels the other way as a raw IPC body, with the container
  type in an `x-audio-type` header.
- The Pocket TTS sidecar is owned by Rust, started at setup and killed on app
  exit; its stdout/stderr are drained so a full pipe cannot stall it.
- Microphone permission requests are auto-allowed in the Tauri builder; other
  permission kinds keep Tauri's default handling.

## Consequences

**Positive**

- No CORS configuration and no service credentials in webview code.
- One place owns process lifetime, timeouts and service error messages.
- Audio stays as bytes over IPC rather than base64 inside JSON.
- The frontend stays testable pure TypeScript around the `invoke` boundary.

**Negative**

- Every new endpoint needs a Rust command registered in `invoke_handler`, plus
  a frontend wrapper.
- Errors arrive as formatted strings, not structured error types.

## Alternatives considered

- **Call localhost directly from the frontend.** Rejected: CORS, sidecar
  lifecycle, and mic permission are all outside the webview's reach.
- **Use a Tauri HTTP plugin from the frontend.** Rejected: still leaves audio
  conversion and sidecar management split across two runtimes.
- **Run the models in-process.** Rejected: LM Studio, VoiceStudio and Pocket TTS
  are separate products with their own model lifecycle and GPU use.
