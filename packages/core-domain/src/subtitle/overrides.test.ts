import { describe, expect, it } from 'vitest';
import {
  mergeAssOverrideTags,
  parseAssOverrideTags,
  repairMalformedAssOverrides,
} from './overrides.js';

describe('mergeAssOverrideTags', () => {
  it('prefixes a new override block when the line has no leading tags', () => {
    expect(mergeAssOverrideTags('火旺', '\\pos(700,120)\\frz-3')).toBe('{\\pos(700,120)\\frz-3}火旺');
  });

  it('replaces conflicting tags in place and keeps unrelated tags', () => {
    const raw = '{\\an8\\pos(500,300)\\frz-8\\fad(200,200)\\c&H0015CCFA}火旺';
    expect(
      mergeAssOverrideTags(raw, '\\pos(700,120)\\frz-3\\fad(200,200)\\c&H0015CCFA'),
    ).toBe('{\\an8\\pos(700,120)\\frz-3\\fad(200,200)\\c&H0015CCFA}火旺');
  });

  it('collapses repeated blocks so an older first-wins pos cannot survive', () => {
    const raw =
      '{\\pos(500,300)\\frz-8}{\\pos(700,120)\\frz-3\\c&H0015CCFA\\i1}火旺';
    expect(mergeAssOverrideTags(raw, '\\pos(900,140)')).toBe(
      '{\\frz-3\\c&H0015CCFA\\i1\\pos(900,140)}火旺',
    );
  });

  it('treats pos/move, fad/fade, color aliases, and alpha tags as conflicts', () => {
    const raw =
      '{\\move(0,0,10,10)\\fade(100,100,100,100,100,100,100)\\1c&H00112233\\1a&H20&\\bord3\\xbord4}text';
    const merged = mergeAssOverrideTags(
      raw,
      '\\pos(50,60)\\fad(200,200)\\c&H00AABBCC\\alpha&H80&\\bord2',
    );
    expect(merged).toBe('{\\pos(50,60)\\fad(200,200)\\c&H00AABBCC\\alpha&H80&\\bord2}text');
    expect(merged).not.toContain('\\move');
    expect(merged).not.toContain('\\fade');
    expect(merged).not.toContain('\\1a');
    expect(merged).not.toContain('\\xbord');
  });

  it('preserves non-override leading comments before the merged block', () => {
    expect(mergeAssOverrideTags('{note}{\\pos(1,1)}x', '\\pos(2,2)')).toBe(
      '{note}{\\pos(2,2)}x',
    );
  });
});

describe('parseAssOverrideTags', () => {
  it('keeps nested tags inside transforms and spaces in font names', () => {
    const tags = parseAssOverrideTags(
      '\\fnNoto Serif SC\\bord2\\t(0,500,\\fscx120\\fscy120)\\frz-4',
    );
    expect(tags.map((tag) => tag.raw)).toEqual([
      '\\fnNoto Serif SC',
      '\\bord2',
      '\\t(0,500,\\fscx120\\fscy120)',
      '\\frz-4',
    ]);
    expect(tags.map((tag) => tag.key)).toEqual(['fn', 'bord', 't', 'frz']);
  });
});

describe('repairMalformedAssOverrides', () => {
  it('still repairs backslash-less pre-an tags', () => {
    expect(repairMalformedAssOverrides('{an8}{pos(10,20)}text').text).toBe(
      '{\\an8}{\\pos(10,20)}text',
    );
  });
});
