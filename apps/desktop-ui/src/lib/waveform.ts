/**
 * Timeline waveform helpers.
 *
 * Long videos produce tens of thousands of peaks. Rendering each peak as a DOM
 * bar freezes the UI, so the overview waveform is downsampled to a fixed bar
 * budget and kept as a pure array for the timeline to map.
 */

export const MAX_WAVEFORM_BARS = 200;

/** Display samples extracted per second for a video of the given duration. */
export function waveformSampleRate(durationMs: number): number {
  const seconds = Math.max(1, durationMs / 1000);
  return Math.max(2, Math.min(60, Math.round(4800 / seconds)));
}

/** Keep the loudest peak in each bucket so speech bursts remain visible. */
export function downsampleWaveform(
  peaks: readonly number[],
  maxBars: number = MAX_WAVEFORM_BARS,
): number[] {
  const limit = Math.max(1, Math.floor(maxBars));
  const clamp = (value: number) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0;
  };
  if (peaks.length <= limit) return peaks.map(clamp);
  const result: number[] = [];
  for (let index = 0; index < limit; index += 1) {
    const start = Math.floor((index * peaks.length) / limit);
    const end = Math.max(start + 1, Math.floor(((index + 1) * peaks.length) / limit));
    let loudest = 0;
    for (let cursor = start; cursor < end && cursor < peaks.length; cursor += 1) {
      const value = clamp(peaks[cursor]!);
      if (value > loudest) loudest = value;
    }
    result.push(loudest);
  }
  return result;
}
