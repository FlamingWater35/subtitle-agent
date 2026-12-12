export interface FontAsset {
  family: string;
  style: string;
  /** data: URL or loopback URL that JASSUB can register. */
  url: string;
  source: 'system' | 'embedded' | 'bundled';
  path?: string;
}

export interface FontResolution {
  requested: string;
  resolved: FontAsset | null;
  fallbackUsed: boolean;
  warning: string | null;
}

export interface FontRegistryPort {
  listInstalled(): Promise<Array<{ family: string; styles: string[] }>>;
  resolve(family: string, options?: { bold?: boolean; italic?: boolean }): Promise<FontResolution>;
  resolveMany(families: string[]): Promise<FontResolution[]>;
  /** Registers embedded MKV/ASS attachments for the current project. */
  registerEmbedded(fonts: Array<{ name: string; bytes: Uint8Array }>): Promise<FontAsset[]>;
  bundledFallbackUrl(): string;
}