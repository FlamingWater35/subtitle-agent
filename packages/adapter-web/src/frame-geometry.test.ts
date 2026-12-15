import { describe, expect, it } from 'vitest';
import { sourceCropRect } from './frame-geometry.js';

describe('sourceCropRect', () => {
  it('returns the full frame when no crop is requested', () => {
    expect(sourceCropRect(undefined, 1920, 1080)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });

  it('maps a normalized [x, y, width, height] rectangle to source pixels', () => {
    expect(sourceCropRect([0.25, 0.5, 0.5, 0.25], 1920, 1080)).toEqual({
      x: 480,
      y: 540,
      width: 960,
      height: 270,
    });
    expect(sourceCropRect([0.5, 0, 0.5, 0.5], 1280, 720)).toEqual({
      x: 640,
      y: 0,
      width: 640,
      height: 360,
    });
  });

  it('clamps offsets so the crop stays inside the frame', () => {
    expect(sourceCropRect([0.9, 0.9, 0.5, 0.5], 1920, 1080)).toEqual({
      x: 960,
      y: 540,
      width: 960,
      height: 540,
    });
    expect(sourceCropRect([-0.2, -0.4, 1, 2], 640, 360)).toEqual({
      x: 0,
      y: 0,
      width: 640,
      height: 360,
    });
  });

  it('keeps at least one pixel for very small crops', () => {
    const rect = sourceCropRect([0.999, 0.999, 0.0001, 0.0001], 100, 50);
    expect(rect.width).toBeGreaterThanOrEqual(1);
    expect(rect.height).toBeGreaterThanOrEqual(1);
    expect(rect.x + rect.width).toBeLessThanOrEqual(100);
    expect(rect.y + rect.height).toBeLessThanOrEqual(50);
  });

  it('rejects invalid rectangles and missing dimensions', () => {
    expect(() => sourceCropRect([0, 0, 0, 0.5], 1920, 1080)).toThrow(/greater than zero/);
    expect(() => sourceCropRect([0, 0, 0.5, -1], 1920, 1080)).toThrow(/greater than zero/);
    expect(() => sourceCropRect([Number.NaN, 0, 0.5, 0.5], 1920, 1080)).toThrow(/finite/);
    expect(() => sourceCropRect(undefined, 0, 1080)).toThrow(/dimensions/);
  });
});
