export interface UpdateCheckResult {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  releaseNotes?: string;
  publishedAt?: string;
  /** False for browsers, portable builds, and formats without an in-place updater. */
  canSelfUpdate: boolean;
}

export interface UpdateDownloadProgress {
  downloadedBytes: number;
  totalBytes: number | null;
}

/**
 * Application update boundary. Implementations check the latest release and, where
 * the build format supports it, stage a signed update for a later restart.
 */
export interface UpdaterPort {
  check(): Promise<UpdateCheckResult>;
  download(onProgress: (progress: UpdateDownloadProgress) => void): Promise<void>;
  installAndRestart(): Promise<void>;
  openReleasePage(url: string): Promise<void>;
}
