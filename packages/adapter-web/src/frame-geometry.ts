export interface SourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Converts the port's normalized `[x, y, width, height]` crop into a pixel rect
 * inside the source video. Offsets are pulled back inside the frame and the
 * rectangle always has at least one pixel, matching the desktop FFmpeg path.
 */
export function sourceCropRect(
  cropNorm: readonly [number, number, number, number] | undefined,
  sourceWidth: number,
  sourceHeight: number,
): SourceRect {
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error('Video dimensions are unavailable for frame extraction.');
  }
  if (!cropNorm) {
    return { x: 0, y: 0, width: Math.max(1, Math.round(sourceWidth)), height: Math.max(1, Math.round(sourceHeight)) };
  }
  const [rawX, rawY, rawWidth, rawHeight] = cropNorm;
  if (![rawX, rawY, rawWidth, rawHeight].every(Number.isFinite)) {
    throw new Error('Crop coordinates must be finite numbers [x, y, width, height].');
  }
  if (rawWidth <= 0 || rawHeight <= 0) {
    throw new Error('Crop width and height must be greater than zero.');
  }
  const normalizedWidth = clamp01(rawWidth);
  const normalizedHeight = clamp01(rawHeight);
  const normalizedX = Math.min(clamp01(rawX), 1 - normalizedWidth);
  const normalizedY = Math.min(clamp01(rawY), 1 - normalizedHeight);
  const width = Math.min(Math.round(sourceWidth), Math.max(1, Math.round(sourceWidth * normalizedWidth)));
  const height = Math.min(Math.round(sourceHeight), Math.max(1, Math.round(sourceHeight * normalizedHeight)));
  const x = Math.min(Math.max(0, Math.round(sourceWidth) - width), Math.max(0, Math.round(sourceWidth * normalizedX)));
  const y = Math.min(Math.max(0, Math.round(sourceHeight) - height), Math.max(0, Math.round(sourceHeight * normalizedY)));
  return { x, y, width, height };
}
