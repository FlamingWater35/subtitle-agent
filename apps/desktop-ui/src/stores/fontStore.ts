import { create } from 'zustand';
import type { PlatformPorts } from '@subtitle-agent/platform-ports';
import { fetchGoogleFontBytes, googleFontByName } from '../lib/google-fonts.js';

export interface LoadedFont {
  family: string;
  bytes: Uint8Array;
  source: 'google' | 'system' | 'embedded';
}

export const BUNDLED_CJK_FAMILY = 'Noto Sans SC';
export const BUNDLED_KOREAN_FAMILY = 'Noto Sans KR';
const BUNDLED_FONTS = {
  cjk: { family: BUNDLED_CJK_FAMILY, url: '/fonts/noto-sans-sc.otf', fileName: 'Noto Sans SC.otf' },
  korean: { family: BUNDLED_KOREAN_FAMILY, url: '/fonts/noto-sans-kr.otf', fileName: 'Noto Sans KR.otf' },
} as const;
export type BundledFontKind = keyof typeof BUNDLED_FONTS;

interface FontState {
  fonts: Record<string, LoadedFont>;
  loading: Record<string, boolean>;
  errors: Record<string, string>;
  ensure(family: string, platform: PlatformPorts): Promise<LoadedFont | null>;
  ensureBundled(platform: PlatformPorts, kind?: BundledFontKind): Promise<LoadedFont | null>;
  addEmbedded(name: string, bytes: Uint8Array): void;
}

const pending = new Map<string, Promise<LoadedFont | null>>();
const bundledPending = new Map<BundledFontKind, Promise<LoadedFont | null>>();

function installBrowserFont(family: string, bytes: Uint8Array): void {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
  try {
    const face = new FontFace(family, bytes.buffer as ArrayBuffer);
    document.fonts.add(face);
    void face.load().catch(() => undefined);
  } catch {
    // JASSUB still gets the bytes; DOM fallback keeps the browser stack.
  }
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Font download failed with HTTP ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

async function loadFont(family: string, platform: PlatformPorts): Promise<LoadedFont | null> {
  const normalized = family.trim();
  if (!normalized) return null;
  let resolution = null;
  try {
    resolution = await platform.fonts.resolve(normalized);
  } catch {
    // A missing font scanner is not fatal; Google Fonts may still cover the family.
  }

  const resolved = resolution?.resolved;
  if (resolved?.source === 'system' && resolved.url) {
    try {
      const bytes = await fetchBytes(resolved.url);
      return { family: normalized, bytes, source: 'system' };
    } catch {
      // Fall through to Google Fonts or the embedded copy.
    }
  }
  if (resolved?.source === 'embedded' && resolved.url?.startsWith('data:')) {
    try {
      const response = await fetch(resolved.url);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { family: normalized, bytes, source: 'embedded' };
    } catch {
      // Continue with a network font.
    }
  }

  const google = googleFontByName(normalized);
  if (!google) return null;
  const downloaded = await fetchGoogleFontBytes(google);
  try {
    await platform.fonts.registerEmbedded([
      { name: `${normalized}.${downloaded.extension}`, bytes: downloaded.bytes },
    ]);
  } catch {
    // Registration is a cache hint; the bytes are still usable in this session.
  }
  installBrowserFont(normalized, downloaded.bytes);
  return { family: normalized, bytes: downloaded.bytes, source: 'google' };
}

export const useFontStore = create<FontState>((set, get) => ({
  fonts: {},
  loading: {},
  errors: {},
  async ensure(family, platform) {
    const existing = get().fonts[family];
    if (existing) return existing;
    const inFlight = pending.get(family);
    if (inFlight) return inFlight;
    set((state) => ({
      loading: { ...state.loading, [family]: true },
      errors: { ...state.errors, [family]: '' },
    }));
    const promise = loadFont(family, platform)
      .then((font) => {
        if (font) set((state) => ({ fonts: { ...state.fonts, [family]: font } }));
        return font;
      })
      .catch((error) => {
        set((state) => ({
          errors: {
            ...state.errors,
            [family]: error instanceof Error ? error.message : String(error),
          },
        }));
        return null;
      })
      .finally(() => {
        pending.delete(family);
        set((state) => {
          const loading = { ...state.loading };
          delete loading[family];
          return { loading };
        });
      });
    pending.set(family, promise);
    return promise;
  },
  async ensureBundled(platform, kind = 'cjk') {
    const bundled = BUNDLED_FONTS[kind];
    const existing = get().fonts[bundled.family];
    if (existing) return existing;
    const inFlight = bundledPending.get(kind);
    if (inFlight) return inFlight;
    set((state) => ({
      loading: { ...state.loading, [bundled.family]: true },
      errors: { ...state.errors, [bundled.family]: '' },
    }));
    const promise = (async (): Promise<LoadedFont | null> => {
      try {
        const response = await fetch(bundled.url);
        if (!response.ok) throw new Error(`Bundled font failed with HTTP ${response.status}.`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength < 1024) throw new Error('The bundled fallback font was empty or truncated.');
        const font: LoadedFont = { family: bundled.family, bytes, source: 'embedded' };
        installBrowserFont(bundled.family, bytes);
        try {
          await platform.fonts.registerEmbedded([{ name: bundled.fileName, bytes }]);
        } catch {
          // The bundled bytes are usable for this session even if the cache write fails.
        }
        set((state) => ({
          fonts: state.fonts[bundled.family]
            ? state.fonts
            : { ...state.fonts, [bundled.family]: font },
        }));
        return get().fonts[bundled.family] ?? font;
      } catch (error) {
        set((state) => ({
          errors: {
            ...state.errors,
            [bundled.family]: error instanceof Error ? error.message : String(error),
          },
        }));
        return null;
      } finally {
        bundledPending.delete(kind);
        set((state) => {
          const loading = { ...state.loading };
          delete loading[bundled.family];
          return { loading };
        });
      }
    })();
    bundledPending.set(kind, promise);
    return promise;
  },
  addEmbedded(name, bytes) {
    const family = name.replace(/\.(ttf|otf|ttc|woff2?)$/i, '').trim() || name;
    set((state) => {
      if (state.fonts[family]) return state;
      installBrowserFont(family, bytes);
      return {
        fonts: {
          ...state.fonts,
          [family]: { family, bytes, source: 'embedded' },
        },
      };
    });
  },
}));

export function clearFontCache(): void {
  pending.clear();
  bundledPending.clear();
  useFontStore.setState({ fonts: {}, loading: {}, errors: {} });
}
