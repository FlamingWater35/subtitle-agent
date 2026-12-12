import { describe, expect, it } from 'vitest';
import {
  drawingPoints,
  drawingToSvgPath,
  equalizeKaraoke,
  moveDrawingPoint,
  karaokeTotalMs,
  makeKaraoke,
  parseAssDrawing,
  parseKaraoke,
  readAssPosition,
  removeAssPosition,
  scaleAssDrawing,
  writeAssPosition,
  writeKaraokeDurations,
} from './ass-edit.js';

describe('ASS positions', () => {
  it.each([
    ['{\\pos(420,90)}Sign', { x: 420, y: 90 }],
    ['{\\an7\\pos(-10, 100.5)}Text', { x: -10, y: 100.5 }],
    ['{\\move(10,20,30,40)}Text', { x: 10, y: 20 }],
    ['plain dialogue', null],
  ])('reads %s', (text, expected) => {
    expect(readAssPosition(text)).toEqual(expected);
  });

  it('updates pos without disturbing other tags', () => {
    expect(writeAssPosition('{\\fad(100,100)\\pos(10,20)}Hello', { x: 30, y: 40 })).toBe(
      '{\\fad(100,100)\\pos(30,40)}Hello',
    );
  });

  it('updates the start of a move and preserves its end', () => {
    expect(writeAssPosition('{\\move(1,2,3,4,500)}Hi', { x: 8, y: 9 })).toBe(
      '{\\move(8,9,3,4,500)}Hi',
    );
  });

  it('prefixes a position when none exists', () => {
    expect(writeAssPosition('Hello', { x: 10, y: 20 })).toBe('{\\pos(10,20)}Hello');
  });

  it('removes only the position tag', () => {
    expect(removeAssPosition('{\\pos(1,2)\\b1}Hi')).toBe('{\\b1}Hi');
  });
});

describe('karaoke timing', () => {
  const line = '{\\k20}He{\\kf30}llo {\\ko10}there';

  it('parses syllables and cumulative time', () => {
    const syllables = parseKaraoke(line);
    expect(syllables).toHaveLength(3);
    expect(syllables[1]).toMatchObject({ durationCs: 30, text: 'llo ', startMs: 200, endMs: 500 });
    expect(karaokeTotalMs(line)).toBe(600);
  });

  it('edits durations in order and leaves text intact', () => {
    expect(writeKaraokeDurations(line, [5, 6])).toBe(
      '{\\k5}He{\\kf6}llo {\\ko10}there',
    );
  });

  it('builds a syllable track from plain text', () => {
    const result = makeKaraoke('Hello', 1000);
    expect(parseKaraoke(result).map((syllable) => syllable.text)).toEqual([
      'H',
      'e',
      'l',
      'l',
      'o',
    ]);
    expect(karaokeTotalMs(result)).toBe(1000);
  });

  it('equalizes durations without losing the last remainder', () => {
    const result = equalizeKaraoke(line, 1000);
    expect(karaokeTotalMs(result)).toBe(1000);
    expect(parseKaraoke(result).map((syllable) => syllable.text)).toEqual(['He', 'llo ', 'there']);
  });
});

describe('vector drawing', () => {
  const drawing = '{\\p1}m 0 0 l 100 0 100 80 c{\\p0}';

  it('parses commands and bounds', () => {
    const parsed = parseAssDrawing(drawing);
    expect(parsed?.bounds).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 80, width: 100, height: 80 });
    expect(parsed?.closed).toBe(true);
    expect(parsed?.commands.map((command) => command.command)).toEqual(['m', 'l', 'c']);
  });

  it('converts to an SVG path', () => {
    const parsed = parseAssDrawing(drawing)!;
    expect(drawingToSvgPath(parsed)).toBe('M 0 0 L 100 0 L 100 80 Z');
  });

  it('scales only the drawing payload', () => {
    expect(scaleAssDrawing(drawing, 2)).toBe('{\\p1}m 0 0 l 200 0 200 160 c{\\p0}');
  });

  it('moves a single point and preserves surrounding text', () => {
    const parsed = parseAssDrawing(drawing)!;
    expect(drawingPoints(parsed)).toHaveLength(3);
    const moved = moveDrawingPoint(drawing, 1, 220, 30);
    expect(moved).toBe('{\\p1}m 0 0 l 220 30 100 80 c{\\p0}');
  });

  it('keeps text that follows the p0 close tag', () => {
    expect(moveDrawingPoint('{\\p1}m 0 0 l 10 10{\\p0}sign', 1, 20, 20)).toBe(
      '{\\p1}m 0 0 l 20 20{\\p0}sign',
    );
  });

  it('returns null for dialogue', () => {
    expect(parseAssDrawing('{\\pos(1,2)}Hello')).toBeNull();
  });
});