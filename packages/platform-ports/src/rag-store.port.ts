import type { FileRef } from './filesystem.port.js';

export interface ExtractedSection {
  title: string;
  text: string;
  index: number;
}

export interface ExtractedDocument {
  file: FileRef;
  format: 'txt' | 'md' | 'epub' | 'pdf' | 'unknown';
  text: string;
  sections: ExtractedSection[];
  warnings: string[];
}

/**
 * Binary/document extraction. Chunking and ranking live in ai-orchestrator so a web
 * and desktop host produce identical retrieval behavior.
 */
export interface DocumentReaderPort {
  extract(file: FileRef): Promise<ExtractedDocument>;
}

export interface RagChunk {
  id: string;
  sourceId: string;
  sourceName: string;
  chapterTitle: string;
  chunkIndex: number;
  text: string;
  tokenEstimate: number;
  embedding?: number[];
}

export interface RagSourceInfo {
  id: string;
  name: string;
  format: string;
  chunkCount: number;
  indexedAt: number;
  warnings: string[];
}

export interface RagSearchOptions {
  topK?: number;
  chapterHint?: string;
  sourceIds?: string[];
}

export interface RagHit {
  chunk: RagChunk;
  score: number;
  lexicalScore: number;
  vectorScore: number | null;
}

export interface RagStorePort {
  ingestSource(source: RagSourceInfo, chunks: RagChunk[]): Promise<void>;
  search(query: string, queryEmbedding: number[] | null, options?: RagSearchOptions): Promise<RagHit[]>;
  listSources(): Promise<RagSourceInfo[]>;
  removeSource(sourceId: string): Promise<void>;
  clear(): Promise<void>;
}