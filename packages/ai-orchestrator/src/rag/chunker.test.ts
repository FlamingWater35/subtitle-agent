import { describe, expect, it } from 'vitest';
import { chunkSections, summarizeChunks } from './chunker.js';

describe('structure-aware chunker', () => {
  it('keeps chapters distinct and respects the target size', () => {
    const sections = [
      { title: 'Chapter 1', text: 'Akira boards the train. '.repeat(120) },
      { title: 'Chapter 2', text: 'Mika waits on the platform. '.repeat(120) },
    ];
    const chunks = chunkSections(sections, { id: 'src1', name: 'novel.txt' }, { targetTokens: 200, overlapTokens: 30 });
    expect(chunks.length).toBeGreaterThan(2);
    expect(new Set(chunks.map((chunk) => chunk.chapterTitle))).toEqual(new Set(['Chapter 1', 'Chapter 2']));
    expect(chunks.every((chunk) => chunk.tokenEstimate > 0)).toBe(true);
    expect(chunks.some((chunk) => chunk.tokenEstimate > 400)).toBe(false);
    expect(new Set(chunks.map((chunk) => chunk.id)).size).toBe(chunks.length);
  });

  it('splits oversized paragraphs at sentence boundaries', () => {
    const sentence = 'This is a long sentence about the midnight train and the people who miss it. ';
    const chunks = chunkSections(
      [{ title: 'Only', text: sentence.repeat(80) }],
      { id: 'src2', name: 'story.md' },
      { targetTokens: 120, overlapTokens: 20, minTokens: 10 },
    );
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((chunk) => chunk.text.endsWith('.') || chunk.text.endsWith('?'))).toBe(true);
  });

  it('summarizes chunk and chapter counts', () => {
    const chunks = chunkSections(
      [
        { title: 'A', text: 'one two three '.repeat(200) },
        { title: 'B', text: 'four five six '.repeat(200) },
      ],
      { id: 's', name: 'n' },
      { targetTokens: 150, overlapTokens: 20 },
    );
    const summary = summarizeChunks(chunks);
    expect(summary.count).toBe(chunks.length);
    expect(summary.chapters).toBe(2);
    expect(summary.tokens).toBeGreaterThan(0);
  });

  it('handles empty sections without emitting empty chunks', () => {
    const chunks = chunkSections([{ title: 'Empty', text: '' }], { id: 's', name: 'n' });
    expect(chunks).toEqual([]);
  });
});
