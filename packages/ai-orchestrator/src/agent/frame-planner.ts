export interface FramePlanOptions {
  startMs: number;
  endMs: number;
  maxFrames: number;
  strategy: 'uniform' | 'scene_changes';
  sceneBoundariesMs?: number[];
}

/**
 * Chooses frame timestamps for a contact sheet. Scene strategy picks midpoints between
 * cuts (a cut frame is often a black or blended transition), then fills gaps uniformly.
 */
export function planFrameTimestamps(options: FramePlanOptions): number[] {
  const start = Math.max(0, Math.round(options.startMs));
  const end = Math.max(start + 1, Math.round(options.endMs));
  const maxFrames = Math.max(1, Math.min(12, Math.round(options.maxFrames)));
  const duration = end - start;

  if (options.strategy === 'uniform') {
    return Array.from({ length: maxFrames }, (_, index) =>
      Math.round(start + (duration * (index + 0.5)) / maxFrames),
    );
  }

  const boundaries = [
    start,
    ...(options.sceneBoundariesMs ?? [])
      .filter((value) => value > start && value < end)
      .sort((a, b) => a - b),
    end,
  ];
  const candidates: number[] = [];
  for (let i = 1; i < boundaries.length; i += 1) {
    const left = boundaries[i - 1]!;
    const right = boundaries[i]!;
    if (right - left < 120) continue;
    candidates.push(Math.round(left + (right - left) * 0.5));
  }

  if (candidates.length >= maxFrames) {
    return sampleEvenly(candidates, maxFrames);
  }
  const needed = maxFrames - candidates.length;
  const uniform = Array.from({ length: needed }, (_, index) =>
    Math.round(start + (duration * (index + 0.5)) / needed),
  );
  const merged = [...candidates, ...uniform]
    .sort((a, b) => a - b)
    .filter((value, index, array) => index === 0 || value - array[index - 1]! > 100);
  return sampleEvenly(merged, maxFrames);
}

function sampleEvenly(values: number[], count: number): number[] {
  if (values.length <= count) return values;
  if (count === 1) return [values[Math.floor(values.length / 2)]!];
  return Array.from({ length: count }, (_, index) => {
    const position = Math.round((index * (values.length - 1)) / (count - 1));
    return values[position]!;
  });
}

export function pickContactSheetColumns(maxFrames: number): 2 | 3 | 4 {
  if (maxFrames <= 4) return 2;
  if (maxFrames <= 9) return 3;
  return 4;
}