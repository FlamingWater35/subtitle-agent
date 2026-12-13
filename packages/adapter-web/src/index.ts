import type { PlatformPorts, ToastPort } from '@subtitle-agent/platform-ports';
import { WebFileRegistry } from './filesystem.js';
import { WebFileSystem } from './filesystem.js';
import { WebMediaEngine } from './media.js';
import type { WebRemuxOptions } from './remux.js';
import { WebDocumentReader } from './documents.js';
import { WebRagStore, MemoryRagStore } from './rag.js';
import { WebCryptoSecretStore, MemorySecretStore } from './secrets.js';
import { FetchHttpClient } from './http.js';
import { WebFontRegistry } from './fonts.js';

export interface WebPlatformOptions {
  toast?: ToastPort;
  http?: PlatformPorts['http'];
  /** Optional self-hosted ffmpeg-core directory; defaults to the pinned unpkg build. */
  remux?: WebRemuxOptions;
}

function defaultToast(): ToastPort {
  return {
    show(input) {
      const prefix = input.tone ?? 'info';
      // eslint-disable-next-line no-console
      console[prefix === 'error' ? 'error' : 'log'](`[${prefix}] ${input.title}${input.message ? `: ${input.message}` : ''}`);
    },
  };
}

export function createWebPlatform(options: WebPlatformOptions = {}): PlatformPorts {
  const registry = new WebFileRegistry();
  const files = new WebFileSystem(registry);
  const media = new WebMediaEngine(registry, { remux: options.remux });
  const documents = new WebDocumentReader(registry);
  const rag = typeof indexedDB !== 'undefined' ? new WebRagStore() : new MemoryRagStore();
  const secrets =
    typeof crypto !== 'undefined' && crypto.subtle
      ? new WebCryptoSecretStore()
      : new MemorySecretStore();
  return {
    files,
    media,
    fonts: new WebFontRegistry(),
    documents,
    rag,
    secrets,
    http: options.http ?? new FetchHttpClient(),
    clipboard: {
      async writeText(text: string) {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      },
    },
    toast: options.toast ?? defaultToast(),
    host: {
      kind: 'web',
      platform: typeof navigator !== 'undefined' ? navigator.platform : 'browser',
      version: '0.1.0-web',
      supportsNativeMedia: false,
      supportsBurnIn: false,
      supportsSystemFonts: false,
      supportsVideoExport: false,
    },
  };
}

export * from './filesystem.js';
export * from './media.js';
export * from './remux.js';
export * from './documents.js';
export * from './idb.js';
export * from './rag.js';
export * from './secrets.js';
export * from './http.js';
export * from './fonts.js';
