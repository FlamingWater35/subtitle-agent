import {
  ALIGNMENTS,
  type AssStyle,
  createDefaultStyle,
  createEvent,
  type ParseIssue,
  type ParseResult,
  type ScriptInfo,
  type SubtitleDocument,
  type SubtitleEvent,
  formatAssTime,
  parseTimeToMs,
} from './ast.js';
import { normalizeText } from './srt-parser.js';

interface Section {
  name: string;
  lines: string[];
}

const STANDARD_STYLE_FORMAT = [
  'Name',
  'Fontname',
  'Fontsize',
  'PrimaryColour',
  'SecondaryColour',
  'OutlineColour',
  'BackColour',
  'Bold',
  'Italic',
  'Underline',
  'StrikeOut',
  'ScaleX',
  'ScaleY',
  'Spacing',
  'Angle',
  'BorderStyle',
  'Outline',
  'Shadow',
  'Alignment',
  'MarginL',
  'MarginR',
  'MarginV',
  'Encoding',
] as const;

const STANDARD_EVENT_FORMAT = [
  'Layer',
  'Start',
  'End',
  'Style',
  'Name',
  'MarginL',
  'MarginR',
  'MarginV',
  'Effect',
  'Text',
] as const;

function splitSections(text: string): { preamble: string; sections: Section[] } {
  const lines = text.split('\n');
  const sections: Section[] = [];
  let current: Section | null = null;
  const preamble: string[] = [];
  for (const line of lines) {
    const match = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (match) {
      current = { name: match[1]!.trim(), lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  return { preamble: preamble.join('\n').trimEnd(), sections };
}

function splitLimited(line: string, count: number): string[] {
  const parts: string[] = [];
  let rest = line;
  for (let i = 0; i < count - 1; i += 1) {
    const index = rest.indexOf(',');
    if (index < 0) {
      parts.push(rest);
      rest = '';
      break;
    }
    parts.push(rest.slice(0, index));
    rest = rest.slice(index + 1);
  }
  if (parts.length < count) parts.push(rest);
  return parts.map((part) => part.trim());
}

function parseBool(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '-1' || normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function parseNumber(value: string | undefined, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function parseAlignment(value: string | undefined): AssStyle['alignment'] {
  const number = Math.round(parseNumber(value, 2));
  return (ALIGNMENTS.includes(number as AssStyle['alignment'])
    ? number
    : 2) as AssStyle['alignment'];
}

function parseScriptInfo(lines: string[]): { info: ScriptInfo; extra: Record<string, string> } {
  const extra: Record<string, string> = {};
  const info: ScriptInfo = {
    title: 'Untitled subtitles',
    playResX: 1920,
    playResY: 1080,
    scaledBorderAndShadow: true,
    wrapStyle: 0,
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('!')) continue;
    const colon = trimmed.indexOf(':');
    if (colon < 0) continue;
    const key = trimmed.slice(0, colon).trim();
    const value = trimmed.slice(colon + 1).trim();
    switch (key.toLowerCase()) {
      case 'title':
        info.title = value || 'Untitled subtitles';
        break;
      case 'playresx':
        info.playResX = Math.max(1, parseNumber(value, 1920));
        break;
      case 'playresy':
        info.playResY = Math.max(1, parseNumber(value, 1080));
        break;
      case 'scaledborderandshadow':
        info.scaledBorderAndShadow = value.toLowerCase() !== 'no';
        break;
      case 'wrapstyle': {
        const style = Math.round(parseNumber(value, 0));
        info.wrapStyle = (style === 1 || style === 2 || style === 3 ? style : 0) as ScriptInfo['wrapStyle'];
        break;
      }
      case 'scripttype':
        break;
      default:
        extra[key] = value;
    }
  }
  info.extra = extra;
  return { info, extra };
}

function parseStyles(
  lines: string[],
  issues: ParseIssue[],
  base: Record<string, AssStyle> = {},
): Record<string, AssStyle> {
  const styles: Record<string, AssStyle> = { ...base };
  let format: string[] = [...STANDARD_STYLE_FORMAT];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('!')) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const kind = line.slice(0, colon).trim().toLowerCase();
    const body = line.slice(colon + 1).trim();
    if (kind === 'format') {
      format = body.split(',').map((part) => part.trim());
      continue;
    }
    if (kind !== 'style') continue;

    const values = splitLimited(body, format.length);
    const raw: Record<string, string> = {};
    format.forEach((field, index) => {
      raw[field] = values[index] ?? '';
    });
    const name = raw.Name || `Style${Object.keys(styles).length + 1}`;
    const style = createDefaultStyle(name);
    style.fontName = raw.Fontname || style.fontName;
    style.fontSize = Math.max(1, parseNumber(raw.Fontsize, style.fontSize));
    style.primaryColor = raw.PrimaryColour || style.primaryColor;
    style.secondaryColor = raw.SecondaryColour || style.secondaryColor;
    style.outlineColor = raw.OutlineColour || raw.TertiaryColour || style.outlineColor;
    style.backColor = raw.BackColour || style.backColor;
    style.bold = parseBool(raw.Bold);
    style.italic = parseBool(raw.Italic);
    style.underline = parseBool(raw.Underline);
    style.strikeOut = parseBool(raw.StrikeOut);
    style.scaleX = parseNumber(raw.ScaleX, 100);
    style.scaleY = parseNumber(raw.ScaleY, 100);
    style.spacing = parseNumber(raw.Spacing, 0);
    style.angle = parseNumber(raw.Angle, 0);
    style.borderStyle = parseNumber(raw.BorderStyle, 1) === 3 ? 3 : 1;
    style.outline = parseNumber(raw.Outline, 2);
    style.shadow = parseNumber(raw.Shadow, 1);
    style.alignment = parseAlignment(raw.Alignment);
    style.marginL = parseNumber(raw.MarginL, 20);
    style.marginR = parseNumber(raw.MarginR, 20);
    style.marginV = parseNumber(raw.MarginV, 30);
    style.encoding = parseNumber(raw.Encoding, 1);

    const known = new Set<string>(STANDARD_STYLE_FORMAT);
    const extras: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!known.has(key) && value !== '') extras[key] = value;
    }
    if (Object.keys(extras).length > 0) style.extraFields = extras;
    if (styles[name]) {
      issues.push({
        severity: 'warning',
        code: 'ass.duplicate-style',
        message: `Style "${name}" appears more than once; the last definition wins.`,
      });
    }
    styles[name] = style;
  }

  if (Object.keys(styles).length === 0) {
    const fallback = createDefaultStyle();
    styles[fallback.name] = fallback;
    issues.push({
      severity: 'warning',
      code: 'ass.no-styles',
      message: 'No [V4+ Styles] entries found; a Default style was created.',
    });
  }
  return styles;
}

function parseEvents(
  lines: string[],
  styles: Record<string, AssStyle>,
  issues: ParseIssue[],
): SubtitleEvent[] {
  const events: SubtitleEvent[] = [];
  let format: string[] = [...STANDARD_EVENT_FORMAT];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('!')) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const kind = line.slice(0, colon).trim().toLowerCase();
    const body = line.slice(colon + 1).trim();
    if (kind === 'format') {
      format = body.split(',').map((part) => part.trim());
      continue;
    }
    if (kind !== 'dialogue' && kind !== 'comment') continue;

    const values = splitLimited(body, format.length);
    const raw: Record<string, string> = {};
    format.forEach((field, index) => {
      raw[field] = values[index] ?? '';
    });
    const startMs = parseTimeToMs(raw.Start ?? '');
    const endMs = parseTimeToMs(raw.End ?? '');
    if (startMs === null || endMs === null) {
      issues.push({
        severity: 'warning',
        code: 'ass.bad-event-time',
        message: `Skipped an event with an invalid timestamp (${raw.Start ?? '?'} → ${raw.End ?? '?'}).`,
      });
      continue;
    }
    if (!styles[raw.Style ?? ''] && raw.Style) {
      issues.push({
        severity: 'warning',
        code: 'ass.unknown-style',
        message: `Event references missing style "${raw.Style}"; Default will be used.`,
      });
    }
    const rawText = raw.Text ?? '';
    const known = new Set<string>(STANDARD_EVENT_FORMAT);
    const extras: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!known.has(key) && value !== '') extras[key] = value;
    }
    const category: SubtitleEvent['category'] =
      kind === 'comment' ? 'note' : /\\k[fo]?\d/.test(rawText) ? 'karaoke' : 'dialogue';
    const event = createEvent({
      layer: Math.round(parseNumber(raw.Layer ?? raw.Marked, 0)),
      startMs: Math.min(startMs, endMs),
      endMs: Math.max(startMs, endMs),
      style: raw.Style && styles[raw.Style] ? raw.Style : 'Default',
      actor: raw.Name ?? raw.Actor ?? '',
      marginL: Math.round(parseNumber(raw.MarginL, 0)),
      marginR: Math.round(parseNumber(raw.MarginR, 0)),
      marginV: Math.round(parseNumber(raw.MarginV, 0)),
      effect: raw.Effect ?? '',
      rawText,
      category,
      isComment: kind === 'comment',
      lastModifiedBy: 'import',
      ...(Object.keys(extras).length > 0 ? { extraFields: extras } : {}),
    });
    events.push(event);
  }
  return events;
}

/**
 * Parses Advanced SubStation Alpha. The parser keeps raw override tags and unknown
 * sections so exporting a fansub script does not silently delete typesetting metadata.
 */
export function parseAss(input: string): ParseResult<SubtitleDocument> {
  const text = normalizeText(input);
  const issues: ParseIssue[] = [];
  const { preamble, sections } = splitSections(text);
  const preservedSections: Record<string, string> = {};
  let scriptInfo: ScriptInfo = {
    title: 'Untitled subtitles',
    playResX: 1920,
    playResY: 1080,
    scaledBorderAndShadow: true,
    wrapStyle: 0,
  };
  let styles: Record<string, AssStyle> = {};
  let events: SubtitleEvent[] = [];
  let sawScriptInfo = false;
  let sawEvents = false;

  if (preamble.trim()) {
    preservedSections['__preamble__'] = preamble;
  }

  for (const section of sections) {
    const name = section.name.toLowerCase();
    if (name === 'script info') {
      sawScriptInfo = true;
      scriptInfo = parseScriptInfo(section.lines).info;
    } else if (name === 'v4+ styles' || name === 'v4 styles' || name === 'v4++ styles') {
      styles = parseStyles(section.lines, issues, styles);
      if (name === 'v4 styles') {
        issues.push({
          severity: 'warning',
          code: 'ass.legacy-styles',
          message: 'Legacy [V4 Styles] detected; some fields were mapped to V4+ equivalents.',
        });
      }
    } else if (name === 'events') {
      sawEvents = true;
      events = parseEvents(section.lines, styles, issues);
    } else {
      preservedSections[section.name] = section.lines.join('\n').replace(/\s+$/, '');
    }
  }

  if (!sawScriptInfo) {
    issues.push({
      severity: 'warning',
      code: 'ass.no-script-info',
      message: 'Missing [Script Info]; defaults were applied.',
    });
  }
  if (!sawEvents) {
    issues.push({
      severity: 'warning',
      code: 'ass.no-events',
      message: 'Missing [Events]; the document has no cues.',
    });
  }
  if (Object.keys(styles).length === 0) {
    const fallback = parseStyles([], issues);
    styles = fallback;
  }
  if (events.length === 0 && text.trim().length > 0) {
    issues.push({
      severity: 'warning',
      code: 'ass.no-dialogues',
      message: 'No Dialogue or Comment lines were found.',
    });
  }

  events.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  events.forEach((event, index) => {
    event.index = index;
  });

  return {
    value: {
      format: 'ass',
      scriptInfo,
      styles,
      events,
      preservedSections,
    },
    issues,
  };
}

function styleFormat(styles: AssStyle[]): string[] {
  const extras = new Set<string>();
  for (const style of styles) {
    for (const key of Object.keys(style.extraFields ?? {})) extras.add(key);
  }
  return [...STANDARD_STYLE_FORMAT, ...extras];
}

function eventFormat(events: SubtitleEvent[]): string[] {
  const extras = new Set<string>();
  for (const event of events) {
    for (const key of Object.keys(event.extraFields ?? {})) extras.add(key);
  }
  return [...STANDARD_EVENT_FORMAT, ...extras];
}

function styleValues(style: AssStyle, format: string[]): string[] {
  const values: Record<string, string> = {
    Name: style.name,
    Fontname: style.fontName,
    Fontsize: String(style.fontSize),
    PrimaryColour: style.primaryColor,
    SecondaryColour: style.secondaryColor,
    OutlineColour: style.outlineColor,
    TertiaryColour: style.outlineColor,
    BackColour: style.backColor,
    Bold: style.bold ? '-1' : '0',
    Italic: style.italic ? '-1' : '0',
    Underline: style.underline ? '-1' : '0',
    StrikeOut: style.strikeOut ? '-1' : '0',
    ScaleX: String(style.scaleX),
    ScaleY: String(style.scaleY),
    Spacing: String(style.spacing),
    Angle: String(style.angle),
    BorderStyle: String(style.borderStyle),
    Outline: String(style.outline),
    Shadow: String(style.shadow),
    Alignment: String(style.alignment),
    MarginL: String(style.marginL),
    MarginR: String(style.marginR),
    MarginV: String(style.marginV),
    Encoding: String(style.encoding),
  };
  return format.map((field) => values[field] ?? style.extraFields?.[field] ?? '');
}

function eventValues(event: SubtitleEvent, format: string[]): string[] {
  const values: Record<string, string> = {
    Layer: String(event.layer),
    Marked: String(event.layer),
    Start: formatAssTime(event.startMs),
    End: formatAssTime(event.endMs),
    Style: event.style,
    Name: event.actor,
    Actor: event.actor,
    MarginL: String(event.marginL),
    MarginR: String(event.marginR),
    MarginV: String(event.marginV),
    Effect: event.effect,
    Text: event.rawText,
  };
  return format.map((field) => values[field] ?? event.extraFields?.[field] ?? '');
}

export function serializeAss(doc: SubtitleDocument): string {
  const out: string[] = [];
  out.push('[Script Info]');
  out.push('; Script generated by Subtitle Agent');
  out.push(`Title: ${doc.scriptInfo.title}`);
  out.push('ScriptType: v4.00+');
  out.push(`PlayResX: ${doc.scriptInfo.playResX}`);
  out.push(`PlayResY: ${doc.scriptInfo.playResY}`);
  out.push(`WrapStyle: ${doc.scriptInfo.wrapStyle}`);
  out.push(`ScaledBorderAndShadow: ${doc.scriptInfo.scaledBorderAndShadow ? 'yes' : 'no'}`);
  for (const [key, value] of Object.entries(doc.scriptInfo.extra ?? {})) {
    if (!key.trim()) continue;
    out.push(`${key}: ${value}`);
  }
  out.push('');

  const styles = Object.values(doc.styles);
  const sFormat = styleFormat(styles);
  out.push('[V4+ Styles]');
  out.push(`Format: ${sFormat.join(', ')}`);
  for (const style of styles) {
    out.push(`Style: ${styleValues(style, sFormat).join(',')}`);
  }
  out.push('');

  const events = doc.events;
  const eFormat = eventFormat(events);
  out.push('[Events]');
  out.push(`Format: ${eFormat.join(', ')}`);
  for (const event of events) {
    const kind = event.isComment ? 'Comment' : 'Dialogue';
    out.push(`${kind}: ${eventValues(event, eFormat).join(',')}`);
  }

  for (const [name, content] of Object.entries(doc.preservedSections)) {
    if (name === '__preamble__') continue;
    out.push('');
    out.push(`[${name}]`);
    if (content) out.push(content);
  }

  return out.join('\n').replace(/\n+$/, '') + '\n';
}