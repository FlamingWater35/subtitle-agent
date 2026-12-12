import type { ExtractedDocument, RagChunk } from '@subtitle-agent/platform-ports';
import { estimateTokens } from '../providers/types.js';

export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
  minTokens?: number;
}

interface Segment {
  text: string;
}

function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function splitSentences(text: string): string[] {
  const parts = text.match(/[^.!?。！？]+[.!?。！？]+[”’"']?|\S[^.!?。！？]*$/g);
  return (parts ?? [text]).map((part) => part.trim()).filter(Boolean);
}

function splitOversized(text: string, targetTokens: number): string[] {
  if (estimateTokens(text) <= targetTokens) return [text];
  const sentences = splitSentences(text);
  const output: string[] = [];
  let buffer = '';
  for (const sentence of sentences) {
    if (buffer && estimateTokens(`${buffer} ${sentence}`) > targetTokens) {
      output.push(buffer.trim());
      buffer = sentence;
    } else {
      buffer = buffer ? `${buffer} ${sentence}` : sentence;
    }
  }
  if (buffer.trim()) output.push(buffer.trim());

  const final: string[] = [];
  for (const part of output) {
    if (estimateTokens(part) <= targetTokens * 1.5) {
      final.push(part);
      continue;
    }
    const charsPerToken = 3.5;
    const sliceSize = Math.max(200, Math.floor(targetTokens * charsPerToken));
    for (let index = 0; index < part.length; index += sliceSize) {
      final.push(part.slice(index, index + sliceSize).trim());
    }
  }
  return final.filter(Boolean);
}

function takeOverlap(text: string, overlapTokens: number): string {
  if (overlapTokens <= 0) return '';
  const sentences = splitSentences(text);
  const tail: string[] = [];
  for (let index = sentences.length - 1; index >= 0; index -= 1) {
    const candidate = [sentences[index]!, ...tail].join(' ');
    if (estimateTokens(candidate) > overlapTokens && tail.length > 0) break;
    tail.unshift(sentences[index]!);
  }
  return tail.join(' ');
}

/**
 * Structure-aware chunker: chapter headings first, paragraphs second, sentences only
 * when a single paragraph is oversized. Overlap keeps pronoun resolution coherent.
 */
export function chunkSections(
  sections: readonly { title: string; text: string }[],
  source: { id: string; name: string },
  options: ChunkOptions = {},
): RagChunk[] {
  const target = Math.max(150, options.targetTokens ?? 600);
  const overlap = Math.max(0, Math.min(target / 2, options.overlapTokens ?? 100));
  const minTokens = Math.max(1, options.minTokens ?? 80);
  const chunks: RagChunk[] = [];
  let globalIndex = 0;

  const sourceSections =
    sections.length > 0
      ? sections
      : [{ title: source.name, text: '' } satisfies { title: string; text: string }];

  sourceSections.forEach((section, chapterIndex) => {
    const paragraphs = splitParagraphs(section.text);
    const units = paragraphs.length > 0 ? paragraphs : [section.text.trim()].filter(Boolean);
    let buffer = '';
    let chapterChunkIndex = 0;

    const flush = () => {
      const text = buffer.trim();
      if (!text) return;
      if (estimateTokens(text) < minTokens && chunks.length > 0 && chapterChunkIndex === 0) {
        const previous = chunks.at(-1)!;
        previous.text = `${previous.text}\n\n${text}`;
        previous.tokenEstimate = estimateTokens(previous.text);
        buffer = '';
        return;
      }
      chunks.push({
        id: `${source.id}:${chapterIndex}:${globalIndex}`,
        sourceId: source.id,
        sourceName: source.name,
        chapterTitle: section.title || `Chapter ${chapterIndex + 1}`,
        chunkIndex: globalIndex,
        text,
        tokenEstimate: estimateTokens(text),
      });
      globalIndex += 1;
      chapterChunkIndex += 1;
      buffer = takeOverlap(text, overlap);
    };

    for (const paragraph of units) {
      for (const piece of splitOversized(paragraph, target)) {
        const candidate = buffer ? `${buffer}\n\n${piece}` : piece;
        if (buffer && estimateTokens(candidate) > target) {
          flush();
          buffer = buffer ? `${buffer}\n\n${piece}` : piece;
        } else {
          buffer = candidate;
        }
      }
      if (estimateTokens(buffer) >= target * 0.9) flush();
    }
    flush();
  });

  return chunks;
}

export function chunkExtractedDocument(
  document: ExtractedDocument,
  sourceId: string,
  sourceName: string,
  options: ChunkOptions = {},
): RagChunk[] {
  const sections = document.sections.length
    ? document.sections
    : [{ title: sourceName, text: document.text, index: 0 }];
  return chunkSections(sections, { id: sourceId, name: sourceName }, options);
}

export function summarizeChunks(chunks: readonly RagChunk[]): {
  count: number;
  tokens: number;
  chapters: number;
} {
  return {
    count: chunks.length,
    tokens: chunks.reduce((sum, chunk) => sum + chunk.tokenEstimate, 0),
    chapters: new Set(chunks.map((chunk) => chunk.chapterTitle)).size,
  };
}

/** Unused type guard kept for callers composing sections by hand. */
export type ChunkSection = Segment;