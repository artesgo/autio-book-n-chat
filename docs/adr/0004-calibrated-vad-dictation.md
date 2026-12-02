# 0004 — Calibrated voice-activity dictation

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Dictation should work like a conversation: speak, pause, and the message is
sent, with no button press per utterance. That requires deciding locally when
an utterance ends. Push-to-talk was not wanted, and sending every few seconds
regardless of speech would flood the chat with empty or partial messages.

Microphone levels vary enormously between rooms and devices. A fixed threshold
either cuts off quiet speakers or treats fan noise as speech.

## Decision

Use a client-side RMS voice-activity detector with a calibrated threshold.

- While dictation is on, `getUserMedia` opens the mic with echo cancellation
  and noise suppression.
- An `AnalyserNode` is sampled every 50 ms. A reading at or above
  `silenceThreshold` marks speech heard and resets the silence timer.
- An utterance ends after 1.2 s without speech, capped at 60 s of recording.
  The `MediaRecorder` stops, the blob is transcribed through VoiceStudio and
  sent as a chat message, then listening restarts on the same stream.
- Dictation reads the latest message thread through a ref, because
  transcription is asynchronous and the thread may have changed.
- The silence threshold is calibrated from 2.5 s of quiet room audio: the 90th
  percentile of RMS readings times 2.5, clamped to 1–20%. The 90th percentile
  ignores stray spikes; the margin keeps breathing and hum below the gate. The
  default without calibration is 2% (`DEFAULT_SILENCE_THRESHOLD`).
- The threshold is saved in `localStorage` (`voicestudio.silence`).
- A live mic-level meter in the composer shows the current RMS against the
  threshold while listening, so the user can see whether they are being heard.
- A session counter invalidates late async callbacks after the user stops
  dictation, and unused streams, timers and audio contexts are released when
  dictation stops or the window closes.

## Consequences

**Positive**

- Hands-free multi-turn use: each pause sends one message and listens again.
- Works across different mics and rooms after one short calibration.
- Pure RMS/calibration helpers are unit tested.

**Negative**

- Fixed constants (1.2 s silence, 60 s cap, 2.5× margin) are not configurable
  in the UI.
- Transcription depends on VoiceStudio, so dictation is unavailable without it.
- Non-speech noise above the threshold still starts an utterance; the
  transcript may be empty and produce "No speech detected."

## Alternatives considered

- **Push-to-talk.** Rejected: not hands-free.
- **Silence detection in Rust/WebAudio worklet.** Rejected: extra complexity
  for no benefit at this level of accuracy.
- **No calibration, fixed threshold.** Rejected: too fragile across rooms.
- **A cloud STT service.** Rejected: the app is local-only.
