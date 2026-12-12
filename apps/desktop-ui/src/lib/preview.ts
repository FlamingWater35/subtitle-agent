import {
  assColorToCss,
  createDefaultStyle,
  type AssStyle,
  type SubtitleDocument,
  type SubtitleEvent,
} from '@subtitle-agent/core-domain';

export interface PreviewSpan {
  text: string;
  italic: boolean;
  bold: boolean;
  underline: boolean;
  color: string;
  fontSize: number | null;
  scaleX: number;
  rotation: number;
}

export interface PreviewCue {
  event: SubtitleEvent;
  style: AssStyle;
  kind: 'dialogue' | 'sign' | 'karaoke';
  spans: PreviewSpan[];
  position: { x: number; y: number } | null;
  alignment: number;
  rotation: number;
  color: string;
  outlineColor: string;
  outlineWidth: number;
  backgroundColor: string | null;
}

interface TagState {
  italic: boolean;
  bold: boolean;
  underline: boolean;
  color: string;
  fontSize: number | null;
  scaleX: number;
  rotation: number;
  position: { x: number; y: number } | null;
  alignment: number | null;
}

function baseState(style: AssStyle): TagState {
  return {
    italic: style.italic,
    bold: style.bold,
    underline: style.underline,
    color: assColorToCss(style.primaryColor),
    fontSize: null,
    scaleX: 1,
    rotation: style.angle,
    position: null,
    alignment: null,
  };
}

function cloneState(state: TagState): TagState {
  return {
    ...state,
    position: state.position ? { ...state.position } : null,
  };
}

function parseNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Parse ASS numeric color (`&HBBGGRR&`) or a decimal number into a CSS color. */
function parseColorTag(tag: string): string | null {
  const match = /^c&H([0-9a-f]{1,6})&?$/i.exec(tag) ?? /^1c&H([0-9a-f]{1,6})&?$/i.exec(tag);
  if (!match) return null;
  return assColorToCss(`&H00${match[1]!.toUpperCase()}`);
}

function applyTag(state: TagState, rawTag: string): void {
  const tag = rawTag.trim();
  if (!tag) return;

  if (tag === 'i1' || tag === 'i') state.italic = true;
  else if (tag === 'i0') state.italic = false;
  else if (/^b[1-9]/.test(tag)) state.bold = true;
  else if (tag === 'b0') state.bold = false;
  else if (tag === 'u1') state.underline = true;
  else if (tag === 'u0') state.underline = false;
  else if (tag.startsWith('fs')) state.fontSize = parseNumber(tag.slice(2), 48);
  else if (tag.startsWith('fscx')) state.scaleX = Math.max(0.1, parseNumber(tag.slice(4), 100) / 100);
  else if (tag.startsWith('frz') || tag.startsWith('fr')) state.rotation = parseNumber(tag.slice(tag.startsWith('frz') ? 3 : 2), 0);
  else if (tag.startsWith('pos(')) {
    const [x, y] = tag.slice(4, -1).split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) state.position = { x: x!, y: y! };
  } else if (tag.startsWith('move(')) {
    const parts = tag.slice(5, -1).split(',').map(Number);
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      state.position = { x: parts[0]!, y: parts[1]! };
    }
  } else if (tag.startsWith('an')) {
    const alignment = Number(tag.slice(2));
    if (alignment >= 1 && alignment <= 9) state.alignment = alignment;
  } else {
    const color = parseColorTag(tag);
    if (color) state.color = color;
  }
}

/** Convert simple SRT inline HTML to override tags so one renderer handles both. */
function normalizeInlineMarkup(text: string): string {
  return text
    .replace(/<i>/gi, '{\\i1}')
    .replace(/<\/i>/gi, '{\\i0}')
    .replace(/<b>/gi, '{\\b1}')
    .replace(/<\/b>/gi, '{\\b0}')
    .replace(/<u>/gi, '{\\u1}')
    .replace(/<\/u>/gi, '{\\u0}')
    .replace(/<br\s*\/?>/gi, '\\N')
    .replace(/<[^>]+>/g, '');
}

/**
 * Lossy but honest preview parser. It supports the override tags that affect static
 * composition (`\pos`, `\an`, `\fs`, `\c`, `\i`, `\b`, `\frz`, `\fscx`) and deliberately
 * ignores animation, clipping and drawing commands. JASSUB remains the final authority.
 */
export function parseCueSpans(rawText: string, style: AssStyle): { spans: PreviewSpan[]; state: TagState } {
  const text = normalizeInlineMarkup(rawText);
  const state = baseState(style);
  const spans: PreviewSpan[] = [];
  let buffer = '';

  const flush = () => {
    if (buffer.length === 0) return;
    spans.push({
      text: buffer,
      italic: state.italic,
      bold: state.bold,
      underline: state.underline,
      color: state.color,
      fontSize: state.fontSize,
      scaleX: state.scaleX,
      rotation: state.rotation,
    });
    buffer = '';
  };

  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (char === '\\' && (text[index + 1] === 'N' || text[index + 1] === 'n')) {
      buffer += '\n';
      index += 2;
      continue;
    }
    if (char === '\\' && text[index + 1] === 'h') {
      buffer += '\u00a0';
      index += 2;
      continue;
    }
    if (char === '{') {
      const end = text.indexOf('}', index + 1);
      if (end < 0) break;
      flush();
      const block = text.slice(index + 1, end);
      const tags = block.split('\\').slice(1);
      for (const tag of tags) {
        // Toggle blocks such as \t(...) are animation; leave the base style intact.
        if (tag.startsWith('t(')) continue;
        applyTag(state, tag);
      }
      index = end + 1;
      continue;
    }
    if (char === '\r') {
      index += 1;
      continue;
    }
    buffer += char;
    index += 1;
  }
  flush();
  if (spans.length === 0) spans.push({ ...state, text: '' });
  return { spans, state };
}

export function previewCue(
  event: SubtitleEvent,
  document: SubtitleDocument,
  fallbackStyle: AssStyle = createDefaultStyle(),
): PreviewCue {
  const style = document.styles[event.style] ?? document.styles.Default ?? fallbackStyle;
  const parsed = parseCueSpans(event.rawText, style);
  const kind: PreviewCue['kind'] =
    event.category === 'sign' ? 'sign' : event.category === 'karaoke' ? 'karaoke' : 'dialogue';
  const alignment = parsed.state.alignment ?? style.alignment;
  const rotation = parsed.state.rotation ?? style.angle;
  return {
    event,
    style,
    kind,
    spans: parsed.spans,
    position: parsed.state.position,
    alignment,
    rotation,
    color: parsed.state.color,
    outlineColor: assColorToCss(style.outlineColor),
    outlineWidth: Math.max(0, style.outline),
    backgroundColor: style.borderStyle === 3 ? assColorToCss(style.backColor) : null,
  };
}

/** All cues active at a timestamp, lowest layer first so signs can sit above dialogue. */
export function activeCues(document: SubtitleDocument, timeMs: number): PreviewCue[] {
  return document.events
    .filter(
      (event) =>
        !event.isComment &&
        event.startMs <= timeMs &&
        event.endMs > timeMs &&
        event.category !== 'note',
    )
    .sort((a, b) => a.layer - b.layer || a.index - b.index)
    .slice(-3)
    .map((event) => previewCue(event, document));
}

export function alignmentTransform(alignment: number): { translateX: string; translateY: string } {
  const horizontal = alignment % 3 === 1 ? '0%' : alignment % 3 === 2 ? '-50%' : '-100%';
  const row = Math.ceil(alignment / 3);
  const vertical = row === 1 ? '-100%' : row === 2 ? '-50%' : '0%';
  return { translateX: horizontal, translateY: vertical };
}

export function stripPreviewText(rawText: string): string {
  return normalizeInlineMarkup(rawText)
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\[Nn]/g, ' ')
    .replace(/\\h/g, ' ')
    .trim();
}