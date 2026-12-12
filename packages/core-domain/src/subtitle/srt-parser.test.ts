import { describe, expect, it } from 'vitest';
import { parseSrt, serializeSrt, normalizeText, detectSubtitleFormat } from './srt-parser.js';
import { formatSrtTime, parseTimeToMs } from './ast.js';

const FIXTURE = `1
00:00:01,000 --> 00:00:03,500
Hello, <i>world</i>.

2
00:00:04,000 --> 00:00:06,000
Line one
Line two

3
00:00:07,000 --> 00:00:08,000
{\\an8}Top note
`;

describe('SRT parser', () => {
  it('parses cues, multiline text, and HTML', () => {
    const { value, issues } = parseSrt(FIXTURE);
    expect(issues).toEqual([]);
    expect(value.format).toBe('srt');
    expect(value.events).toHaveLength(3);
    expect(value.events[0]?.startMs).toBe(1000);
    expect(value.events[0]?.endMs).toBe(3500);
    expect(value.events[0]?.rawText).toBe('Hello, <i>world</i>.');
    expect(value.events[1]?.rawText).toBe('Line one\nLine two');
    expect(value.events[2]?.rawText).toContain('{\\an8}');
  });

  it('handles BOM, CRLF, and missing indices', () => {
    const text = '\uFEFF00:00:01.250 --> 00:00:02.750\r\nNo index cue\r\n';
    const { value, issues } = parseSrt(text);
    expect(issues).toEqual([]);
    expect(value.events).toHaveLength(1);
    expect(value.events[0]?.startMs).toBe(1250);
    expect(value.events[0]?.endMs).toBe(2750);
  });

  it('recovers from a malformed block and reports it', () => {
    const text = '1\nnot a timing line\nbroken\n\n2\n00:00:02,000 --> 00:00:03,000\nGood\n';
    const { value, issues } = parseSrt(text);
    expect(value.events).toHaveLength(1);
    expect(issues.some((issue) => issue.code === 'srt.missing-timing')).toBe(true);
  });

  it('repairs inverted timings and reports them', () => {
    const text = '1\n00:00:05,000 --> 00:00:03,000\nBackwards\n';
    const { value, issues } = parseSrt(text);
    expect(value.events[0]?.startMs).toBe(3000);
    expect(value.events[0]?.endMs).toBe(5000);
    expect(issues.some((issue) => issue.code === 'srt.inverted-time')).toBe(true);
  });

  it('serializes deterministically and round-trips text', () => {
    const { value } = parseSrt(FIXTURE);
    const output = serializeSrt(value);
    expect(output).toContain('00:00:01,000 --> 00:00:03,500');
    expect(output).toContain('Line one\nLine two');
    const reparsed = parseSrt(output).value;
    expect(reparsed.events.map((event) => event.rawText)).toEqual(
      value.events.map((event) => event.rawText),
    );
  });

  it('escapes no HTML but preserves it losslessly', () => {
    const text = '1\n00:00:01,000 --> 00:00:02,000\n<b>Bold</b> &amp; <u>under</u>\n';
    const { value } = parseSrt(text);
    expect(value.events[0]?.rawText).toBe('<b>Bold</b> &amp; <u>under</u>');
  });

  it('formats and parses timecodes', () => {
    expect(formatSrtTime(3_723_456)).toBe('01:02:03,456');
    expect(parseTimeToMs('01:02:03,456')).toBe(3_723_456);
    expect(parseTimeToMs('0:01:02.5')).toBe(62_500);
    expect(parseTimeToMs('nonsense')).toBeNull();
  });

  it('detects format from content and extension', () => {
    expect(detectSubtitleFormat('a.srt', '')).toBe('srt');
    expect(detectSubtitleFormat('a.ass', '')).toBe('ass');
    expect(detectSubtitleFormat('clip.txt', '[Script Info]\nTitle: X')).toBe('ass');
    expect(detectSubtitleFormat('clip.txt', '00:00:01,000 --> 00:00:02,000')).toBe('srt');
    expect(detectSubtitleFormat('clip.txt', 'hello')).toBeNull();
  });

  it('normalizes BOM and line endings', () => {
    expect(normalizeText('\uFEFFa\r\nb\rc')).toBe('a\nb\nc');
  });
});
