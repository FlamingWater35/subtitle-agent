import { describe, expect, it } from 'vitest';
import { downsampleWaveform, waveformSampleRate } from './waveform.js';

describe('timeline waveform', () => {
  it('keeps short waveforms unchanged and bounds long ones', () => {
    expect(downsampleWaveform([0.2, 0.8, 0.4], 10)).toEqual([0.2, 0.8, 0.4]);
    const long = Array.from({ length: 100_000 }, (_, index) => (index % 1000) / 1000);
    const bars = downsampleWaveform(long, 200);
    expect(bars).toHaveLength(200);
    expect(bars.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(Math.max(...bars)).toBeCloseTo(0.999);
  });

  it('uses fewer samples per second for long videos', () => {
    expect(waveformSampleRate(31_000)).toBe(60);
    expect(waveformSampleRate(300_000)).toBe(16);
    expect(waveformSampleRate(1_532_000)).toBe(3);
    expect(waveformSampleRate(3_600_000)).toBe(2);
    expect(waveformSampleRate(0)).toBe(60);
  });

  it('clamps invalid peaks and non-positive limits', () => {
    expect(downsampleWaveform([-1, 2, Number.NaN, 0.5], 10)).toEqual([0, 1, 0, 0.5]);
    expect(downsampleWaveform([0.2, 0.4], 0)).toHaveLength(1);
  });
});
