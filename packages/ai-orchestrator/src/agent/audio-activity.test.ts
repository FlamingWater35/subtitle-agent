import { describe, expect, it } from 'vitest';
import {
  buildAudioActivity,
  formatAudioActivity,
  speechSegmentsFromPeaks,
} from './audio-activity.js';

describe('audio activity', () => {
  it('derives conservative speech segments from a peak envelope', () => {
    const peaks = [0, 0, 0.8, 0.9, 0, 0.7, 0.8, 0, 0.01];
    const segments = speechSegmentsFromPeaks(peaks, 10, { bridgeMs: 120, minSpeechMs: 80 });
    expect(segments).toEqual([{ startMs: 200, endMs: 700 }]);
  });

  it('limits bins, samples the range, and reports speech and silence gaps', () => {
    const peaks = Array.from({ length: 100 }, (_, index) => (index >= 20 && index < 40) || (index >= 60 && index < 80) ? 0.8 : 0.05);
    const result = buildAudioActivity(
      peaks,
      20,
      [],
      { startMs: 0, endMs: 4000, resolutionMs: 50, maxBins: 10 },
    );
    expect(result.binMs).toBe(400);
    expect(result.peaks).toHaveLength(10);
    expect(result.peaks.filter((peak) => peak > 0.5).length).toBeGreaterThan(0);
    expect(result.source).toBe('waveform');
    expect(result.speechSegments.length).toBeGreaterThan(0);
    expect(result.silenceGaps.length).toBeGreaterThan(0);
    const text = formatAudioActivity(result);
    expect(text).toContain('Audio activity 00:00:00.000–00:00:04.000');
    expect(text).toContain('waveform fallback');
    expect(text).toContain('Peaks 0.00–1.00');
  });

  it('prefers stored speech analysis over the waveform fallback', () => {
    const peaks = new Array(40).fill(0.9);
    const result = buildAudioActivity(peaks, 20, [{ startMs: 500, endMs: 1200 }], {
      startMs: 0,
      endMs: 2000,
    });
    expect(result.source).toBe('analysis');
    expect(result.speechSegments).toEqual([{ startMs: 500, endMs: 1200 }]);
    expect(result.silenceGaps).toEqual([
      { startMs: 0, endMs: 500 },
      { startMs: 1200, endMs: 2000 },
    ]);
  });

  it('clips speech segments to the requested range and handles empty audio', () => {
    const result = buildAudioActivity(
      new Array(60).fill(0.5),
      20,
      [{ startMs: 100, endMs: 900 }, { startMs: 1500, endMs: 2500 }],
      { startMs: 500, endMs: 2000, resolutionMs: 100 },
    );
    expect(result.speechSegments).toEqual([
      { startMs: 500, endMs: 900 },
      { startMs: 1500, endMs: 2000 },
    ]);
    const empty = buildAudioActivity([], 20, [], { startMs: 0, endMs: 1000 });
    expect(empty.source).toBe('none');
    expect(formatAudioActivity(empty)).toContain('no audio activity');
  });
});
