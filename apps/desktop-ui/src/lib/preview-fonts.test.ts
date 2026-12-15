import { describe, expect, it } from 'vitest';
import { createDemoSubtitleDocument } from '@subtitle-agent/core-domain';
import { cjkFallbackKind, needsCjkFallback } from './preview-fonts.js';

describe('preview CJK fallback detection', () => {
  it('detects CJK, kana, hangul, and full-width punctuation in visible lines', () => {
    const document = createDemoSubtitleDocument();
    document.events[0]!.rawText = '{\\an8}清风洞';
    expect(needsCjkFallback(document)).toBe(true);
    document.events[0]!.rawText = 'こんにちは';
    expect(needsCjkFallback(document)).toBe(true);
    document.events[0]!.rawText = '안녕하세요';
    expect(needsCjkFallback(document)).toBe(true);
    expect(cjkFallbackKind(document)).toBe('korean');
    document.events[0]!.rawText = 'Welcome，世界';
    expect(needsCjkFallback(document)).toBe(true);
  });

  it('ignores Latin text, override tags, and comment lines', () => {
    const document = createDemoSubtitleDocument();
    for (const event of document.events) {
      event.rawText = '{\\an8\\fnMicrosoft YaHei}Plain Latin dialogue';
      event.isComment = false;
    }
    expect(needsCjkFallback(document)).toBe(false);
    expect(cjkFallbackKind(document)).toBeNull();
    document.events[0]!.rawText = '{\\fn微软雅黑}';
    expect(needsCjkFallback(document)).toBe(false);
    document.events[0]!.rawText = '清風洞';
    document.events[0]!.isComment = true;
    expect(needsCjkFallback(document)).toBe(false);
  });
});
