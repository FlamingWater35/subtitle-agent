export type Unsubscribe = () => void;

export interface ToastPort {
  show(input: {
    title: string;
    message?: string;
    tone?: 'info' | 'success' | 'warning' | 'error';
    actionLabel?: string;
    onAction?: () => void;
  }): void;
}

export interface ClipboardPort {
  writeText(text: string): Promise<void>;
}

export interface PlatformPorts {
  files: import('./filesystem.port.js').FileSystemPort;
  media: import('./media-engine.port.js').MediaEnginePort;
  fonts: import('./font-registry.port.js').FontRegistryPort;
  documents: import('./rag-store.port.js').DocumentReaderPort;
  rag: import('./rag-store.port.js').RagStorePort;
  secrets: import('./secret-store.port.js').SecretStorePort;
  http: import('./http-client.port.js').HttpClientPort;
  updater: import('./updater.port.js').UpdaterPort;
  clipboard: ClipboardPort;
  toast: ToastPort;
  host: {
    kind: 'tauri' | 'web';
    platform: string;
    version: string;
    supportsNativeMedia: boolean;
    supportsBurnIn: boolean;
    supportsSystemFonts: boolean;
    /** True when the host can mux a new video file with embedded subtitles. */
    supportsVideoExport: boolean;
  };
}
