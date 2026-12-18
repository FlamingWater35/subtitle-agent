import type { SubtitleEvent } from './ast.js';
import type { SubtitleOperation } from './commands.js';

export interface SpeechSegment {
  startMs: number;
  endMs: number;
}

export interface SpeechSnapOptions {
  /** Which cue boundaries may move. Default `both`. */
  mode?: 'both' | 'start' | 'end';
  /** Maximum distance a boundary may move. Default 400 ms. */
  maxShiftMs?: number;
  /** Refuse edits that would leave a cue shorter than this. Default 350 ms. */
  minDurationMs?: number;
  /** Speech segments separated by less than this are treated as one. Default 80 ms. */
  mergeGapMs?: number;
  lastModifiedBy?: 'user' | 'agent';
}

export interface SpeechSnapResult {
  operations: SubtitleOperation[];
  changed: number;
  skipped: number;
}

/** Sorts, validates, and merges tiny gaps so activity edges are stable. */
export function normalizeSpeechSegments(
  segments: readonly SpeechSegment[],
  mergeGapMs = 80,
): SpeechSegment[] {
  const clean = segments
    .filter(
      (segment) =>
        Number.isFinite(segment.startMs) &&
        Number.isFinite(segment.endMs) &&
        segment.endMs > segment.startMs,
    )
    .map((segment) => ({
      startMs: Math.max(0, Math.round(segment.startMs)),
      endMs: Math.max(0, Math.round(segment.endMs)),
    }))
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
  const merged: SpeechSegment[] = [];
  for (const segment of clean) {
    const previous = merged.at(-1);
    if (previous && segment.startMs <= previous.endMs + mergeGapMs) {
      previous.endMs = Math.max(previous.endMs, segment.endMs);
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

function intervalDistance(
  startMs: number,
  endMs: number,
  segment: SpeechSegment,
): number {
  if (endMs <= segment.startMs) return segment.startMs - endMs;
  if (segment.endMs <= startMs) return startMs - segment.endMs;
  return 0;
}

/**
 * Snaps cue boundaries to detected speech/audio activity. Deterministic and local:
 * boundaries only move when a plausible activity edge is within `maxShiftMs`, so
 * cues that already match, music-only cues, and wildly misplaced cues stay put.
 */
export function snapEventsToSpeech(
  events: readonly SubtitleEvent[],
  speechSegments: readonly SpeechSegment[],
  options: SpeechSnapOptions = {},
): SpeechSnapResult {
  const mode = options.mode ?? 'both';
  const maxShiftMs = Math.max(0, options.maxShiftMs ?? 400);
  const minDurationMs = Math.max(1, options.minDurationMs ?? 350);
  const segments = normalizeSpeechSegments(speechSegments, options.mergeGapMs ?? 80);
  const lastModifiedBy = options.lastModifiedBy ?? 'agent';
  const operations: SubtitleOperation[] = [];
  let skipped = 0;

  for (const event of events) {
    if (event.isComment || segments.length === 0) {
      skipped += 1;
      continue;
    }
    const overlapping = segments.filter(
      (segment) => segment.endMs > event.startMs && segment.startMs < event.endMs,
    );
    let targetStart: number;
    let targetEnd: number;
    if (overlapping.length > 0) {
      targetStart = overlapping[0]!.startMs;
      targetEnd = overlapping[overlapping.length - 1]!.endMs;
    } else {
      let nearest: SpeechSegment | null = null;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const segment of segments) {
        const distance = intervalDistance(event.startMs, event.endMs, segment);
        if (distance < nearestDistance) {
          nearest = segment;
          nearestDistance = distance;
        }
      }
      if (!nearest || nearestDistance > maxShiftMs) {
        skipped += 1;
        continue;
      }
      targetStart = nearest.startMs;
      targetEnd = nearest.endMs;
    }

    let nextStart = event.startMs;
    let nextEnd = event.endMs;
    if (
      mode !== 'end' &&
      Math.abs(targetStart - event.startMs) <= maxShiftMs
    ) {
      nextStart = Math.max(0, targetStart);
    }
    if (
      mode !== 'start' &&
      Math.abs(targetEnd - event.endMs) <= maxShiftMs
    ) {
      nextEnd = Math.max(0, targetEnd);
    }
    if (
      nextEnd <= nextStart ||
      nextEnd - nextStart < minDurationMs ||
      (nextStart === event.startMs && nextEnd === event.endMs)
    ) {
      skipped += 1;
      continue;
    }
    operations.push({
      type: 'update',
      id: event.id,
      patch: { startMs: nextStart, endMs: nextEnd, lastModifiedBy },
    });
  }

  return { operations, changed: operations.length, skipped };
}
