import { describe, expect, it } from 'vitest';
import { MemoryRagStore, scoreChunks, tokenize, WebRagStore } from '../src/rag.js';
import { decodeTextBytes } from '../src/filesystem.js';
import { WebCryptoSecretStore } from '../src/secrets.js';
import { FetchHttpClient } from '../src/http.js';
import type { RagChunk } from '@subtitle-agent/platform-ports';

function chunk(id: string, text: string, chapter = 'Chapter 1'): RagChunk {
  return {
    id,
    sourceId: 'src',
    sourceName: 'novel.txt',
    chapterTitle: chapter,
    chunkIndex: 0,
    text,
    tokenEstimate: 10,
  };
}

describe('RAG retrieval', () => {
  it('ranks exact proper nouns above unrelated text', () => {
    const chunks = [
      chunk('a', 'Akira boards the last train at midnight.'),
      chunk('b', 'The station cat sleeps beneath the ticket gate.'),
      chunk('c', 'Mika waits for Akira on Platform 3.'),
    ];
    const hits = scoreChunks('Akira train', chunks, null);
    expect(hits[0]?.chunk.id).not.toBe('b');
    expect(hits[0]?.lexicalScore).toBeGreaterThan(0);
  });

  it('supports CJK queries through character bigrams', () => {
    const tokens = tokenize('終電とアキラ');
    expect(tokens).toContain('終電');
    expect(tokens).toContain('アキ');
    expect(tokens).toContain('キラ');
  });

  it('boosts the chapter hint', () => {
    const chunks = [chunk('a', 'Akira waits.', 'Chapter 1'), chunk('b', 'Akira waits.', 'Chapter 9')];
    const hits = scoreChunks('Akira', chunks, null, { chapterHint: 'Chapter 9' });
    expect(hits[0]?.chunk.id).toBe('b');
  });

  it('works through the in-memory store', async () => {
    const store = new MemoryRagStore();
    await store.ingestSource(
      { id: 'src', name: 'novel.txt', format: 'txt', chunkCount: 2, indexedAt: 1, warnings: [] },
      [chunk('a', 'Akira boards the train.'), chunk('b', 'The cat sleeps.')],
    );
    expect(await store.listSources()).toHaveLength(1);
    const hits = await store.search('Akira', null, { topK: 1 });
    expect(hits[0]?.chunk.id).toBe('a');
    await store.removeSource('src');
    expect(await store.listSources()).toHaveLength(0);
  });

  it('works through IndexedDB', async () => {
    const store = new WebRagStore();
    await store.clear();
    await store.ingestSource(
      { id: 'idb-src', name: 'novel.txt', format: 'txt', chunkCount: 1, indexedAt: 1, warnings: [] },
      [chunk('idb-a', 'Mika waits on the platform.')],
    );
    const sources = await store.listSources();
    expect(sources.some((source) => source.id === 'idb-src')).toBe(true);
    const hits = await store.search('Mika', null);
    expect(hits[0]?.chunk.id).toBe('idb-a');
    await store.clear();
  });
});

describe('text decoding', () => {
  it('detects UTF-8 BOM', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x48, 0x69]);
    expect(decodeTextBytes(bytes)).toMatchObject({ text: 'Hi', encoding: 'UTF-8 (BOM)', hadBom: true });
  });

  it('decodes UTF-16LE', () => {
    const text = 'Hello';
    const bytes = new Uint8Array([0xff, 0xfe, ...Array.from(text).flatMap((char) => [char.charCodeAt(0), 0])]);
    expect(decodeTextBytes(bytes).text).toBe('Hello');
  });

  it('decodes UTF-8 with Japanese text', () => {
    const bytes = new TextEncoder().encode('終電');
    const decoded = decodeTextBytes(bytes);
    expect(decoded.text).toBe('終電');
    expect(decoded.hadBom).toBe(false);
  });
});

describe('WebCrypto secret store', () => {
  it('encrypts, retrieves, and deletes a value', async () => {
    const store = new WebCryptoSecretStore();
    await store.set('provider:test:key', 'sk-secret-123');
    expect(await store.get('provider:test:key')).toBe('sk-secret-123');
    await store.delete('provider:test:key');
    expect(await store.get('provider:test:key')).toBeNull();
  });

  it('does not store plaintext in the record', async () => {
    const store = new WebCryptoSecretStore();
    await store.set('ref', 'plain-value');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('subtitle-agent-secrets');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction('kv', 'readonly');
    const record = await new Promise<unknown>((resolve, reject) => {
      const request = tx.objectStore('kv').get('secret:ref');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(record === undefined || !JSON.stringify(record).includes('plain-value')).toBe(true);
    await store.delete('ref');
  });
});

describe('FetchHttpClient', () => {
  it('returns status, headers, and body', async () => {
    const client = new FetchHttpClient(async () => new Response('hello', { status: 201, headers: { 'x-test': '1' } }));
    const response = await client.request('https://example.test/path');
    expect(response.status).toBe(201);
    expect(response.headers['x-test']).toBe('1');
    expect(await response.text()).toBe('hello');
  });

  it('rejects non-http URLs', async () => {
    const client = new FetchHttpClient(async () => new Response(''));
    await expect(client.request('file:///etc/passwd')).rejects.toThrow('http');
  });
});