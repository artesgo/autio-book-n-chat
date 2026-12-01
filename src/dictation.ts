// Mic level as RMS of -1..1 samples; speech sits well above room noise.
export const DEFAULT_SILENCE_THRESHOLD = 0.02;

export function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

// readings are RMS values collected while the room is quiet. A margin above the
// loudest quiet reading keeps fan hum and breathing from counting as speech.
export function calibrateSilence(readings: number[]): number {
  if (!readings.length) return DEFAULT_SILENCE_THRESHOLD;
  const sorted = [...readings].sort((a, b) => a - b);
  const floor = sorted[Math.floor((sorted.length - 1) * 0.9)];
  return Math.min(0.2, Math.max(0.01, floor * 2.5));
}
