import catalog from '../data/google-fonts.json';

export interface GoogleFont {
  family: string;
  category: string;
  popularity: number;
  ttfUrl: string | null;
}

export interface GoogleFontBytes {
  bytes: Uint8Array;
  extension: 'ttf' | 'woff2';
  url: string;
}

export const GOOGLE_FONTS: readonly GoogleFont[] = catalog.families as GoogleFont[];

const byName = new Map(GOOGLE_FONTS.map((font) => [font.family.toLowerCase(), font]));

export function googleFontByName(family: string): GoogleFont | undefined {
  return byName.get(family.trim().toLowerCase());
}

export function searchGoogleFonts(query: string, limit = 24): GoogleFont[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return GOOGLE_FONTS.slice(0, limit);
  const starts: GoogleFont[] = [];
  const contains: GoogleFont[] = [];
  for (const font of GOOGLE_FONTS) {
    const name = font.family.toLowerCase();
    if (name.startsWith(needle)) starts.push(font);
    else if (name.includes(needle)) contains.push(font);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit);
}

export function googleFontCssUrl(family: string): string {
  return `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}&display=swap`;
}

function firstFontUrl(css: string): string | null {
  const urls = [...css.matchAll(/url\(([^)]+)\)/g)]
    .map((match) => match[1]?.trim().replace(/^['"]|['"]$/g, ''))
    .filter((value): value is string => Boolean(value));
  return urls.find((url) => url.includes('.woff2')) ?? urls[0] ?? null;
}

async function download(url: string, fetchImpl: typeof fetch): Promise<Uint8Array> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`Font download failed with HTTP ${response.status}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength < 1024) throw new Error('The downloaded font file was empty or truncated.');
  return bytes;
}

/**
 * Downloads a full TTF from google/fonts, which covers every script the family supports.
 * The CSS endpoint is only a fallback for the handful of families without a direct file.
 */
export async function fetchGoogleFontBytes(
  font: GoogleFont,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleFontBytes> {
  const errors: string[] = [];
  if (font.ttfUrl) {
    try {
      return { bytes: await download(font.ttfUrl, fetchImpl), extension: 'ttf', url: font.ttfUrl };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const cssUrl = googleFontCssUrl(font.family);
  try {
    const cssResponse = await fetchImpl(cssUrl);
    if (!cssResponse.ok) throw new Error(`Font CSS failed with HTTP ${cssResponse.status}.`);
    const fontUrl = firstFontUrl(await cssResponse.text());
    if (!fontUrl) throw new Error('Google Fonts did not return a font file URL.');
    return {
      bytes: await download(fontUrl, fetchImpl),
      extension: fontUrl.includes('.woff2') ? 'woff2' : 'ttf',
      url: fontUrl,
    };
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  throw new Error(`Could not download ${font.family}. ${errors.join(' ')}`.trim());
}