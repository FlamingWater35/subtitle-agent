import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlatformPorts, UpdaterPort } from '@subtitle-agent/platform-ports';
import { useProjectStore } from './projectStore.js';
import { useUpdaterStore } from './updaterStore.js';

function updaterWith(overrides: Partial<UpdaterPort> = {}): UpdaterPort {
  return {
    check: vi.fn(async () => ({
      available: false,
      currentVersion: '1.2.0',
      latestVersion: '1.2.0',
      releaseUrl: 'https://github.com/FlamingWater35/subtitle-agent/releases/latest',
      canSelfUpdate: true,
    })),
    download: vi.fn(async () => undefined),
    installAndRestart: vi.fn(async () => undefined),
    openReleasePage: vi.fn(async () => undefined),
    ...overrides,
  };
}

function usePlatformWith(updater: UpdaterPort): void {
  useProjectStore.setState({
    platform: { updater, host: { version: '1.2.0' } } as unknown as PlatformPorts,
  });
}

function reset(): void {
  useProjectStore.setState({ platform: null });
  useUpdaterStore.setState({
    phase: 'idle',
    initialized: false,
    currentVersion: '',
    update: null,
    canSelfUpdate: false,
    progress: null,
    percent: null,
    error: null,
    showRestartPrompt: false,
    checkedAt: null,
  });
}

describe('updater store', () => {
  beforeEach(reset);

  it('checks automatically and surfaces a newer release', async () => {
    const updater = updaterWith({
      check: vi.fn(async () => ({
        available: true,
        currentVersion: '1.2.0',
        latestVersion: '1.3.0',
        releaseUrl: 'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v1.3.0',
        canSelfUpdate: true,
      })),
    });
    usePlatformWith(updater);
    await useUpdaterStore.getState().initialize();
    const state = useUpdaterStore.getState();
    expect(state.phase).toBe('available');
    expect(state.update?.latestVersion).toBe('1.3.0');
    expect(state.canSelfUpdate).toBe(true);
    await useUpdaterStore.getState().initialize();
    expect(updater.check).toHaveBeenCalledTimes(1);
  });

  it('tracks download progress, asks to restart, and installs on confirmation', async () => {
    let finishDownload!: () => void;
    const downloadFinished = new Promise<void>((resolve) => {
      finishDownload = resolve;
    });
    const installAndRestart = vi.fn(async () => undefined);
    const updater = updaterWith({
      check: vi.fn(async () => ({
        available: true,
        currentVersion: '1.2.0',
        latestVersion: '1.3.0',
        releaseUrl: 'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v1.3.0',
        canSelfUpdate: true,
      })),
      download: vi.fn(
        (onProgress) => {
          onProgress({ downloadedBytes: 50, totalBytes: 100 });
          return downloadFinished;
        },
      ),
      installAndRestart,
    });
    usePlatformWith(updater);
    await useUpdaterStore.getState().check();
    const download = useUpdaterStore.getState().download();
    expect(useUpdaterStore.getState().phase).toBe('downloading');
    expect(useUpdaterStore.getState().percent).toBe(50);
    expect(useUpdaterStore.getState().progress).toEqual({ downloadedBytes: 50, totalBytes: 100 });
    finishDownload();
    await download;
    expect(useUpdaterStore.getState().phase).toBe('ready');
    expect(useUpdaterStore.getState().showRestartPrompt).toBe(true);
    useUpdaterStore.getState().deferRestart();
    expect(useUpdaterStore.getState().showRestartPrompt).toBe(false);
    await useUpdaterStore.getState().installAndRestart();
    expect(installAndRestart).toHaveBeenCalledTimes(1);
    expect(useUpdaterStore.getState().phase).toBe('installing');
  });

  it('links to the release when the build cannot self-update', async () => {
    const openReleasePage = vi.fn(async () => undefined);
    const download = vi.fn(async () => undefined);
    const updater = updaterWith({
      check: vi.fn(async () => ({
        available: true,
        currentVersion: '1.2.0-web',
        latestVersion: '1.3.0',
        releaseUrl: 'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v1.3.0',
        canSelfUpdate: false,
      })),
      download,
      openReleasePage,
    });
    usePlatformWith(updater);
    await useUpdaterStore.getState().check();
    await useUpdaterStore.getState().download();
    expect(download).not.toHaveBeenCalled();
    await useUpdaterStore.getState().openRelease();
    expect(openReleasePage).toHaveBeenCalledWith(
      'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v1.3.0',
    );
  });

  it('reports check failures without throwing', async () => {
    usePlatformWith(
      updaterWith({
        check: vi.fn(async () => {
          throw new Error('GitHub rate-limited the release check.');
        }),
      }),
    );
    await useUpdaterStore.getState().check();
    expect(useUpdaterStore.getState().phase).toBe('error');
    expect(useUpdaterStore.getState().error).toMatch(/rate-limited/i);
  });
});
