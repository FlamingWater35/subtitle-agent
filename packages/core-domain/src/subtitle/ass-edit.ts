/**
 * Structured helpers for the three ASS features that are unsafe to edit with
 * string concatenation: positions, karaoke timing, and vector drawings.
 *
 * Every helper preserves the rest of `rawText` byte-for-byte. They only replace
 * the specific tag or drawing payload they own.
 */

export interface AssPosition {
  x: number;
  y: number;
}

const POSITION = /\\pos\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/;
const MOVE =
  /\\move\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:\s*,\s*[\d.]+)?\s*\)/;

function round(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** Reads `\pos` first, then the start point of `\move`. */
export function readAssPosition(rawText: string): AssPosition | null {
  const position = POSITION.exec(rawText);
  if (position) return { x: Number(position[1]), y: Number(position[2]) };
  const move = MOVE.exec(rawText);
  if (move) return { x: Number(move[1]), y: Number(move[2]) };
  return null;
}

/**
 * Writes a position while preserving the rest of the line. Existing `\pos`
 * (or the start of `\move`) is replaced in place; otherwise a new override
 * block is prefixed.
 */
export function writeAssPosition(rawText: string, position: AssPosition): string {
  const x = round(position.x);
  const y = round(position.y);
  if (POSITION.test(rawText)) {
    return rawText.replace(POSITION, `\\pos(${x},${y})`);
  }
  if (MOVE.test(rawText)) {
    return rawText.replace(MOVE, (match, _x1, _y1, x2, y2) => {
      const time = /,\s*([\d.]+)\s*\)$/.exec(match);
      return `\\move(${x},${y},${x2},${y2}${time ? `,${time[1]}` : ''})`;
    });
  }
  return `{\\pos(${x},${y})}${rawText}`;
}

/** Removes the first `\pos`/`\move`; useful for converting a sign back to flowing text. */
export function removeAssPosition(rawText: string): string {
  if (POSITION.test(rawText)) return rawText.replace(POSITION, '');
  if (MOVE.test(rawText)) return rawText.replace(MOVE, '');
  return rawText;
}

export interface KaraokeSyllable {
  /** Duration in centiseconds, exactly as stored by ASS. */
  durationCs: number;
  text: string;
  /** `\k`, `\kf`, `\ko`, or `\K`. */
  kind: 'k' | 'kf' | 'ko' | 'K';
  startMs: number;
  endMs: number;
}

const KARAOKE_TAG = /\{\\(k|K|kf|ko)(\d+)\}([^{]*)/g;

export function parseKaraoke(rawText: string): KaraokeSyllable[] {
  const syllables: KaraokeSyllable[] = [];
  let cursor = 0;
  KARAOKE_TAG.lastIndex = 0;
  for (const match of rawText.matchAll(KARAOKE_TAG)) {
    const durationCs = Number(match[2]);
    const startMs = cursor;
    cursor += durationCs * 10;
    syllables.push({
      durationCs,
      text: match[3] ?? '',
      kind: match[1] as KaraokeSyllable['kind'],
      startMs,
      endMs: cursor,
    });
  }
  return syllables;
}

export function karaokeTotalMs(rawText: string): number {
  return parseKaraoke(rawText).reduce((total, syllable) => total + syllable.durationCs * 10, 0);
}

/**
 * Replaces karaoke durations in order. Extra values are ignored and missing
 * values keep the existing duration, so a partial edit never shifts text.
 */
export function writeKaraokeDurations(rawText: string, durations: number[]): string {
  let index = 0;
  return rawText.replace(KARAOKE_TAG, (match, kind: string, old: string, text: string) => {
    const next = durations[index++];
    const duration = next === undefined ? Number(old) : Math.max(0, Math.round(next));
    return `{\\${kind}${duration}}${text}`;
  });
}

/**
 * Builds a simple syllable track from visible text. Existing override tags are
 * retained as a prefix; inline karaoke tags are replaced. Each non-space glyph
 * becomes one syllable, with spaces attached to the preceding syllable.
 */
export function makeKaraoke(rawText: string, totalMs: number): string {
  const prefix = rawText.startsWith('{') ? (rawText.match(/^\{[^}]*\}/)?.[0] ?? '') : '';
  const body = rawText
    .slice(prefix.length)
    .replace(/\{\\(?:k|K|kf|ko)\d+\}/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N|\\n/g, ' ')
    .trim();
  if (!body) return rawText;
  const syllables: string[] = [];
  for (const character of Array.from(body)) {
    if (character === ' ' && syllables.length > 0) syllables[syllables.length - 1] += ' ';
    else syllables.push(character);
  }
  const totalCs = Math.max(0, Math.round(totalMs / 10));
  const base = Math.floor(totalCs / syllables.length);
  const values = syllables.map(() => base);
  values[values.length - 1] += totalCs - base * syllables.length;
  return (
    prefix +
    syllables
      .map((text, index) => `{\\k${Math.max(0, values[index]!)}}${text}`)
      .join('')
  );
}

/** Splits visible text into equal karaoke syllables using the current total duration. */
export function equalizeKaraoke(rawText: string, totalMs?: number): string {
  const syllables = parseKaraoke(rawText);
  if (syllables.length === 0) return rawText;
  const total = Math.max(0, totalMs ?? karaokeTotalMs(rawText));
  const base = Math.floor(total / syllables.length / 10);
  const durations = syllables.map(() => base);
  durations[durations.length - 1] += Math.round((total - base * syllables.length * 10) / 10);
  return writeKaraokeDurations(rawText, durations);
}

export type DrawingCommandLetter = 'm' | 'n' | 'l' | 'b' | 's' | 'p' | 'c';

export interface DrawingCommand {
  command: DrawingCommandLetter;
  args: number[];
}

export interface DrawingBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface AssDrawing {
  commands: DrawingCommand[];
  bounds: DrawingBounds;
  points: number;
  closed: boolean;
}

function drawingSource(rawText: string): string | null {
  const opening = /\\p([1-9]\d*)/.exec(rawText);
  if (!opening || opening.index === undefined) return null;
  const braceEnd = rawText.indexOf('}', opening.index);
  if (braceEnd < 0) return null;
  const rest = rawText.slice(braceEnd + 1);
  const closing = rest.search(/\{\\p0[^}]*\}/);
  return (closing >= 0 ? rest.slice(0, closing) : rest).replace(/\{[^}]*\}/g, ' ');
}

/**
 * Parses ASS vector drawing commands. Control points count toward bounds, which
 * is intentional: the overlay should include the whole curve, not just its end.
 */
export function parseAssDrawing(rawText: string): AssDrawing | null {
  const source = drawingSource(rawText);
  if (!source) return null;
  const tokens = source.match(/[a-zA-Z]|-?\d*\.?\d+/g) ?? [];
  const commands: DrawingCommand[] = [];
  let index = 0;
  let current: DrawingCommand | null = null;
  const push = () => {
    if (current && current.command !== 'c') commands.push(current);
    current = null;
  };
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (/^[a-zA-Z]$/.test(token)) {
      const letter = token.toLowerCase() as DrawingCommandLetter;
      if (!['m', 'n', 'l', 'b', 's', 'p', 'c'].includes(letter)) {
        index += 1;
        continue;
      }
      push();
      if (letter === 'c') {
        commands.push({ command: 'c', args: [] });
        index += 1;
        continue;
      }
      current = { command: letter, args: [] };
      index += 1;
      continue;
    }
    if (current) {
      const value = Number(token);
      if (Number.isFinite(value)) current.args.push(value);
      index += 1;
      continue;
    }
    index += 1;
  }
  push();

  const points: Array<[number, number]> = [];
  for (const command of commands) {
    if (command.command === 'c') continue;
    for (let cursor = 0; cursor + 1 < command.args.length; cursor += 2) {
      points.push([command.args[cursor]!, command.args[cursor + 1]!]);
    }
  }
  if (points.length === 0) return null;
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return {
    commands,
    bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
    points: points.length,
    closed: commands.some((command) => command.command === 'c'),
  };
}

/**
 * Produces an SVG path in PlayRes coordinates. Text is scaled by the caller via
 * a viewBox, keeping the domain independent of any renderer.
 */
export function drawingToSvgPath(drawing: AssDrawing): string {
  const chunks: string[] = [];
  for (const command of drawing.commands) {
    if (command.command === 'c') {
      chunks.push('Z');
      continue;
    }
    if (command.command === 'm' || command.command === 'n') {
      chunks.push(`M ${command.args[0] ?? 0} ${command.args[1] ?? 0}`);
      continue;
    }
    if (command.command === 'l' || command.command === 'p') {
      for (let index = 0; index + 1 < command.args.length; index += 2) {
        chunks.push(`L ${command.args[index]} ${command.args[index + 1]}`);
      }
      continue;
    }
    // ASS b/s commands use six values per cubic segment.
    for (let index = 0; index + 5 < command.args.length; index += 6) {
      chunks.push(
        `C ${command.args[index]} ${command.args[index + 1]} ${command.args[index + 2]} ` +
          `${command.args[index + 3]} ${command.args[index + 4]} ${command.args[index + 5]}`,
      );
    }
  }
  return chunks.join(' ');
}

export interface DrawingPoint {
  index: number;
  x: number;
  y: number;
}

/** Flattens every coordinate pair, including control points, for canvas handles. */
export function drawingPoints(drawing: AssDrawing): DrawingPoint[] {
  const points: DrawingPoint[] = [];
  let index = 0;
  for (const command of drawing.commands) {
    if (command.command === 'c') continue;
    for (let cursor = 0; cursor + 1 < command.args.length; cursor += 2) {
      points.push({ index: index++, x: command.args[cursor]!, y: command.args[cursor + 1]! });
    }
  }
  return points;
}

/**
 * Moves one drawing point and re-serializes the payload. Command order and all
 * non-drawing text are preserved; the path may lose cosmetic whitespace.
 */
export function moveDrawingPoint(
  rawText: string,
  pointIndex: number,
  x: number,
  y: number,
): string {
  const parsed = parseAssDrawing(rawText);
  if (!parsed) return rawText;
  let index = 0;
  const commands = parsed.commands.map((command) => {
    if (command.command === 'c') return command;
    const args = [...command.args];
    for (let cursor = 0; cursor + 1 < args.length; cursor += 2) {
      if (index === pointIndex) {
        args[cursor] = Math.round(x * 100) / 100;
        args[cursor + 1] = Math.round(y * 100) / 100;
      }
      index += 1;
    }
    return { ...command, args };
  });
  const payload = commands
    .map((command) =>
      command.command === 'c'
        ? 'c'
        : `${command.command} ${command.args.map((value) => Math.round(value * 100) / 100).join(' ')}`,
    )
    .join(' ');
  const opening = /\\p([1-9]\d*)/.exec(rawText);
  const braceEnd = opening ? rawText.indexOf('}', opening.index) : -1;
  if (!opening || braceEnd < 0) return rawText;
  const after = rawText.slice(braceEnd + 1);
  const closing = /\{\\p0[^}]*\}/.exec(after);
  const suffix = closing ? after.slice(closing.index + closing[0].length) : after;
  return (
    rawText.slice(0, braceEnd + 1) +
    payload +
    (closing ? `${closing[0]}${suffix}` : `}${after}`)
  );
}

/** Scales drawing coordinates only; quotes, tags, and line text are untouched. */
export function scaleAssDrawing(rawText: string, factor: number): string {
  const parsed = parseAssDrawing(rawText);
  if (!parsed) return rawText;
  const source = drawingSource(rawText);
  if (!source) return rawText;
  let scaled = source.replace(/-?\d*\.?\d+/g, (value) => {
    const next = Number(value) * factor;
    return Number.isFinite(next) ? String(Math.round(next * 100) / 100) : value;
  });
  // drawingSource dropped the braces; insert the transformed payload after the \p tag.
  const opening = /\\p([1-9]\d*)/.exec(rawText);
  const braceEnd = opening ? rawText.indexOf('}', opening.index) : -1;
  if (!opening || braceEnd < 0) return rawText;
  const after = rawText.slice(braceEnd + 1);
  const closing = /\{\\p0[^}]*\}/.exec(after);
  if (!closing) return rawText.slice(0, braceEnd + 1) + scaled;
  return (
    rawText.slice(0, braceEnd + 1) +
    scaled +
    closing[0] +
    after.slice(closing.index + closing[0].length)
  );
}