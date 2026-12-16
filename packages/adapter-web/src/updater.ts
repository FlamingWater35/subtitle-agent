import type {
  HttpClientPort,
  UpdateCheckResult,
  UpdaterPort,
} from '@subtitle-agent/platform-ports';

export const RELEASE_REPOSITORY = 'FlamingWater35/subtitle-agent';
export const LATEST_RELEASE_API = `https://api.github.com/repos/${RELEASE_REPOSITORY}/releases/latest`;
export const LATEST_RELEASE_URL = `https://github.com/${RELEASE_REPOSITORY}/releases/latest`;

interface GitHubLatestRelease {
  tag_name?: unknown;
  html_url?: unknown;
  body?: unknown;
  published_at?: unknown;
}

export function parseVersion(value: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function normalizeVersion(value: string): string | null {
  const parsed = parseVersion(value);
  return parsed ? parsed.join('.') : null;
}

export function isNewerVersion(latest: string, current: string): boolean {
  const next = parseVersion(latest);
  const running = parseVersion(current);
  if (!next || !running) return false;
  for (let index = 0; index < 3; index += 1) {
    if (next[index] !== running[index]) return next[index] > running[index];
  }
  return false;
}

/**
 * Reads the latest public release. Used by builds that cannot update in place so they
 * can still tell the user when a newer release exists.
 */
export async function fetchLatestRelease(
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
  if (!latestVersion) {
    throw new Error('The latest release has no readable version tag.');
  }
  const releaseUrl =
    typeof release.html_url === 'string' && release.html_url.startsWith('https://github.com/')
      ? release.html_url
      : `https://github.com/${RELEASE_REPOSITORY}/releases/tag/${encodeURIComponent(tag)}`;
  return {
    available: isNewerVersion(latestVersion, running),
    currentVersion,
    latestVersion,
    releaseUrl,
    releaseNotes: typeof release.body === 'string' ? release.body : undefined,
    publishedAt: typeof release.published_at === 'string' ? release.published_at : undefined,
    canSelfUpdate: false,
  };
}

export class WebUpdater implements UpdaterPort {
  constructor(
    private readonly http: HttpClientPort,
    private readonly currentVersion: string,
  ) {}

  async check(): Promise<UpdateCheckResult> {
    return fetchLatestRelease(this.http, this.currentVersion);
  }

  async download(): Promise<void> {
    throw new Error('Automatic updates are not available in the browser build.');
  }

  async installAndRestart(): Promise<void> {
    throw new Error('Automatic updates are not available in the browser build.');
  }

  async openReleasePage(url: string): Promise<void> {
    if (!url.startsWith(`https://github.com/${RELEASE_REPOSITORY}/releases`)) {
      throw new Error('Only Subtitle Agent release pages can be opened.');
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
