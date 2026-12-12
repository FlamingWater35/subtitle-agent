import { describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_FONTS,
  fetchGoogleFontBytes,
  googleFontByName,
  googleFontCssUrl,
  searchGoogleFonts,
} from './google-fonts.js';

describe('Google Fonts catalog', () => {
  it('contains the downloadable families and full TTF URLs', () => {
    expect(GOOGLE_FONTS.length).toBeGreaterThan(1900);
    const roboto = googleFontByName('Roboto');
    expect(roboto?.ttfUrl).toContain('raw.githubusercontent.com/google/fonts');
    expect(googleFontByName('noto sans jp')?.family).toBe('Noto Sans JP');
    expect(googleFontByName('Definitely Not A Font')).toBeUndefined();
  });

  it('searches by prefix before substring and respects limit', () => {
    const results = searchGoogleFonts('inter', 5);
    expect(results[0]?.family.toLowerCase().startsWith('inter')).toBe(true);
    expect(results.length).toBeLessThanOrEqual(5);
  });

  it('builds an encoded CSS fallback URL', () => {
    expect(googleFontCssUrl('Open Sans')).toContain('family=Open+Sans');
  });

  it('downloads TTF bytes through an injected fetch', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(2048), { status: 200 }));
    const font = { family: 'Roboto', category: 'Sans Serif', popularity: 1, ttfUrl: 'https://example.test/roboto.ttf' };
    const result = await fetchGoogleFontBytes(font, fetchImpl as typeof fetch);
    expect(result.extension).toBe('ttf');
    expect(result.bytes.byteLength).toBe(2048);
    expect(fetchImpl).toHaveBeenCalledWith('https://example.test/roboto.ttf');
  });
});