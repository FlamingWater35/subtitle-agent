import { describe, expect, it } from 'vitest';
import { parseSrt, serializeSrt } from './srt-parser.js';
import {
  convertAssToSrt,
  convertSrtToAss,
  srtInlineToAss,
} from './converter.js';
import { resolveOverlaps, sanitizeDocument, validateDocument } from './sanitizer.js';
import { createDemoSubtitleDocument } from '../sample-project.js';
import { createEvent } from './ast.js';

const SRT = `1
00:00:01,000 --> 00:00:03,000
<i>Hello</i> &amp; <b>goodbye</b>
second line

2
00:00:04,000 --> 00:00:06,000
<font color="#FF0000">Red sign</font><br>Line
`;

describe('SRT to ASS conversion', () => {
  it('maps HTML to ASS override tags and line breaks', () => {
    const text = srtInlineToAss('<i>Hello</i> &amp; <b>goodbye</b>\nsecond line');
    expect(text).toBe('{\\i1}Hello{\\i0} & {\\b1}goodbye{\\b0}\\Nsecond line');
    expect(srtInlineToAss('<font color="#FF0000">x</font>')).toContain('\\c&H0000FF&');
  });

  it('uses video dimensions for PlayRes and scales the default style', () => {
    const srt = parseSrt(SRT).value;
    const ass = convertSrtToAss(srt, { width: 1920, height: 1080, title: 'Upgrade' });
    expect(ass.format).toBe('ass');
    expect(ass.scriptInfo.playResX).toBe(1920);
    expect(ass.scriptInfo.playResY).toBe(1080);
    expect(ass.styles.Default?.fontSize).toBe(65);
    expect(ass.events).toHaveLength(2);
    expect(ass.events[0]?.rawText).toContain('{\\i1}');
    expect(ass.events[0]?.rawText).toContain('\\N');
    expect(ass.events[0]?.style).toBe('Default');
  });

  it('exports lossy SRT from ASS without comments or tags', () => {
    const demo = createDemoSubtitleDocument();
    demo.events.push(
      createEvent({ startMs: 42_000, endMs: 43_000, rawText: 'a comment', isComment: true }),
    );
    const srt = convertAssToSrt(demo);
    expect(srt.format).toBe('srt');
    expect(srt.events).toHaveLength(demo.events.length - 1);
    expect(srt.events.every((event) => !event.rawText.includes('{\\'))).toBe(true);
    expect(srt.events[0]?.rawText).not.toContain('\\N');
    expect(serializeSrt(srt)).toContain('-->');
  });
});

describe('sanitizer', () => {
  it('repairs braces, raw newlines, inverted time, missing style, and duplicate ids', () => {
    const doc = createDemoSubtitleDocument();
    doc.events[0]!.rawText = '{\\i1}broken\nline{';
    doc.events[0]!.endMs = doc.events[0]!.startMs;
    doc.events[1]!.style = 'Nope';
    doc.events[2]!.id = doc.events[1]!.id;
    const result = sanitizeDocument(doc);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.document.events[0]?.rawText).toContain('\\N');
    expect(result.document.events[0]?.rawText.endsWith('}')).toBe(true);
    expect(result.document.events[0]!.endMs).toBeGreaterThan(result.document.events[0]!.startMs);
    expect(result.document.events[1]?.style).toBe('Default');
    expect(new Set(result.document.events.map((event) => event.id)).size).toBe(
      result.document.events.length,
    );
  });

  it('is idempotent', () => {
    const doc = createDemoSubtitleDocument();
    doc.events[0]!.rawText = '{\\pos(10,20)unclosed';
    const first = sanitizeDocument(doc);
    const second = sanitizeDocument(first.document);
    expect(second.issues).toEqual([]);
    expect(second.document.events[0]?.rawText).toBe(first.document.events[0]?.rawText);
  });

  it('repairs backslash-less ASS override blocks and brace-wrapped line breaks', () => {
    const doc = createDemoSubtitleDocument();
    doc.events[0]!.rawText =
      '{an8}{pos(205,175)}{fad(300,250)}{blur0.6}{fsp2}清{N}风{N}洞{N}—{N}惠{N}安{N}殿';
    doc.events[1]!.rawText = '{an8\\pos(40,50)\\fad(100,100)}missing first slash';
    const result = sanitizeDocument(doc);
    expect(result.document.events[0]?.rawText).toBe(
      '{\\an8}{\\pos(205,175)}{\\fad(300,250)}{\\blur0.6}{\\fsp2}清\\N风\\N洞\\N—\\N惠\\N安\\N殿',
    );
    expect(result.document.events[1]?.rawText).toBe('{\\an8\\pos(40,50)\\fad(100,100)}missing first slash');
    expect(result.issues.filter((issue) => issue.code === 'sanitize.malformed-override')).toHaveLength(2);
    const again = sanitizeDocument(result.document);
    expect(again.issues).toEqual([]);
    expect(again.document.events[0]?.rawText).toBe(result.document.events[0]?.rawText);
  });

  it('leaves valid override tags and unknown brace text untouched', () => {
    const doc = createDemoSubtitleDocument();
    doc.events[0]!.rawText = '{\\an8\\pos(10,20)}valid{unknown}';
    const result = sanitizeDocument(doc);
    expect(result.document.events[0]?.rawText).toBe('{\\an8\\pos(10,20)}valid{unknown}');
    expect(result.issues.some((issue) => issue.code === 'sanitize.malformed-override')).toBe(false);
  });

  it('recovers NUL-escaped override tags and strips stray control characters', () => {
    const doc = createDemoSubtitleDocument();
    doc.events[0]!.rawText = '{' + String.fromCharCode(0) + 'i1}清风洞{' + String.fromCharCode(0) + 'i0} 不养闲人' + String.fromCharCode(1);
    const result = sanitizeDocument(doc);
    expect(result.document.events[0]?.rawText).toBe('{\\i1}清风洞{\\i0} 不养闲人');
    expect(result.issues.some((issue) => issue.code === 'sanitize.malformed-override')).toBe(true);
    expect(result.issues.some((issue) => issue.code === 'sanitize.control-char')).toBe(true);
    expect(result.document.events[0]?.rawText).not.toContain(String.fromCharCode(0));
  });

  it('validates without mutating and detects overlaps', () => {
    const doc = createDemoSubtitleDocument();
    doc.events[1]!.startMs = doc.events[0]!.endMs - 100;
    const issues = validateDocument(doc);
    expect(issues.some((issue) => issue.code === 'validate.overlap')).toBe(true);
    expect(doc.events[1]?.startMs).toBe(doc.events[0]!.endMs - 100);
  });

  it('resolves small overlaps by trimming and large overlaps by shifting', () => {
    const doc = createDemoSubtitleDocument();
    doc.events = [
      createEvent({ index: 0, startMs: 0, endMs: 2000, rawText: 'A' }),
      createEvent({ index: 1, startMs: 1900, endMs: 3000, rawText: 'B' }),
      createEvent({ index: 2, startMs: 4000, endMs: 5000, rawText: 'C' }),
    ];
    const result = resolveOverlaps(doc, 150);
    expect(result.fixed).toBe(1);
    expect(result.document.events[0]?.endMs).toBeLessThanOrEqual(1900);
    expect(validateDocument(result.document).some((issue) => issue.code === 'validate.overlap')).toBe(false);
  });

  it('keeps layered signs intact while resolving dialogue overlaps', () => {
    const doc = createDemoSubtitleDocument();
    doc.events = [
      createEvent({ index: 0, startMs: 0, endMs: 2000, rawText: 'A' }),
      createEvent({
        index: 1,
        startMs: 500,
        endMs: 2500,
        rawText: 'Sign',
        category: 'sign',
      }),
      createEvent({ index: 2, startMs: 1900, endMs: 3000, rawText: 'B' }),
    ];

    const result = resolveOverlaps(doc, 150);

    expect(result.fixed).toBe(1);
    expect(result.document.events.find((event) => event.rawText === 'A')?.endMs).toBe(1890);
    expect(result.document.events.find((event) => event.rawText === 'Sign')).toMatchObject({
      startMs: 500,
      endMs: 2500,
    });
  });
});
