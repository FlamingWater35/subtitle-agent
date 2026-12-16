import { describe, expect, it, vi } from 'vitest';
import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import {
  fetchLatestRelease,
  isNewerVersion,
  normalizeVersion,
  WebUpdater,
} from './updater.js';

function responseWith(body: unknown, status = 200) {
  return {
    status,
    headers: {},
    body: null,
    text: async () => JSON.stringify(body),
    json: async <T>() => body as T,
  };
}

function fakeHttp(response: ReturnType<typeof responseWith>): HttpClientPort {
  return {
    request: vi.fn(async () => response),
  } as unknown as HttpClientPort;
}

describe('release version checks', () => {
  it('normalizes tags and compares semantic versions numerically', () => {
    expect(normalizeVersion('v1.2.10')).toBe('1.2.10');
    expect(normalizeVersion('1.2.0-web')).toBe('1.2.0');
    expect(normalizeVersion('latest')).toBeNull();
    expect(isNewerVersion('1.2.10', '1.2.9')).toBe(true);
    expect(isNewerVersion('1.2.0', '1.2.0-web')).toBe(false);
    expect(isNewerVersion('1.1.9', '1.2.0')).toBe(false);
    expect(isNewerVersion('not-a-version', '1.2.0')).toBe(false);
  });

  it('reports a newer GitHub release without offering self-update', async () => {
    const http = fakeHttp(
      responseWith({
        tag_name: 'v1.3.0',
        html_url: 'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v1.3.0',
        body: 'Release notes',
        published_at: '2026-12-17T00:00:00Z',
      }),
    );
    const result = await fetchLatestRelease(http, '1.2.0-web');
    expect(result).toMatchObject({
      available: true,
      currentVersion: '1.2.0-web',
      latestVersion: '1.3.0',
      canSelfUpdate: false,
      releaseNotes: 'Release notes',
    });
    expect(result.releaseUrl).toContain('/releases/tag/v1.3.0');
  });

  it('treats a missing release as up to date', async () => {
    const result = await fetchLatestRelease(fakeHttp(responseWith({}, 404)), '1.2.0');
    expect(result.available).toBe(false);
    expect(result.latestVersion).toBe('1.2.0');
  });

  it('surfaces rate limits and malformed releases', async () => {
    await expect(fetchLatestRelease(fakeHttp(responseWith({}, 403)), '1.2.0')).rejects.toThrow(
      /rate-limited/i,
    );
    await expect(
      fetchLatestRelease(fakeHttp(responseWith({ tag_name: 'nightly' })), '1.2.0'),
    ).rejects.toThrow(/readable version tag/i);
  });
});

describe('WebUpdater', () => {
  it('never claims to self-update in the browser', async () => {
    const updater = new WebUpdater(
      fakeHttp(responseWith({ tag_name: 'v9.0.0', html_url: 'https://github.com/x' })),
      '1.2.0-web',
    );
    const result = await updater.check();
    expect(result.canSelfUpdate).toBe(false);
    await expect(updater.download()).rejects.toThrow(/not available/i);
    await expect(updater.installAndRestart()).rejects.toThrow(/not available/i);
  });

  it('only opens Subtitle Agent release pages', async () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    const updater = new WebUpdater(fakeHttp(responseWith({})), '1.2.0-web');
    await expect(updater.openReleasePage('https://example.com')).rejects.toThrow(/release pages/i);
    await updater.openReleasePage(
      'https://github.com/FlamingWater35/subtitle-agent/releases/latest',
    );
    expect(open).toHaveBeenCalledWith(
      'https://github.com/FlamingWater35/subtitle-agent/releases/latest',
      '_blank',
      'noopener,noreferrer',
    );
    vi.unstubAllGlobals();
  });
});
