import type {
  RagChunk,
  RagHit,
  RagSearchOptions,
  RagSourceInfo,
  RagStorePort,
} from '@subtitle-agent/platform-ports';
import { hasIndexedDb, openDatabase, requestToPromise, transactionDone } from './idb.js';

const DB_NAME = 'subtitle-agent-rag';
const DB_VERSION = 1;

export function tokenize(text: string): string[] {
  const normalized = text.normalize('NFKC').toLocaleLowerCase('en-US');
  const tokens: string[] = [];
  const cjkRuns = normalized.match(/[\u3000-\u9fff\uac00-\ud7af]+/g) ?? [];
  for (const run of cjkRuns) {
    const chars = Array.from(run);
    for (let index = 0; index < chars.length; index += 1) {
      tokens.push(chars[index]!);
      if (index + 1 < chars.length) tokens.push(chars[index]! + chars[index + 1]!);
    }
  }
  for (const word of normalized.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-_]*/gu) ?? []) {
    if (/[\u3000-\u9fff\uac00-\ud7af]/.test(word)) continue;
    tokens.push(word);
  }
  return tokens;
}

export interface ScoredChunk {
  chunk: RagChunk;
  lexicalScore: number;
  vectorScore: number | null;
  score: number;
}

interface Statistics {
  averageLength: number;
  documentFrequency: Map<string, number>;
  total: number;
}

function statistics(documents: string[][]): Statistics {
  const documentFrequency = new Map<string, number>();
  let totalLength = 0;
  for (const tokens of documents) {
    totalLength += tokens.length;
    for (const token of new Set(tokens)) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  return {
    averageLength: documents.length > 0 ? totalLength / documents.length : 1,
    documentFrequency,
    total: documents.length,
  };
}

function bm25(
  queryTokens: string[],
  tokens: string[],
  stats: Statistics,
  weights: Map<string, number>,
): number {
  const k1 = 1.5;
  const b = 0.75;
  const frequencies = new Map<string, number>();
  for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
  let score = 0;
  for (const token of new Set(queryTokens)) {
    const tf = frequencies.get(token) ?? 0;
    if (tf === 0) continue;
    const df = stats.documentFrequency.get(token) ?? 0;
    const idf = Math.log(1 + (stats.total - df + 0.5) / (df + 0.5));
    const denominator = tf + k1 * (1 - b + (b * tokens.length) / Math.max(1, stats.averageLength));
    score += (weights.get(token) ?? 1) * idf * ((tf * (k1 + 1)) / denominator);
  }
  return score;
}

function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index]! * b[index]!;
    normA += a[index]! * a[index]!;
    normB += b[index]! * b[index]!;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

/**
 * BM25 + optional cosine similarity. Query tokens are weighted by inverse frequency in
 * the query itself, which keeps repeated words (e.g. a character name) from dominating.
 */
export function scoreChunks(
  query: string,
  chunks: readonly RagChunk[],
  queryEmbedding: number[] | null,
  options: RagSearchOptions = {},
): ScoredChunk[] {
  if (chunks.length === 0) return [];
  const queryTokens = tokenize(query);
  const documents = chunks.map((chunk) => tokenize(`${chunk.chapterTitle}\n${chunk.text}`));
  const stats = statistics(documents);
  const weights = new Map<string, number>();
  for (const token of queryTokens) {
    weights.set(token, Math.min(3, 1 + Math.log(1 + queryTokens.filter((value) => value === token).length)));
  }
  const raw = chunks.map((chunk, index) => {
    let lexical = bm25(queryTokens, documents[index]!, stats, weights);
    const hint = options.chapterHint?.toLowerCase();
    if (hint && chunk.chapterTitle.toLowerCase().includes(hint)) lexical += 2.5;
    const vector =
      queryEmbedding && chunk.embedding && chunk.embedding.length === queryEmbedding.length
        ? Math.max(0, cosine(queryEmbedding, chunk.embedding))
        : null;
    return { chunk, lexicalScore: lexical, vectorScore: vector };
  });
  const maxLexical = Math.max(1e-9, ...raw.map((item) => item.lexicalScore));
  const scored = raw.map((item) => {
    const lexicalNorm = item.lexicalScore / maxLexical;
    const score =
      item.vectorScore !== null
        ? lexicalNorm * 0.65 + item.vectorScore * 0.35
        : lexicalNorm;
    return { ...item, score };
  });
  return scored
    .filter((item) => item.lexicalScore > 0 || (item.vectorScore ?? 0) > 0.2)
    .sort((a, b) => b.score - a.score);
}

export class WebRagStore implements RagStorePort {
  private chunks: RagChunk[] | null = null;
  private sources: RagSourceInfo[] | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (!hasIndexedDb()) return Promise.reject(new Error('IndexedDB is not available.'));
    this.dbPromise ??= openDatabase(DB_NAME, DB_VERSION, (db) => {
      if (!db.objectStoreNames.contains('sources')) db.createObjectStore('sources', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chunks')) {
        const store = db.createObjectStore('chunks', { keyPath: 'id' });
        store.createIndex('sourceId', 'sourceId', { unique: false });
      }
    });
    return this.dbPromise;
  }

  private async load(): Promise<void> {
    if (this.chunks && this.sources) return;
    const db = await this.open();
    const tx = db.transaction(['sources', 'chunks'], 'readonly');
    this.sources = await requestToPromise(tx.objectStore('sources').getAll() as IDBRequest<RagSourceInfo[]>);
    this.chunks = await requestToPromise(tx.objectStore('chunks').getAll() as IDBRequest<RagChunk[]>);
    await transactionDone(tx);
  }

  async ingestSource(source: RagSourceInfo, chunks: RagChunk[]): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(['sources', 'chunks'], 'readwrite');
    const sourceStore = tx.objectStore('sources');
    const chunkStore = tx.objectStore('chunks');
    sourceStore.put(source);
    const index = chunkStore.index('sourceId');
    const keys = await requestToPromise(index.getAllKeys(source.id));
    for (const key of keys) chunkStore.delete(key);
    for (const chunk of chunks) chunkStore.put(chunk);
    await transactionDone(tx);
    this.chunks = null;
    this.sources = null;
  }

  async search(query: string, queryEmbedding: number[] | null, options: RagSearchOptions = {}): Promise<RagHit[]> {
    await this.load();
    let chunks = this.chunks ?? [];
    if (options.sourceIds?.length) {
      const allowed = new Set(options.sourceIds);
      chunks = chunks.filter((chunk) => allowed.has(chunk.sourceId));
    }
    const scored = scoreChunks(query, chunks, queryEmbedding, options).slice(0, options.topK ?? 5);
    return scored.map((item) => ({
      chunk: item.chunk,
      score: item.score,
      lexicalScore: item.lexicalScore,
      vectorScore: item.vectorScore,
    }));
  }

  async listSources(): Promise<RagSourceInfo[]> {
    await this.load();
    return [...(this.sources ?? [])].sort((a, b) => b.indexedAt - a.indexedAt);
  }

  async removeSource(sourceId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(['sources', 'chunks'], 'readwrite');
    tx.objectStore('sources').delete(sourceId);
    const index = tx.objectStore('chunks').index('sourceId');
    const keys = await requestToPromise(index.getAllKeys(sourceId));
    for (const key of keys) tx.objectStore('chunks').delete(key);
    await transactionDone(tx);
    this.chunks = null;
    this.sources = null;
  }

  async clear(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(['sources', 'chunks'], 'readwrite');
    tx.objectStore('sources').clear();
    tx.objectStore('chunks').clear();
    await transactionDone(tx);
    this.chunks = null;
    this.sources = null;
  }
}

/** In-memory fallback used by tests and private browsing modes with IndexedDB disabled. */
export class MemoryRagStore implements RagStorePort {
  private sources = new Map<string, RagSourceInfo>();
  private chunks = new Map<string, RagChunk[]>();

  async ingestSource(source: RagSourceInfo, chunks: RagChunk[]): Promise<void> {
    this.sources.set(source.id, source);
    this.chunks.set(source.id, [...chunks]);
  }

  async search(query: string, queryEmbedding: number[] | null, options: RagSearchOptions = {}): Promise<RagHit[]> {
    const all = [...this.chunks.entries()]
      .filter(([id]) => !options.sourceIds?.length || options.sourceIds.includes(id))
      .flatMap(([, chunks]) => chunks);
    return scoreChunks(query, all, queryEmbedding, options)
      .slice(0, options.topK ?? 5)
      .map((item) => ({
        chunk: item.chunk,
        score: item.score,
        lexicalScore: item.lexicalScore,
        vectorScore: item.vectorScore,
      }));
  }

  async listSources(): Promise<RagSourceInfo[]> {
    return [...this.sources.values()];
  }

  async removeSource(sourceId: string): Promise<void> {
    this.sources.delete(sourceId);
    this.chunks.delete(sourceId);
  }

  async clear(): Promise<void> {
    this.sources.clear();
    this.chunks.clear();
  }
}