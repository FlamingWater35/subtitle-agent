import {
  createDefaultStyle,
  createEmptyDocument,
  type SubtitleDocument,
  type SubtitleEvent,
} from './ast.js';
import { parseSrt } from './srt-parser.js';
import { parseAss } from './ass-parser.js';
import { sanitizeDocument } from './sanitizer.js';

export interface SrtToAssOptions {
  title?: string;
  width?: number;
  height?: number;
  fontName?: string;
  styleName?: string;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/**
 * Converts the small HTML subset commonly found in SRT into ASS override tags.
 * Unsupported tags are removed rather than leaking into the rendered dialogue.
 */
export function srtInlineToAss(text: string): string {
  let out = decodeEntities(text).replace(/\r\n?/g, '\n');
  out = out.replace(/<br\s*\/?>/gi, '\n');
  out = out.replace(/<i>/gi, '{\\i1}').replace(/<\/i>/gi, '{\\i0}');
  out = out.replace(/<b>/gi, '{\\b1}').replace(/<\/b>/gi, '{\\b0}');
  out = out.replace(/<u>/gi, '{\\u1}').replace(/<\/u>/gi, '{\\u0}');
  out = out.replace(/<s>/gi, '{\\s1}').replace(/<\/s>/gi, '{\\s0}');
  out = out.replace(
    /<font\s+color\s*=\s*["']?#?([0-9a-f]{6})["']?\s*>/gi,
    (_match, hex: string) =>
      `{\\c&H${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}&}`,
  );
  out = out.replace(/<\/font>/gi, '{\\c&HFFFFFF&}');
  out = out.replace(/<[^>]+>/g, '');
  out = out.replace(/\n/g, '\\N');
  return out.trim();
}

/**
 * Deterministic SRT → ASS upgrade. This is intentionally one-way: SRT cannot
 * represent styles, layers, positioning, or ASS override tags.
 */
export function convertSrtToAss(
  document: SubtitleDocument,
  options: SrtToAssOptions = {},
): SubtitleDocument {
  const width = Math.max(1, Math.round(options.width ?? 1920));
  const height = Math.max(1, Math.round(options.height ?? 1080));
  const styleName = options.styleName ?? 'Default';
  const style = createDefaultStyle(styleName);
  style.fontName = options.fontName ?? 'Arial';
  style.fontSize = Math.max(18, Math.round(height * 0.06));
  style.outline = Math.max(1, Math.round(height * 0.0028));
  style.shadow = Math.max(0, Math.round(height * 0.0014));
  style.marginV = Math.max(20, Math.round(height * 0.05));
  style.marginL = style.marginR = Math.max(20, Math.round(width * 0.025));

  const upgraded = createEmptyDocument('ass', {
    title: options.title ?? document.scriptInfo.title,
    playResX: width,
    playResY: height,
  });
  upgraded.styles = { [styleName]: style };
  upgraded.events = document.events
    .filter((event) => !event.isComment)
    .map((event, index) => ({
      ...structuredCloneSafe(event),
      index,
      style: styleName,
      rawText: srtInlineToAss(event.rawText),
      lastModifiedBy: 'user' as const,
    }));

  const { document: sanitized } = sanitizeDocument(upgraded, { mode: 'ass' });
  return sanitized;
}

function structuredCloneSafe<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : (JSON.parse(JSON.stringify(value)) as T);
}

export interface SrtExportOptions {
  stripFormatting?: boolean;
}

/** Lossy export used only when the user explicitly asks for SRT from an ASS project. */
export function convertAssToSrt(
  document: SubtitleDocument,
  options: SrtExportOptions = {},
): SubtitleDocument {
  const events: SubtitleEvent[] = document.events
    .filter((event) => !event.isComment)
    .map((event) => {
      let text = event.rawText.replace(/\\N/gi, '\n').replace(/\\h/g, ' ');
      if (options.stripFormatting !== false) text = text.replace(/\{[^}]*\}/g, '');
      return {
        ...event,
        style: 'Default',
        rawText: text,
        category: event.category,
      };
    });
  return {
    format: 'srt',
    scriptInfo: {
      title: document.scriptInfo.title,
      playResX: document.scriptInfo.playResX,
      playResY: document.scriptInfo.playResY,
      scaledBorderAndShadow: true,
      wrapStyle: 0,
    },
    styles: {},
    events: events.map((event, index) => ({ ...event, index })),
    preservedSections: {},
  };
}

/** Convenience for import flows that already know the format. */
export function parseSubtitleText(
  fileName: string,
  text: string,
  format: 'srt' | 'ass' | null,
) {
  if (format === 'ass') return parseAss(text);
  return parseSrt(text);
}