import { expect, test } from "vitest";
import { calibrateSilence, DEFAULT_SILENCE_THRESHOLD, rms } from "../src/dictation";

test("rms measures signal level", () => {
  expect(rms(new Float32Array([0, 0, 0, 0]))).toBe(0);
  expect(rms(new Float32Array([1, -1, 1, -1]))).toBe(1);
  expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
  expect(rms(new Float32Array([]))).toBe(0);
});

test("calibration sits above the quiet floor and is clamped", () => {
  expect(calibrateSilence([])).toBe(DEFAULT_SILENCE_THRESHOLD);
  expect(calibrateSilence([0.002, 0.003, 0.004])).toBeCloseTo(0.01);
  expect(calibrateSilence([0.02, 0.02, 0.02])).toBeCloseTo(0.05);
  expect(calibrateSilence(Array(10).fill(0.5))).toBeCloseTo(0.2);
  // One stray spike does not raise the threshold.
  expect(calibrateSilence([0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.9])).toBeCloseTo(
    0.025,
  );
});
