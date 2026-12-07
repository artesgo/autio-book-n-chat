import { describe, expect, test } from "vitest";
import { calibrateSilence, DEFAULT_SILENCE_THRESHOLD, meterFill, rms } from "../src/dictation";

describe("Dictation level metering", () => {
  test("RMS measures the signal level of a sample block", () => {
    expect(rms(new Float32Array([0, 0, 0, 0]))).toBe(0);
    expect(rms(new Float32Array([1, -1, 1, -1]))).toBe(1);
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rms(new Float32Array([]))).toBe(0);
  });

  test("Silence calibration stays above the quiet floor and within bounds", () => {
    expect(calibrateSilence([])).toBe(DEFAULT_SILENCE_THRESHOLD);
    expect(calibrateSilence([0.002, 0.003, 0.004])).toBeCloseTo(0.01);
    expect(calibrateSilence([0.02, 0.02, 0.02])).toBeCloseTo(0.05);
    expect(calibrateSilence(Array(10).fill(0.5))).toBeCloseTo(0.2);
    // One stray spike does not raise the threshold.
    expect(calibrateSilence([0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.9])).toBeCloseTo(
      0.025,
    );
  });

  test("The level meter places the threshold at one third and clamps both ends", () => {
    expect(meterFill(0, 0.02)).toBe(0);
    expect(meterFill(0.02, 0.02)).toBeCloseTo(1 / 3);
    expect(meterFill(0.04, 0.02)).toBeCloseTo(2 / 3);
    expect(meterFill(0.06, 0.02)).toBe(1);
    expect(meterFill(1, 0.02)).toBe(1);
    expect(meterFill(-0.1, 0.02)).toBe(0);
    // A missing threshold would otherwise divide by zero.
    expect(meterFill(0.5, 0)).toBe(0);
  });
});
