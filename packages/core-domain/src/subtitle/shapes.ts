export type AssShapeKind = 'rectangle' | 'ellipse' | 'line' | 'polygon' | 'arrow';

export interface AssShapeSpec {
  kind: AssShapeKind;
  /** x, y, width, height in PlayRes coordinates. Used by rectangle/ellipse/arrow. */
  bounds?: [number, number, number, number];
  /** Absolute points in PlayRes coordinates. Used by line/polygon. */
  points?: Array<[number, number]>;
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new Error('Shape coordinates must be finite numbers.');
  return Math.round(value * 100) / 100;
}

function pair(point: [number, number]): string {
  return `${finite(point[0])} ${finite(point[1])}`;
}

function boundsOf(spec: AssShapeSpec): [number, number, number, number] {
  if (!spec.bounds) throw new Error(`${spec.kind} requires bounds [x, y, width, height].`);
  const [x, y, width, height] = spec.bounds.map(finite) as [number, number, number, number];
  if (width <= 0 || height <= 0) throw new Error('Shape bounds need a positive width and height.');
  return [x, y, width, height];
}

function closedPath(points: Array<[number, number]>): string {
  if (points.length < 3) throw new Error('A closed shape needs at least three points.');
  return `m ${pair(points[0]!)} l ${points.slice(1).map(pair).join(' ')} c`;
}

/**
 * Builds ASS vector drawing commands. These are plain coordinates in PlayRes space;
 * the tool wraps them in \p1 and \pos so signs keep their absolute placement.
 */
export function shapeToDrawing(spec: AssShapeSpec): string {
  if (spec.kind === 'rectangle') {
    const [x, y, width, height] = boundsOf(spec);
    return closedPath([
      [x, y],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
    ]);
  }

  if (spec.kind === 'ellipse') {
    const [x, y, width, height] = boundsOf(spec);
    const cx = x + width / 2;
    const cy = y + height / 2;
    const rx = width / 2;
    const ry = height / 2;
    const k = 0.5522847498;
    const kx = rx * k;
    const ky = ry * k;
    return [
      `m ${finite(cx - rx)} ${finite(cy)}`,
      `b ${finite(cx - rx)} ${finite(cy - ky)} ${finite(cx - kx)} ${finite(cy - ry)} ${finite(cx)} ${finite(cy - ry)}`,
      `b ${finite(cx + kx)} ${finite(cy - ry)} ${finite(cx + rx)} ${finite(cy - ky)} ${finite(cx + rx)} ${finite(cy)}`,
      `b ${finite(cx + rx)} ${finite(cy + ky)} ${finite(cx + kx)} ${finite(cy + ry)} ${finite(cx)} ${finite(cy + ry)}`,
      `b ${finite(cx - kx)} ${finite(cy + ry)} ${finite(cx - rx)} ${finite(cy + ky)} ${finite(cx - rx)} ${finite(cy)}`,
      'c',
    ].join(' ');
  }

  if (spec.kind === 'arrow') {
    const [x, y, width, height] = boundsOf(spec);
    const mid = y + height / 2;
    const neck = x + width * 0.62;
    const shaft = height * 0.26;
    return closedPath([
      [x, mid - shaft],
      [neck, mid - shaft],
      [neck, y],
      [x + width, mid],
      [neck, y + height],
      [neck, mid + shaft],
      [x, mid + shaft],
    ]);
  }

  const points = spec.points?.map((point) => [finite(point[0]), finite(point[1])] as [number, number]);
  if (!points || points.length < 2) {
    throw new Error(`${spec.kind} requires at least two points.`);
  }
  if (spec.kind === 'line') {
    return `m ${pair(points[0]!)} l ${points.slice(1).map(pair).join(' ')}`;
  }
  return closedPath(points);
}