import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformPorts } from '@subtitle-agent/platform-ports';
import { clearFontCache, useFontStore } from './fontStore.js';

function platformWith(registerEmbedded = vi.fn(async () => [])): PlatformPorts {
  return {
    fonts: {
      listInstalled: async () => [],
      resolve: async (family: string) => ({
        requested: family,
        resolved: null,
        fallbackUsed: false,
        warning: null,
      }),
      resolveMany: async () => [],
      registerEmbedded,
      bundledFallbackUrl: () => 'data:font/ttf;base64,AA==',
    },
  } as unknown as PlatformPorts;
}

afterEach(() => {
  clearFontCache();
  vi.unstubAllGlobals();
});

describe('font store', () => {
  it('downloads a Google family once and caches the bytes', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(2048), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const register = vi.fn(async () => []);
    const platform = platformWith(register);

    const first = await useFontStore.getState().ensure('Roboto', platform);
    const second = await useFontStore.getState().ensure('Roboto', platform);

    expect(first?.source).toBe('google');
    expect(second).toBe(first);
    expect(first?.bytes.byteLength).toBe(2048);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith([
      { name: 'Roboto.ttf', bytes: expect.any(Uint8Array) },
    ]);
    expect(useFontStore.getState().fonts.Roboto?.family).toBe('Roboto');
  });

  it('does not fetch arbitrary family names', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await useFontStore.getState().ensure('Definitely Not A Font', platformWith());
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('registers attachment fonts for libass without a fetch', () => {
    const bytes = new Uint8Array([0x4f, 0x54, 0x54, 0x4f]);
    useFontStore.getState().addEmbedded('SignFont.otf', bytes);
    useFontStore.getState().addEmbedded('SignFont.otf', bytes);
    expect(useFontStore.getState().fonts.SignFont).toMatchObject({
      family: 'SignFont',
      source: 'embedded',
      bytes,
    });
  });
});
