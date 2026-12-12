import type { SecretStorePort } from '@subtitle-agent/platform-ports';
import { hasIndexedDb, openDatabase, requestToPromise, transactionDone } from './idb.js';

const DB_NAME = 'subtitle-agent-secrets';
const DB_VERSION = 1;
const STORE = 'kv';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Browser secret vault. The AES-GCM key is non-exportable and stored as a CryptoKey in
 * IndexedDB; ciphertext never leaves the origin. This is not a hardware keystore, so a
 * same-origin XSS bug can still decrypt values — the desktop host uses the OS keyring.
 */
export class WebCryptoSecretStore implements SecretStorePort {
  readonly backend: 'webcrypto' | 'memory';
  private readonly memory = new Map<string, string>();
  private dbPromise: Promise<IDBDatabase> | null = null;
  private keyPromise: Promise<CryptoKey> | null = null;

  constructor(private readonly allowMemoryFallback = true) {
    this.backend =
      typeof crypto !== 'undefined' && crypto.subtle && hasIndexedDb() ? 'webcrypto' : 'memory';
  }

  async isAvailable(): Promise<boolean> {
    return this.backend === 'webcrypto' || this.allowMemoryFallback;
  }

  private open(): Promise<IDBDatabase> {
    this.dbPromise ??= openDatabase(DB_NAME, DB_VERSION, (db) => {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    });
    return this.dbPromise;
  }

  private async getKey(): Promise<CryptoKey> {
    if (this.backend === 'memory') throw new Error('WebCrypto is unavailable.');
    this.keyPromise ??= (async () => {
      const db = await this.open();
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const existing = (await requestToPromise(store.get('master-key') as IDBRequest<CryptoKey | undefined>)) ?? null;
      if (existing) {
        await transactionDone(tx);
        return existing;
      }
      const key = await crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );
      store.put(key, 'master-key');
      await transactionDone(tx);
      return key;
    })();
    return this.keyPromise;
  }

  private async getRecord(ref: string): Promise<string | null> {
    if (this.backend === 'memory') return this.memory.get(ref) ?? null;
    try {
      const db = await this.open();
      const tx = db.transaction(STORE, 'readonly');
      const record = await requestToPromise(
        tx.objectStore(STORE).get(`secret:${ref}`) as IDBRequest<{ iv: string; data: string } | undefined>,
      );
      await transactionDone(tx);
      return record ? `${record.iv}:${record.data}` : null;
    } catch {
      return this.memory.get(ref) ?? null;
    }
  }

  async get(ref: string): Promise<string | null> {
    const record = await this.getRecord(ref);
    if (!record) return this.memory.get(ref) ?? null;
    if (this.backend === 'memory') return record;
    try {
      const [iv, data] = record.split(':');
      if (!iv || !data) return null;
      const key = await this.getKey();
      const plaintext = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(iv) as BufferSource },
        key,
        base64ToBytes(data) as BufferSource,
      );
      return new TextDecoder().decode(plaintext);
    } catch {
      return this.memory.get(ref) ?? null;
    }
  }

  async set(ref: string, value: string): Promise<void> {
    if (this.backend === 'memory') {
      this.memory.set(ref, value);
      return;
    }
    try {
      const key = await this.getKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        new TextEncoder().encode(value),
      );
      const db = await this.open();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(
        { iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(ciphertext)) },
        `secret:${ref}`,
      );
      await transactionDone(tx);
    } catch {
      this.memory.set(ref, value);
    }
  }

  async delete(ref: string): Promise<void> {
    this.memory.delete(ref);
    if (this.backend === 'memory') return;
    try {
      const db = await this.open();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(`secret:${ref}`);
      await transactionDone(tx);
    } catch {
      // best effort
    }
  }
}

export class MemorySecretStore implements SecretStorePort {
  readonly backend = 'memory' as const;
  private readonly values = new Map<string, string>();

  async get(ref: string): Promise<string | null> {
    return this.values.get(ref) ?? null;
  }

  async set(ref: string, value: string): Promise<void> {
    this.values.set(ref, value);
  }

  async delete(ref: string): Promise<void> {
    this.values.delete(ref);
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }
}