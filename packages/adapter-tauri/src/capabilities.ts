import { invoke } from '@tauri-apps/api/core';
import type {
  DocumentReaderPort,
  ExtractedDocument,
  FileRef,
  FontAsset,
  FontRegistryPort,
  FontResolution,
  RagChunk,
  RagHit,
  RagSearchOptions,
  RagSourceInfo,
  RagStorePort,
  SecretStorePort,
} from '@subtitle-agent/platform-ports';

export class TauriDocumentReader implements DocumentReaderPort {
  async extract(file: FileRef): Promise<ExtractedDocument> {
    return invoke<ExtractedDocument>('extract_document', { ref: file.ref });
  }
}

export class TauriRagStore implements RagStorePort {
  async ingestSource(source: RagSourceInfo, chunks: RagChunk[]): Promise<void> {
    await invoke('rag_ingest', { source, chunks });
  }

  async search(query: string, queryEmbedding: number[] | null, options: RagSearchOptions = {}): Promise<RagHit[]> {
    return invoke<RagHit[]>('rag_search', {
      query,
      queryEmbedding,
      topK: options.topK ?? 5,
      chapterHint: options.chapterHint ?? null,
      sourceIds: options.sourceIds ?? [],
    });
  }

  async listSources(): Promise<RagSourceInfo[]> {
    return invoke<RagSourceInfo[]>('rag_list_sources');
  }

  async removeSource(sourceId: string): Promise<void> {
    await invoke('rag_remove_source', { sourceId });
  }

  async clear(): Promise<void> {
    await invoke('rag_clear');
  }
}

export class TauriFontRegistry implements FontRegistryPort {
  async listInstalled(): Promise<Array<{ family: string; styles: string[] }>> {
    return invoke<Array<{ family: string; styles: string[] }>>('list_system_fonts');
  }

  async resolve(family: string): Promise<FontResolution> {
    return invoke<FontResolution>('resolve_font', { family });
  }

  async resolveMany(families: string[]): Promise<FontResolution[]> {
    return invoke<FontResolution[]>('resolve_fonts', { families });
  }

  async registerEmbedded(fonts: Array<{ name: string; bytes: Uint8Array }>): Promise<FontAsset[]> {
    return invoke<FontAsset[]>('register_embedded_fonts', {
      fonts: fonts.map((font) => ({ name: font.name, bytes: Array.from(font.bytes) })),
    });
  }

  bundledFallbackUrl(): string {
    return 'asset://localhost/fonts/noto-sans-fallback.woff2';
  }
}

export class TauriSecretStore implements SecretStorePort {
  readonly backend = 'keyring' as const;

  async get(ref: string): Promise<string | null> {
    return invoke<string | null>('secret_get', { ref });
  }

  async set(ref: string, value: string): Promise<void> {
    await invoke('secret_set', { ref, value });
  }

  async delete(ref: string): Promise<void> {
    await invoke('secret_delete', { ref });
  }

  async isAvailable(): Promise<boolean> {
    return invoke<boolean>('secret_available');
  }
}