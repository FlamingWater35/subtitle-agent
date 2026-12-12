import { describe, expect, it } from 'vitest';
import { parseAssDrawing } from './ass-edit.js';
import { shapeToDrawing } from './shapes.js';

describe('ASS shape drawing', () => {
  it('builds a closed rectangle', () => {
    expect(shapeToDrawing({ kind: 'rectangle', bounds: [10, 20, 100, 50] })).toBe(
      'm 10 20 l 110 20 110 70 10 70 c',
    );
  });

  it('builds a four-segment ellipse path', () => {
    const drawing = shapeToDrawing({ kind: 'ellipse', bounds: [100, 100, 200, 100] });
    const parsed = parseAssDrawing(`{\\p1}${drawing}{\\p0}`);
    expect(parsed?.commands.filter((command) => command.command === 'b')).toHaveLength(4);
    expect(parsed?.closed).toBe(true);
  });

  it('supports lines, polygons, and arrows', () => {
    expect(shapeToDrawing({ kind: 'line', points: [[0, 0], [50, 20]] })).toBe('m 0 0 l 50 20');
    expect(
      shapeToDrawing({ kind: 'polygon', points: [[0, 0], [10, 0], [5, 10]] }),
    ).toBe('m 0 0 l 10 0 5 10 c');
    expect(shapeToDrawing({ kind: 'arrow', bounds: [0, 0, 100, 40] })).toContain('m 0 9.6');
  });

  it('rejects invalid bounds and points', () => {
    expect(() => shapeToDrawing({ kind: 'rectangle', bounds: [0, 0, 0, 10] })).toThrow(/positive/);
    expect(() => shapeToDrawing({ kind: 'line', points: [[0, 0]] })).toThrow(/two points/);
  });
});
