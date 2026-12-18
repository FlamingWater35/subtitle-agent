import { describe, expect, it } from 'vitest';
import { createEvent } from './ast.js';
import { normalizeSpeechSegments, snapEventsToSpeech } from './speech-timing.js';

function event(startMs: number, endMs: number, isComment = false) {
  return createEvent({
    startMs,
    endMs,
    rawText: 'Line',
    isComment,
  });
}

describe('speech timing helpers', () => {
  it('normalizes and merges overlapping or nearly adjacent speech segments', () => {
    expect(
      normalizeSpeechSegments(
        [
          { startMs: 1000, endMs: 1500 },
          { startMs: 1540, endMs: 2000 },
          { startMs: 3000, endMs: 3000 },
          { startMs: 4000, endMs: 4800 },
        ],
        80,
      ),
    ).toEqual([
      { startMs: 1000, endMs: 2000 },
      { startMs: 4000, endMs: 4800 },
    ]);
  });

  it('aligns both cue edges to the overlapping speech segment', () => {
    const cue = event(900, 1900);
    const result = snapEventsToSpeech([cue], [{ startMs: 1000, endMs: 2000 }]);
    expect(result.changed).toBe(1);
    expect(result.operations[0]).toEqual({
      type: 'update',
      id: cue.id,
      patch: { startMs: 1000, endMs: 2000, lastModifiedBy: 'agent' },
    });
  });

  it('handles cues that span more than one speech segment', () => {
    const cue = event(950, 3950);
    const result = snapEventsToSpeech(
      [cue],
      [
        { startMs: 1000, endMs: 2000 },
        { startMs: 3000, endMs: 4000 },
      ],
    );
    expect(result.operations[0]).toMatchObject({
      type: 'update',
      patch: { startMs: 1000, endMs: 4000 },
    });
  });

  it('only moves requested boundaries when mode is start or end', () => {
    const cue = event(900, 1900);
    const segments = [{ startMs: 1000, endMs: 2000 }];
    expect(snapEventsToSpeech([cue], segments, { mode: 'start' }).operations[0]).toMatchObject({
      patch: { startMs: 1000, endMs: 1900 },
    });
    expect(snapEventsToSpeech([cue], segments, { mode: 'end' }).operations[0]).toMatchObject({
      patch: { startMs: 900, endMs: 2000 },
    });
  });

  it('does not move distant cues or shorten below the minimum duration', () => {
    const distant = event(0, 500);
    const distantResult = snapEventsToSpeech(
      [distant],
      [{ startMs: 5000, endMs: 6000 }],
      { maxShiftMs: 400 },
    );
    expect(distantResult.changed).toBe(0);
    expect(distantResult.skipped).toBe(1);

    const short = event(900, 1000);
    const shortResult = snapEventsToSpeech(
      [short],
      [{ startMs: 1000, endMs: 1300 }],
      { minDurationMs: 350 },
    );
    expect(shortResult.changed).toBe(0);
  });

  it('ignores comments and accepts user attribution', () => {
    const comment = event(900, 1900, true);
    const cue = event(900, 1900);
    const result = snapEventsToSpeech(
      [comment, cue],
      [{ startMs: 1000, endMs: 2000 }],
      { lastModifiedBy: 'user' },
    );
    expect(result.changed).toBe(1);
    expect(result.operations[0]).toMatchObject({ patch: { lastModifiedBy: 'user' } });
  });
});
