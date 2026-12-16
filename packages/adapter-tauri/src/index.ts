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
import { TauriUpdater } from './updater.js';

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
  const http = new TauriHttpClient();
  return {
    files: new TauriFileSystem(),
    media: new TauriMediaEngine(),
    fonts: new TauriFontRegistry(),
    documents: new TauriDocumentReader(),
    rag: new TauriRagStore(),
    secrets: new TauriSecretStore(),
    http,
    updater: new TauriUpdater(http),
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
      version: '1.2.0',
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
export * from './updater.js';
