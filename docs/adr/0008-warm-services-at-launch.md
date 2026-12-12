# 0008 — Warm services so the first request doesn't pay the cold-start cost

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

The local services load their models lazily. The first real request to a
service — the first chat completion, the first synthesis, the first use of a
given voice — pays a cold-start tax while the model or voice loads. In this app
the first request is usually the user's first sentence, so that latency lands
directly on the person using it.

VoiceStudio exposes a `/setup/warmup` endpoint, and a voice is only loaded by
using it, so a voice can be warmed with a throwaway synthesis request.

## Decision

Warm the services with discardable requests, split by what is known at launch:

- **Chat model** — warmed once at launch with a one-token request
  (`warm_lm`) as soon as the model list arrives.
- **Selected voices** — the user picks which voices to pre-load in Speech
  settings (`preloadVoices`); at launch each is warmed with one tiny synthesis
  request whose audio is discarded (`warm_voices`), one voice per call so the
  status can name the voice being warmed and one bad voice does not stop the
  rest.
- **TTS engine** — warmed on first use (`warmup`) when the user types the first
  character of a message or story line, since the engine choice may not be
  settled at launch.

Each warm runs at most once per launch (guarded by refs), and warm-up failures
are caught and non-fatal: they never block the real request that follows.

## Consequences

**Positive**

- The first real sentence is served by an already-loaded model or voice.
- Per-voice warm-up gives visible progress and isolates failures.
- Warming on first input keeps the launch cheap when the engine is unknown.

**Negative**

- Extra requests at launch and on first keystroke.
- Voices are warmed one at a time, so pre-loading many voices takes longer.
- A warm-up that fails is silently ignored; the cold-start cost returns for
  that voice or engine.

## Alternatives considered

- **Warm everything in one request.** Rejected: no per-voice progress, and one
  bad voice would fail the whole warm-up.
- **Warm only on first use.** Rejected for voices and the chat model: that is
  exactly the cold-start latency this decision removes.
- **Warm at launch regardless of selection.** Rejected: pre-loading every voice
  wastes time and bandwidth for voices the user will never pick.