import type {
  FontAsset,
  FontRegistryPort,
  FontResolution,
} from '@subtitle-agent/platform-ports';

const COMMON_FAMILIES = [
  'Arial',
  'Georgia',
  'Times New Roman',
  'Courier New',
  'Verdana',
  'Trebuchet MS',
  'Inter',
  'JetBrains Mono',
  'Noto Sans',
  'Noto Sans CJK JP',
  'Noto Sans CJK SC',
  'Yu Gothic',
  'Meiryo',
  'Malgun Gothic',
];

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * The browser cannot enumerate OS fonts (deliberately). Canvas and JASSUB share the
 * same browser font stack, so common families resolve to a bundled fallback and the UI
 * labels the substitution. Desktop uses fontdb for real family matching.
 */
export class WebFontRegistry implements FontRegistryPort {
  private embedded: FontAsset[] = [];

  async listInstalled(): Promise<Array<{ family: string; styles: string[] }>> {
    return COMMON_FAMILIES.map((family) => ({ family, styles: ['Regular', 'Bold', 'Italic'] }));
  }

  async resolve(family: string): Promise<FontResolution> {
    const normalized = family.trim();
    const exists = COMMON_FAMILIES.some((candidate) => candidate.toLowerCase() === normalized.toLowerCase());
    if (exists) {
      return { requested: family, resolved: null, fallbackUsed: false, warning: null };
    }
    const embeddedMatch = this.embedded.find(
      (font) => font.family.toLowerCase() === normalized.toLowerCase(),
    );
    if (embeddedMatch) {
      return { requested: family, resolved: embeddedMatch, fallbackUsed: false, warning: null };
    }
    return {
      requested: family,
      resolved: {
        family: 'Noto Sans',
        style: 'Regular',
        url: this.bundledFallbackUrl(),
        source: 'bundled',
      },
      fallbackUsed: true,
      warning: `"${family}" is not available in the browser; Noto Sans fallback will be used.`,
    };
  }

  async resolveMany(families: string[]): Promise<FontResolution[]> {
    return Promise.all(families.map((family) => this.resolve(family)));
  }

  async registerEmbedded(fonts: Array<{ name: string; bytes: Uint8Array }>): Promise<FontAsset[]> {
    const assets = fonts.map((font) => {
      const family = font.name.replace(/\.(ttf|otf|woff2?)$/i, '');
      const mime = /\.woff2$/i.test(font.name) ? 'font/woff2' : /\.woff$/i.test(font.name) ? 'font/woff' : 'font/ttf';
      return {
        family,
        style: 'Regular',
        url: bytesToDataUrl(font.bytes, mime),
        source: 'embedded' as const,
      };
    });
    this.embedded = [...this.embedded, ...assets];
    return assets;
  }

  bundledFallbackUrl(): string {
    return '/fonts/noto-sans-fallback.woff2';
  }
}
