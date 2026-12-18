import {
  formatClock,
  normalizeSpeechSegments,
  type SpeechSegment,
} from '@subtitle-agent/core-domain';

export interface AudioActivityRequest {
  startMs: number;
  endMs: number;
  /** Target bin width. The builder widens it when needed to stay under maxBins. */
  resolutionMs?: number;
  maxBins?: number;
}

export interface AudioActivityResult {
  startMs: number;
  endMs: number;
  binMs: number;
  peaks: number[];
  speechSegments: SpeechSegment[];
  silenceGaps: SpeechSegment[];
  speechMs: number;
  source: 'analysis' | 'waveform' | 'none';
}

export interface PeakActivityOptions {
  minAmplitude?: number;
  bridgeMs?: number;
  minSpeechMs?: number;
}

/**
 * Lightweight fallback for hosts without silence detection. Converts a normalized
 * peak waveform into speech-like activity regions. It is intentionally conservative:
 * short spikes and tiny gaps are ignored so text timing does not twitch.
 */
export function speechSegmentsFromPeaks(
  peaks: readonly number[],
  samplesPerSecond: number,
  options: PeakActivityOptions = {},
): SpeechSegment[] {
  const rate = Math.max(1, samplesPerSecond);
  const minAmplitude = options.minAmplitude ?? 0.06;
  const bridgeMs = Math.max(0, options.bridgeMs ?? 220);
  const minSpeechMs = Math.max(0, options.minSpeechMs ?? 80);
  if (peaks.length === 0) return [];
  const msPerSample = 1000 / rate;
  const runs: SpeechSegment[] = [];
  let runStart: number | null = null;
  for (let index = 0; index < peaks.length; index += 1) {
    const active = (peaks[index] ?? 0) >= minAmplitude;
    if (active && runStart === null) runStart = index;
    if (!active && runStart !== null) {
      runs.push({
        startMs: Math.round(runStart * msPerSample),
        endMs: Math.round(index * msPerSample),
      });
      runStart = null;
    }
  }
  if (runStart !== null) {
    runs.push({
      startMs: Math.round(runStart * msPerSample),
      endMs: Math.round(peaks.length * msPerSample),
    });
  }
  const bridged = normalizeSpeechSegments(runs, bridgeMs);
  return bridged.filter((segment) => segment.endMs - segment.startMs >= minSpeechMs);
}

function clampRange(
  peaks: readonly number[],
  samplesPerSecond: number,
  request: AudioActivityRequest,
) {
  const waveformEndMs = Math.round((peaks.length / Math.max(1, samplesPerSecond)) * 1000);
  const startMs = Math.max(0, Math.round(request.startMs));
  const endMs = Math.max(startMs + 1, Math.round(request.endMs));
  return { startMs, endMs, waveformEndMs };
}

/** Builds a compact, range-limited envelope plus speech/silence gaps for the agent. */
export function buildAudioActivity(
  peaks: readonly number[],
  samplesPerSecond: number,
  speechSegments: readonly SpeechSegment[],
  request: AudioActivityRequest,
): AudioActivityResult {
  const rate = Math.max(1, samplesPerSecond);
  const { startMs, endMs } = clampRange(peaks, rate, request);
  const resolutionMs = Math.min(2_000, Math.max(20, Math.round(request.resolutionMs ?? 100)));
  const maxBins = Math.min(400, Math.max(10, Math.round(request.maxBins ?? 200)));
  const durationMs = endMs - startMs;
  const binMs = Math.max(resolutionMs, Math.ceil(durationMs / maxBins));
  const binCount = Math.max(1, Math.ceil(durationMs / binMs));
  const binPeaks: number[] = [];
  for (let bin = 0; bin < binCount; bin += 1) {
    const binStart = startMs + bin * binMs;
    const binEnd = Math.min(endMs, binStart + binMs);
    const firstSample = Math.max(0, Math.floor((binStart / 1000) * rate));
    const lastSample = Math.min(
      peaks.length - 1,
      Math.max(firstSample, Math.ceil((binEnd / 1000) * rate) - 1),
    );
    let peak = 0;
    for (let index = firstSample; index <= lastSample; index += 1) {
      peak = Math.max(peak, peaks[index] ?? 0);
    }
    binPeaks.push(Math.round(Math.max(0, Math.min(1, peak)) * 100) / 100);
  }

  const provided = normalizeSpeechSegments(speechSegments);
  const source: AudioActivityResult['source'] =
    provided.length > 0 ? 'analysis' : peaks.length > 0 ? 'waveform' : 'none';
  const allSegments =
    source === 'analysis' ? provided : source === 'waveform' ? speechSegmentsFromPeaks(peaks, rate) : [];
  const speechSegmentsOut = allSegments
    .map((segment) => ({
      startMs: Math.max(startMs, segment.startMs),
      endMs: Math.min(endMs, segment.endMs),
    }))
    .filter((segment) => segment.endMs > segment.startMs);
  const silenceGaps: SpeechSegment[] = [];
  let cursor = startMs;
  for (const segment of speechSegmentsOut) {
    if (segment.startMs > cursor) {
      silenceGaps.push({ startMs: cursor, endMs: segment.startMs });
    }
    cursor = Math.max(cursor, segment.endMs);
  }
  if (cursor < endMs) silenceGaps.push({ startMs: cursor, endMs });

  return {
    startMs,
    endMs,
    binMs,
    peaks: binPeaks,
    speechSegments: speechSegmentsOut,
    silenceGaps,
    speechMs: speechSegmentsOut.reduce(
      (total, segment) => total + (segment.endMs - segment.startMs),
      0,
    ),
    source,
  };
}

/** Terse text form; one token-light line for the envelope and bounded segment lists. */
export function formatAudioActivity(result: AudioActivityResult): string {
  const sourceLabel =
    result.source === 'analysis'
      ? 'silence analysis'
      : result.source === 'waveform'
        ? 'waveform fallback, not silence analysis'
        : 'no audio activity';
  const segments = result.speechSegments
    .slice(0, 80)
    .map((segment) => `${formatClock(segment.startMs)}–${formatClock(segment.endMs)}`)
    .join(', ');
  const gaps = result.silenceGaps
    .filter((gap) => gap.endMs - gap.startMs >= 400)
    .slice(0, 16)
    .map((gap) => `${formatClock(gap.startMs)}–${formatClock(gap.endMs)}`)
    .join(', ');
  const moreSegments =
    result.speechSegments.length > 80
      ? ` … ${result.speechSegments.length - 80} more; request a narrower range`
      : '';
  return [
    `Audio activity ${formatClock(result.startMs)}–${formatClock(result.endMs)} · ${result.binMs} ms bins (${result.peaks.length}) · ${sourceLabel}`,
    `Speech/audio segments (${result.speechSegments.length}, ${(result.speechMs / 1000).toFixed(2)}s): ${segments || 'none detected'}${moreSegments}`,
    `Gaps ≥ 400 ms: ${gaps || 'none'}`,
    `Peaks 0.00–1.00, one per bin starting at ${formatClock(result.startMs)}: ${result.peaks
      .map((peak) => peak.toFixed(2))
      .join(' ')}`,
  ].join('\n');
}
