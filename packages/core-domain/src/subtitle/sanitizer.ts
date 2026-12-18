import {
  type AssStyle,
  type ParseIssue,
  type SubtitleDocument,
  type SubtitleEvent,
  type SubtitleMode,
  cloneDocument,
  createDefaultStyle,
  newId,
} from './ast.js';
import { repairMalformedAssOverrides } from './overrides.js';

export interface SanitizeOptions {
  mode?: SubtitleMode;
  defaultStyleName?: string;
  /** Replace raw newlines with ASS `\N` (ASS) or keep LF (SRT). */
  normalizeLineBreaks?: boolean;
}

export interface SanitizeResult {
  document: SubtitleDocument;
  issues: ParseIssue[];
  changed: boolean;
}

function ensureStyleTable(doc: SubtitleDocument, issues: ParseIssue[]): string {
  const names = Object.keys(doc.styles);
  if (names.length === 0) {
    const fallback = createDefaultStyle();
    doc.styles[fallback.name] = fallback;
    issues.push({
      severity: 'warning',
      code: 'sanitize.no-styles',
      message: 'The document had no styles; a Default style was created.',
    });
    return fallback.name;
  }
  if (!doc.styles.Default) {
    const first = doc.styles[names[0]!]!;
    doc.styles.Default = { ...first, name: 'Default' };
    issues.push({
      severity: 'warning',
      code: 'sanitize.default-style',
      message: 'A missing Default style was derived from the first available style.',
    });
  }
  return doc.styles.Default ? 'Default' : names[0]!;
}

function balanceBraces(text: string, issues: ParseIssue[], event: SubtitleEvent): string {
  let depth = 0;
  let out = '';
  for (const char of text) {
    if (char === '{') {
      depth += 1;
      out += char;
    } else if (char === '}') {
      if (depth > 0) {
        depth -= 1;
        out += char;
      } else {
        issues.push({
          severity: 'warning',
          code: 'sanitize.stray-brace',
          message: `Removed a stray "}" in line ${event.index + 1}.`,
        });
      }
    } else {
      out += char;
    }
  }
  if (depth > 0) {
    out += '}'.repeat(depth);
    issues.push({
      severity: 'warning',
      code: 'sanitize.unclosed-brace',
      message: `Closed ${depth} unclosed override tag brace(s) in line ${event.index + 1}.`,
    });
  }
  return out;
}

function sanitizeStyle(style: AssStyle, issues: ParseIssue[]): AssStyle {
  const next = { ...style };
  next.name = next.name.trim() || 'Default';
  next.fontName = next.fontName.trim() || 'Arial';
  next.fontSize = Math.max(1, Math.round(Number.isFinite(next.fontSize) ? next.fontSize : 48));
  next.scaleX = Number.isFinite(next.scaleX) ? next.scaleX : 100;
  next.scaleY = Number.isFinite(next.scaleY) ? next.scaleY : 100;
  next.outline = Math.max(0, next.outline);
  next.shadow = Math.max(0, next.shadow);
  next.marginL = Math.max(0, Math.round(next.marginL));
  next.marginR = Math.max(0, Math.round(next.marginR));
  next.marginV = Math.max(0, Math.round(next.marginV));
  if (next.alignment < 1 || next.alignment > 9) {
    next.alignment = 2;
    issues.push({
      severity: 'warning',
      code: 'sanitize.alignment',
      message: `Style "${next.name}" had an invalid alignment; reset to bottom-center.`,
    });
  }
  return next;
}

/**
 * Repairs structural problems that would make a subtitle file unrenderable, while
 * reporting every repair. It is idempotent: running it twice produces no new issues.
 */
export function sanitizeDocument(
  input: SubtitleDocument,
  options: SanitizeOptions = {},
): SanitizeResult {
  const doc = cloneDocument(input);
  const issues: ParseIssue[] = [];
  const mode = options.mode ?? doc.format;
  doc.format = mode;
  doc.scriptInfo.playResX = Math.max(1, Math.round(doc.scriptInfo.playResX || 1920));
  doc.scriptInfo.playResY = Math.max(1, Math.round(doc.scriptInfo.playResY || 1080));

  const styleNames = Object.keys(doc.styles);
  for (const name of styleNames) {
    const style = doc.styles[name]!;
    doc.styles[name] = sanitizeStyle({ ...style, name }, issues);
  }
  const fallbackStyle = ensureStyleTable(doc, issues);

  const seenIds = new Set<string>();
  doc.events.forEach((event, position) => {
    if (!event.id || seenIds.has(event.id)) {
      event.id = newId();
      issues.push({
        severity: 'warning',
        code: 'sanitize.duplicate-id',
        message: `Line ${position + 1} had a missing or duplicate id; a new id was assigned.`,
      });
    }
    seenIds.add(event.id);

    let text = (event.rawText ?? '').replace(/\r\n?/g, '\n');
    if (mode === 'ass') {
      if (options.normalizeLineBreaks !== false && /\n/.test(text)) {
        issues.push({
          severity: 'warning',
          code: 'sanitize.raw-newline',
          message: `Line ${position + 1} contained a raw newline; converted to \\N.`,
        });
      }
      if (options.normalizeLineBreaks !== false) text = text.replace(/\n/g, '\\N');
      text = balanceBraces(text, issues, event);
      const repaired = repairMalformedAssOverrides(text);
      if (repaired.repaired > 0) {
        text = repaired.text;
        issues.push({
          severity: 'warning',
          code: 'sanitize.malformed-override',
          message: `Line ${position + 1} had ${repaired.repaired} malformed ASS override block(s); override tags need a leading "\\" and line breaks are \\N. Repaired.`,
        });
      }
      const cleaned = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
      if (cleaned !== text) {
        const removed = text.length - cleaned.length;
        text = cleaned;
        issues.push({
          severity: 'warning',
          code: 'sanitize.control-char',
          message: `Removed ${removed} stray control character(s) from line ${position + 1}.`,
        });
      }
    } else if (mode === 'srt') {
      text = text.replace(/\\N/gi, '\n').replace(/\\n/gi, '\n');
      if (/\{[^}]*\\/.test(text)) {
        issues.push({
          severity: 'warning',
          code: 'sanitize.srt-ass-tags',
          message: `Line ${position + 1} contains ASS override tags that SRT players may ignore.`,
        });
      }
    }
    event.rawText = text.replace(/\n+$/, '');

    event.startMs = Math.max(0, Math.round(Number.isFinite(event.startMs) ? event.startMs : 0));
    event.endMs = Math.max(0, Math.round(Number.isFinite(event.endMs) ? event.endMs : 0));
    if (event.endMs <= event.startMs) {
      const duration = event.endMs === event.startMs ? 1000 : 0;
      event.endMs = event.startMs + duration;
      issues.push({
        severity: 'warning',
        code: 'sanitize.inverted-time',
        message: `Line ${position + 1} had a non-positive duration; end time was repaired.`,
      });
    }
    if (event.style === 'Default' && !doc.styles.Default) {
      event.style = fallbackStyle;
    }
    const style = doc.styles[event.style];
    if (!style) {
      event.style = doc.styles.Default ? 'Default' : fallbackStyle;
      issues.push({
        severity: 'warning',
        code: 'sanitize.unknown-style',
        message: `Line ${position + 1} referenced a missing style; "${event.style}" was used.`,
      });
    }
    event.layer = Math.round(Number.isFinite(event.layer) ? event.layer : 0);
    event.marginL = Math.max(0, Math.round(event.marginL || 0));
    event.marginR = Math.max(0, Math.round(event.marginR || 0));
    event.marginV = Math.max(0, Math.round(event.marginV || 0));
    event.index = position;
  });

  return { document: doc, issues, changed: issues.length > 0 };
}

export interface OverlapResult {
  document: SubtitleDocument;
  fixed: number;
  issues: ParseIssue[];
}

/**
 * Resolves overlaps in display order. Small overlaps trim the previous cue; large
 * overlaps move the later cue so speech is not cut off arbitrarily.
 */
export function resolveOverlaps(input: SubtitleDocument, smallOverlapMs = 250): OverlapResult {
  const doc = cloneDocument(input);
  const issues: ParseIssue[] = [];
  let fixed = 0;
  const ordered = [...doc.events].sort(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.index - b.index,
  );
  // Positioned signs, vector drawings and karaoke are layered on purpose; only
  // dialogue cues are candidates for sequential overlap resolution.
  const dialogue = ordered.filter((event) => !event.isComment && event.category === 'dialogue');
  for (let i = 1; i < dialogue.length; i += 1) {
    const previous = dialogue[i - 1]!;
    const current = dialogue[i]!;
    if (current.startMs >= previous.endMs) continue;
    const overlap = previous.endMs - current.startMs;
    fixed += 1;
    if (overlap <= smallOverlapMs && previous.startMs < current.startMs) {
      const newEnd = Math.max(previous.startMs + 100, current.startMs - 10);
      issues.push({
        severity: 'warning',
        code: 'overlap.trim',
        message: `Trimmed line ${previous.index + 1} by ${previous.endMs - newEnd} ms to clear an overlap.`,
      });
      previous.endMs = newEnd;
    } else {
      const shift = previous.endMs - current.startMs + 10;
      current.startMs = previous.endMs + 10;
      current.endMs = Math.max(current.startMs + 200, current.endMs + shift);
      issues.push({
        severity: 'warning',
        code: 'overlap.shift',
        message: `Shifted line ${current.index + 1} by ${shift} ms to clear an overlap.`,
      });
    }
  }
  doc.events = ordered.map((event, index) => ({ ...event, index }));
  return { document: doc, fixed, issues };
}

/** Returns warnings without modifying the document. */
export function validateDocument(doc: SubtitleDocument): ParseIssue[] {
  const issues: ParseIssue[] = [];
  for (const [index, event] of doc.events.entries()) {
    if (event.endMs <= event.startMs) {
      issues.push({
        severity: 'error',
        code: 'validate.duration',
        message: `Line ${index + 1} ends before it starts.`,
        eventIndex: index,
      });
    }
    if (doc.format === 'ass' && !doc.styles[event.style]) {
      issues.push({
        severity: 'error',
        code: 'validate.style',
        message: `Line ${index + 1} uses missing style "${event.style}".`,
        eventIndex: index,
      });
    }
    const open = (event.rawText.match(/\{/g) ?? []).length;
    const close = (event.rawText.match(/\}/g) ?? []).length;
    if (open !== close) {
      issues.push({
        severity: 'error',
        code: 'validate.braces',
        message: `Line ${index + 1} has unbalanced override tag braces.`,
        eventIndex: index,
      });
    }
  }
  for (let i = 1; i < doc.events.length; i += 1) {
    const previous = doc.events[i - 1]!;
    const current = doc.events[i]!;
    if (current.startMs < previous.endMs && !previous.isComment && !current.isComment) {
      issues.push({
        severity: 'warning',
        code: 'validate.overlap',
        message: `Lines ${i} and ${i + 1} overlap by ${previous.endMs - current.startMs} ms.`,
        eventIndex: i,
      });
    }
  }
  return issues;
}
