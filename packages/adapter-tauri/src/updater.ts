import { invoke } from '@tauri-apps/api/core';
import type {
  HttpClientPort,
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdaterPort,
} from '@subtitle-agent/platform-ports';

const RELEASE_REPOSITORY = 'FlamingWater35/subtitle-agent';
const LATEST_RELEASE_API = `https://api.github.com/repos/${RELEASE_REPOSITORY}/releases/latest`;
const LATEST_RELEASE_URL = `https://github.com/${RELEASE_REPOSITORY}/releases/latest`;

interface AppUpdateSupport {
  currentVersion: string;
  canSelfUpdate: boolean;
  portable: boolean;
  platform: string;
}

interface PendingUpdate {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  download(onEvent?: (event: DownloadEvent) => void): Promise<void>;
  install(options?: { restartAfterInstall?: boolean }): Promise<void>;
  close(): Promise<void>;
}

type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };

interface GitHubLatestRelease {
  tag_name?: unknown;
  html_url?: unknown;
  body?: unknown;
  published_at?: unknown;
}

function parseVersion(value: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function normalizeVersion(value: string): string | null {
  const parsed = parseVersion(value);
  return parsed ? parsed.join('.') : null;
}

function isNewerVersion(latest: string, current: string): boolean {
  const next = parseVersion(latest);
  const running = parseVersion(current);
  if (!next || !running) return false;
  for (let index = 0; index < 3; index += 1) {
    if (next[index] !== running[index]) return next[index] > running[index];
  }
  return false;
}

async function checkGitHubRelease(
  http: HttpClientPort,
  currentVersion: string,
): Promise<UpdateCheckResult> {
  const response = await http.request(LATEST_RELEASE_API, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    timeoutMs: 20_000,
  });
  const running = normalizeVersion(currentVersion) ?? currentVersion;
  if (response.status === 404) {
    return {
      available: false,
      currentVersion,
      latestVersion: running,
      releaseUrl: LATEST_RELEASE_URL,
      canSelfUpdate: false,
    };
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      response.status === 403
        ? 'GitHub rate-limited the release check. Try again later.'
        : `GitHub returned ${response.status} while checking for updates.`,
    );
  }
  const release = await response.json<GitHubLatestRelease>();
  const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
  const latestVersion = normalizeVersion(tag);
  if (!latestVersion) throw new Error('The latest release has no readable version tag.');
  return {
    available: isNewerVersion(latestVersion, running),
    currentVersion,
    latestVersion,
    releaseUrl:
      typeof release.html_url === 'string' && release.html_url.startsWith('https://github.com/')
        ? release.html_url
        : `https://github.com/${RELEASE_REPOSITORY}/releases/tag/${encodeURIComponent(tag)}`,
    releaseNotes: typeof release.body === 'string' ? release.body : undefined,
    publishedAt: typeof release.published_at === 'string' ? release.published_at : undefined,
    canSelfUpdate: false,
  };
}

/**
 * Desktop updater. Installed NSIS builds and Linux AppImages update in place through
 * Tauri's signed updater; portable, deb/rpm, dev, and browser builds fall back to a
 * link to the latest release.
 */
export class TauriUpdater implements UpdaterPort {
  private pending: PendingUpdate | null = null;
  private downloaded = false;
  private platform: string | null = null;

  constructor(private readonly http: HttpClientPort) {}

  async check(): Promise<UpdateCheckResult> {
    const support = await invoke<AppUpdateSupport>('app_update_support');
    this.platform = support.platform;
    if (!support.canSelfUpdate) {
      return checkGitHubRelease(this.http, support.currentVersion);
    }

    const { check } = await import('@tauri-apps/plugin-updater');
    if (this.pending) {
      await this.pending.close().catch(() => undefined);
      this.pending = null;
    }
    this.downloaded = false;
    const update = await check({ timeout: 30_000 });
    if (!update) {
      return {
        available: false,
        currentVersion: support.currentVersion,
        latestVersion: support.currentVersion,
        releaseUrl: LATEST_RELEASE_URL,
        canSelfUpdate: true,
      };
    }
    this.pending = update;
    return {
      available: true,
      currentVersion: update.currentVersion,
      latestVersion: update.version,
      releaseUrl: `https://github.com/${RELEASE_REPOSITORY}/releases/tag/v${update.version}`,
      releaseNotes: update.body,
      publishedAt: update.date,
      canSelfUpdate: true,
    };
  }

  async download(onProgress: (progress: UpdateDownloadProgress) => void): Promise<void> {
    if (!this.pending) {
      throw new Error('Check for updates before downloading one.');
    }
    let downloadedBytes = 0;
    let totalBytes: number | null = null;
    onProgress({ downloadedBytes, totalBytes });
    await this.pending.download((event) => {
      if (event.event === 'Started') {
        totalBytes = event.data.contentLength ?? null;
        onProgress({ downloadedBytes, totalBytes });
      } else if (event.event === 'Progress') {
        downloadedBytes += event.data.chunkLength;
        onProgress({ downloadedBytes, totalBytes });
      } else {
        if (totalBytes !== null) downloadedBytes = Math.max(downloadedBytes, totalBytes);
        onProgress({ downloadedBytes, totalBytes });
      }
    });
    this.downloaded = true;
  }

  async installAndRestart(): Promise<void> {
    if (!this.pending || !this.downloaded) {
      throw new Error('Download the update before installing it.');
    }
    await this.pending.install({ restartAfterInstall: true });
    if (this.platform !== 'windows') {
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    }
  }

  async openReleasePage(url: string): Promise<void> {
    await invoke('open_release_page', { url });
  }
}
