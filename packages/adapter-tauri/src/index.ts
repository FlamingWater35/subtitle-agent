import type { PlatformPorts, ToastPort } from '@subtitle-agent/platform-ports';
import { TauriFileSystem } from './filesystem.js';
import { TauriMediaEngine } from './media.js';
import {
  TauriDocumentReader,
  TauriFontRegistry,
  TauriRagStore,
  TauriSecretStore,
} from './capabilities.js';
import { TauriHttpClient } from './http.js';

export interface TauriPlatformOptions {
  toast?: ToastPort;
}

function defaultToast(): ToastPort {
  return {
    show(input) {
      // eslint-disable-next-line no-console
      console[input.tone === 'error' ? 'error' : 'log'](
        `[${input.tone ?? 'info'}] ${input.title}${input.message ? `: ${input.message}` : ''}`,
      );
    },
  };
}

export function createTauriPlatform(options: TauriPlatformOptions = {}): PlatformPorts {
  return {
    files: new TauriFileSystem(),
    media: new TauriMediaEngine(),
    fonts: new TauriFontRegistry(),
    documents: new TauriDocumentReader(),
    rag: new TauriRagStore(),
    secrets: new TauriSecretStore(),
    http: new TauriHttpClient(),
    clipboard: {
      async writeText(text: string) {
        await navigator.clipboard.writeText(text);
      },
    },
    toast: options.toast ?? defaultToast(),
    host: {
      kind: 'tauri',
      platform: navigator.userAgent.includes('Windows')
        ? 'windows'
        : navigator.userAgent.includes('Linux')
          ? 'linux'
          : 'desktop',
      version: '0.1.0',
      supportsNativeMedia: true,
      supportsBurnIn: true,
      supportsSystemFonts: true,
      supportsVideoExport: true,
    },
  };
}

export * from './filesystem.js';
export * from './media.js';
export * from './capabilities.js';
export * from './http.js';
