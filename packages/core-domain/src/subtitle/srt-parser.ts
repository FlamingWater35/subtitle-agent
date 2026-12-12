import {
  createEvent,
  type ParseIssue,
  type ParseResult,
  type SubtitleDocument,
  type SubtitleEvent,
  formatSrtTime,
} from './ast.js';

const TIME = String.raw`(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})`;
const TIMING_LINE = new RegExp(`^\\s*${TIME}\\s*-->\\s*${TIME}(?:\\s+.*)?$`);

function parseTimestamp(h: string, m: string, s: string, frac: string): number {
  const milliseconds = Number(frac.padEnd(3, '0').slice(0, 3));
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + milliseconds;
}

/** Strips a UTF-8 BOM and normalizes CRLF/CR to LF. */
export function normalizeText(input: string): string {
  return input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export function detectSubtitleFormat(fileName: string, content: string): 'srt' | 'ass' | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.ass') || lower.endsWith('.ssa')) return 'ass';
  if (lower.endsWith('.srt')) return 'srt';
  if (/^\s*\[Script Info\]/im.test(content)) return 'ass';
  if (/-->/.test(content)) return 'srt';
  return null;
}

/**
 * Parses SRT with recovery. A malformed block is reported and skipped; valid blocks
 * still load, so a single damaged cue cannot destroy a project.
 */
export function parseSrt(input: string): ParseResult<SubtitleDocument> {
  const text = normalizeText(input);
  const issues: ParseIssue[] = [];
  const events: SubtitleEvent[] = [];
  const blocks = text.split(/\n{2,}/);

  blocks.forEach((block, blockIndex) => {
    if (!block.trim()) return;
    const lines = block.split('\n');
    let indexLine = '';
    let cursor = 0;
    if (/^\s*\d+\s*$/.test(lines[0] ?? '')) {
      indexLine = (lines[0] ?? '').trim();
      cursor = 1;
    }
    const timingLine = lines[cursor] ?? '';
    const match = TIMING_LINE.exec(timingLine);
    if (!match) {
      issues.push({
        severity: 'warning',
        code: 'srt.missing-timing',
        message: `Cue ${indexLine || `#${blockIndex + 1}`} has no valid timing line; skipped.`,
      });
      return;
    }
    const startMs = parseTimestamp(match[1]!, match[2]!, match[3]!, match[4]!);
    const endMs = parseTimestamp(match[5]!, match[6]!, match[7]!, match[8]!);
    if (endMs < startMs) {
      issues.push({
        severity: 'warning',
        code: 'srt.inverted-time',
        message: `Cue ${indexLine || `#${blockIndex + 1}`} ends before it starts; timing was swapped.`,
      });
    }
    const rawText = lines.slice(cursor + 1).join('\n').replace(/\n+$/, '');
    const event = createEvent({
      startMs: Math.min(startMs, endMs),
      endMs: Math.max(startMs, endMs),
      rawText,
      category: guessSrtCategory(rawText),
      lastModifiedBy: 'import',
    });
    events.push(event);
  });

  if (events.length === 0 && text.trim().length > 0) {
    issues.push({
      severity: 'error',
      code: 'srt.empty',
      message: 'No valid SRT cues were found.',
    });
  }

  events.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  events.forEach((event, index) => {
    event.index = index;
  });

  return {
    value: {
      format: 'srt',
      scriptInfo: {
        title: 'Imported subtitles',
        playResX: 1920,
        playResY: 1080,
        scaledBorderAndShadow: true,
        wrapStyle: 0,
      },
      styles: {},
      events,
      preservedSections: {},
    },
    issues,
  };
}

function guessSrtCategory(text: string): SubtitleEvent['category'] {
  const stripped = text.replace(/<[^>]+>/g, '').trim();
  if (!stripped) return 'note';
  if (/^[♪♫]/.test(stripped)) return 'karaoke';
  return 'dialogue';
}

export function serializeSrt(doc: SubtitleDocument): string {
  const ordered = [...doc.events].filter((event) => !event.isComment);
  return ordered
    .map((event, index) => {
      const body = event.rawText.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
      return `${index + 1}\n${formatSrtTime(event.startMs)} --> ${formatSrtTime(event.endMs)}\n${body}`;
    })
    .join('\n\n')
    .concat(ordered.length > 0 ? '\n' : '');
}