import { describe, expect, it } from 'vitest';
import { subtitleMatchesSearch, subtitlePlainText } from './search.js';

describe('subtitle text search', () => {
  it('finds text across ASS override tags and hard line breaks', () => {
    const raw = '{\\an8\\pos(205,175)\\fad(300,250)}清\\N风\\N洞';

    expect(subtitlePlainText(raw)).toBe('清 风 洞');
    expect(subtitleMatchesSearch(raw, '清风洞')).toBe(true);
    expect(subtitleMatchesSearch(raw, '风 洞')).toBe(true);
    expect(subtitleMatchesSearch(raw, '\\fad(300,250)')).toBe(true);
    expect(subtitleMatchesSearch(raw, 'Qingfeng')).toBe(false);
  });

  it('ignores karaoke tags that split words', () => {
    const raw = '{\\k20}清{\\k30}风{\\k40}洞';

    expect(subtitlePlainText(raw)).toBe('清风洞');
    expect(subtitleMatchesSearch(raw, '清风洞')).toBe(true);
  });

  it('matches SRT HTML, entities, case and word order', () => {
    const raw = '<i>Hello</i> &amp; <b>goodbye</b><br>Next line';

    expect(subtitlePlainText(raw)).toBe('Hello & goodbye Next line');
    expect(subtitleMatchesSearch(raw, 'hello & goodbye')).toBe(true);
    expect(subtitleMatchesSearch(raw, 'goodbye hello')).toBe(true);
    expect(subtitleMatchesSearch(raw, 'line next')).toBe(true);
    expect(subtitleMatchesSearch(raw, 'Goodbye, next line!')).toBe(true);
  });

  it('normalizes full-width text and curly punctuation', () => {
    const raw = 'Ｈｅｌｌｏ, “world”';

    expect(subtitleMatchesSearch(raw, 'hello "world"')).toBe(true);
    expect(subtitleMatchesSearch(raw, 'HELLO world')).toBe(true);
  });

  it('returns false for missing terms and matches empty queries', () => {
    expect(subtitleMatchesSearch('The quick brown fox', 'lazy dog')).toBe(false);
    expect(subtitleMatchesSearch('The quick brown fox', '')).toBe(true);
  });
});
