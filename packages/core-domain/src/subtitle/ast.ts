/**
 * Canonical subtitle document model.
 *
 * Rules:
 * - Times are integer milliseconds. Serialization happens at the edge.
 * - Event IDs are stable UUIDs and survive ordering/serialization.
 * - `rawText` is lossless: override tags in ASS, basic inline markup in SRT.
 * - The domain never mutates a document in place.
 */

export type SubtitleMode = 'srt' | 'ass';

export type EventCategory = 'dialogue' | 'sign' | 'karaoke' | 'note';

export type ModifiedBy = 'user' | 'agent' | 'import';

export const ALIGNMENTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type AssAlignment = (typeof ALIGNMENTS)[number];

export interface AssStyle {
  name: string;
  fontName: string;
  fontSize: number;
  primaryColor: string;
  secondaryColor: string;
  outlineColor: string;
  backColor: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeOut: boolean;
  scaleX: number;
  scaleY: number;
  spacing: number;
  angle: number;
  borderStyle: 1 | 3;
  outline: number;
  shadow: number;
  alignment: AssAlignment;
  marginL: number;
  marginR: number;
  marginV: number;
  encoding: number;
  extraFields?: Record<string, string>;
}

export interface SubtitleEvent {
  id: string;
  index: number;
  layer: number;
  startMs: number;
  endMs: number;
  style: string;
  actor: string;
  marginL: number;
  marginR: number;
  marginV: number;
  effect: string;
  rawText: string;
  category: EventCategory;
  isComment: boolean;
  lastModifiedBy: ModifiedBy;
  /** Unknown ASS event columns retained for semantic losslessness. */
  extraFields?: Record<string, string>;
}

export interface ScriptInfo {
  title: string;
  playResX: number;
  playResY: number;
  scaledBorderAndShadow: boolean;
  wrapStyle: 0 | 1 | 2 | 3;
  extra?: Record<string, string>;
}

export interface SubtitleDocument {
  format: SubtitleMode;
  scriptInfo: ScriptInfo;
  styles: Record<string, AssStyle>;
  events: SubtitleEvent[];
  /** Unknown ASS sections, keyed by section name, preserved verbatim. */
  preservedSections: Record<string, string>;
}

export interface ParseIssue {
  severity: 'warning' | 'error';
  code: string;
  message: string;
  line?: number;
  eventIndex?: number;
}

export interface ParseResult<T> {
  value: T;
  issues: ParseIssue[];
}

export interface MediaMetadata {
  sourceUri: string;
  playbackUrl: string;
  fileName: string;
  container: string;
  videoCodec: string;
  audioCodec: string;
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  needsProxyRemux: boolean;
  embeddedFontNames: string[];
  sceneBoundariesMs: number[];
  /** Detected speech/audio activity used for timing tools; optional for older drafts. */
  speechSegments?: Array<{ startMs: number; endMs: number }>;
  /** Where speechSegments came from; older drafts without this are treated as analysis. */
  speechSource?: 'analysis' | 'waveform';
}

export interface GlossaryEntry {
  id: string;
  sourceTerm: string;
  targetTerm: string;
  aliases: string[];
  category: 'character' | 'location' | 'honorific' | 'term' | 'sign_convention';
  preferredStyle?: string;
  notes: string;
  lockedByUser: boolean;
  updatedAt: number;
}

export interface Checkpoint {
  id: string;
  label: string;
  createdAt: number;
  createdBy: 'user' | 'agent_auto';
  documentSnapshot: SubtitleDocument;
  glossarySnapshot: GlossaryEntry[];
}

export const DEFAULT_STYLE_NAME = 'Default';

export function newId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // deterministic-enough fallback for exotic runtimes; never used in browsers with crypto
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function createDefaultStyle(name = DEFAULT_STYLE_NAME): AssStyle {
  return {
    name,
    fontName: 'Arial',
    fontSize: 48,
    primaryColor: '&H00FFFFFF',
    secondaryColor: '&H000000FF',
    outlineColor: '&H00000000',
    backColor: '&H80000000',
    bold: false,
    italic: false,
    underline: false,
    strikeOut: false,
    scaleX: 100,
    scaleY: 100,
    spacing: 0,
    angle: 0,
    borderStyle: 1,
    outline: 2,
    shadow: 1,
    alignment: 2,
    marginL: 20,
    marginR: 20,
    marginV: 30,
    encoding: 1,
  };
}

export function createEmptyDocument(
  format: SubtitleMode = 'ass',
  options: { title?: string; playResX?: number; playResY?: number } = {},
): SubtitleDocument {
  const style = createDefaultStyle();
  return {
    format,
    scriptInfo: {
      title: options.title ?? 'Untitled subtitles',
      playResX: options.playResX ?? 1920,
      playResY: options.playResY ?? 1080,
      scaledBorderAndShadow: true,
      wrapStyle: 0,
    },
    styles: { [style.name]: style },
    events: [],
    preservedSections: {},
  };
}

export function cloneDocument(doc: SubtitleDocument): SubtitleDocument {
  return structuredCloneSafe(doc);
}

export function structuredCloneSafe<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export function sortEvents(events: readonly SubtitleEvent[]): SubtitleEvent[] {
  return [...events]
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.index - b.index)
    .map((event, index) => (event.index === index ? event : { ...event, index }));
}

export function createEvent(
  partial: Partial<Omit<SubtitleEvent, 'id'>> = {},
): SubtitleEvent {
  return {
    id: newId(),
    index: 0,
    layer: 0,
    startMs: 0,
    endMs: 2000,
    style: DEFAULT_STYLE_NAME,
    actor: '',
    marginL: 0,
    marginR: 0,
    marginV: 0,
    effect: '',
    rawText: '',
    category: 'dialogue',
    isComment: false,
    lastModifiedBy: 'user',
    ...partial,
  };
}

export function eventDurationMs(event: SubtitleEvent): number {
  return Math.max(0, event.endMs - event.startMs);
}

export function isAssTagText(text: string): boolean {
  return /\{[^}]*\\/.test(text);
}

export function stripAssTags(text: string): string {
  return text.replace(/\{[^}]*\}/g, '');
}

/** ASS timestamp: H:MM:SS.cc (centiseconds). */
export function formatAssTime(ms: number): string {
  const totalCs = Math.max(0, Math.round(ms / 10));
  const cs = totalCs % 100;
  const totalSeconds = Math.floor(totalCs / 100);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** SRT timestamp: HH:MM:SS,mmm. */
export function formatSrtTime(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const msPart = total % 1000;
  const totalSeconds = Math.floor(total / 1000);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msPart).padStart(3, '0')}`;
}

/** Human-readable timecode used in the UI: HH:MM:SS.mmm. */
export function formatClock(ms: number, includeMs = true): string {
  const total = Math.max(0, Math.round(ms));
  const msPart = total % 1000;
  const totalSeconds = Math.floor(total / 1000);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return includeMs ? `${base}.${String(msPart).padStart(3, '0')}` : base;
}

export function parseTimeToMs(value: string): number | null {
  const trimmed = value.trim().replace(',', '.');
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(trimmed);
  if (!match) return null;
  const h = Number(match[1] ?? 0);
  const m = Number(match[2]);
  const s = Number(match[3]);
  const fracRaw = match[4] ?? '0';
  const frac = Number(fracRaw.padEnd(3, '0').slice(0, 3));
  if (Number.isNaN(h) || Number.isNaN(m) || Number.isNaN(s)) return null;
  return ((h * 60 + m) * 60 + s) * 1000 + frac;
}

export function clampTime(ms: number, max = Number.MAX_SAFE_INTEGER): number {
  return Math.min(max, Math.max(0, Math.round(ms)));
}

/** Convert ASS `&HAABBGGRR` or `&HBBGGRR&` into a CSS color string. */
export function assColorToCss(color: string): string {
  let hex = color.trim().replace(/^&H/i, '').replace(/&$/, '');
  if (hex.length === 6) hex = '00' + hex;
  if (hex.length !== 8 || !/^[0-9a-f]{8}$/i.test(hex)) return '#ffffff';
  const aa = hex.slice(0, 2);
  const bb = hex.slice(2, 4);
  const gg = hex.slice(4, 6);
  const rr = hex.slice(6, 8);
  const alpha = Math.round((1 - parseInt(aa, 16) / 255) * 100) / 100;
  return `rgba(${parseInt(rr, 16)}, ${parseInt(gg, 16)}, ${parseInt(bb, 16)}, ${alpha})`;
}

export function cssColorToAssColor(css: string, alpha = 0): string {
  const hex = css.trim().replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return '&H00FFFFFF';
  const rr = full.slice(0, 2);
  const gg = full.slice(2, 4);
  const bb = full.slice(4, 6);
  const aa = Math.max(0, Math.min(255, Math.round(alpha))).toString(16).padStart(2, '0');
  return `&H${aa}${bb}${gg}${rr}`.toUpperCase();
}
