import {
  AlertTriangle,
  Check,
  Download,
  ExternalLink,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { UpdateDownloadProgress } from '@subtitle-agent/platform-ports';
import { useUpdaterStore, type AvailableUpdate, type UpdaterPhase } from '../../stores/updaterStore.js';

export interface UpdaterPanelProps {
  phase: UpdaterPhase;
  currentVersion: string;
  update: AvailableUpdate | null;
  canSelfUpdate: boolean;
  progress: UpdateDownloadProgress | null;
  percent: number | null;
  error: string | null;
  showRestartPrompt: boolean;
  checkedAt: number | null;
  onCheck(): void;
  onDownload(): void;
  onInstall(): void;
  onDeferRestart(): void;
  onOpenRelease(): void;
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 MB';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)} GB`;
  return `${(value / 1_000_000).toFixed(1)} MB`;
}

export function UpdaterPanel({
  phase,
  currentVersion,
  update,
  canSelfUpdate,
  progress,
  percent,
  error,
  showRestartPrompt,
  checkedAt,
  onCheck,
  onDownload,
  onInstall,
  onDeferRestart,
  onOpenRelease,
}: UpdaterPanelProps) {
  const checkLabel = checkedAt ? 'Check again' : 'Check for updates';
  const downloaded = progress?.downloadedBytes ?? 0;
  const total = progress?.totalBytes ?? null;

  return (
    <section className="form-section update-section" data-testid="updater-section">
      <div className="form-section__title">
        <HardDriveDownload /> App updates
        <span className="form-section__hint">
          {currentVersion ? `v${currentVersion}` : 'desktop'}
        </span>
      </div>

      {phase === 'checking' ? (
        <div className="status-line" aria-live="polite">
          <Loader2 className="spin" /> Checking for updates…
        </div>
      ) : null}

      {phase === 'idle' ? (
        <div className="line-form__row">
          <span className="faint" style={{ fontSize: '0.625rem' }}>
            Check GitHub for a newer release.
          </span>
          <button type="button" className="btn btn--sm" onClick={onCheck}>
            <RefreshCw /> {checkLabel}
          </button>
        </div>
      ) : null}

      {phase === 'up-to-date' ? (
        <div className="line-form__row">
          <span className="status-line status-line--ok">
            <Check /> Subtitle Agent {currentVersion || ''} is up to date.
          </span>
          <button type="button" className="btn btn--sm" onClick={onCheck}>
            <RefreshCw /> {checkLabel}
          </button>
        </div>
      ) : null}

      {phase === 'available' && update ? (
        <div className="update-card">
          <div className="update-card__head">
            <span className="update-card__title">Version {update.latestVersion} is available</span>
            <span className="update-card__meta">You&apos;re on {currentVersion}</span>
          </div>
          <div className="update-card__actions">
            {canSelfUpdate ? (
              <button type="button" className="btn btn--primary" onClick={onDownload}>
                <Download /> Update to {update.latestVersion}
              </button>
            ) : (
              <button type="button" className="btn btn--primary" onClick={onOpenRelease}>
                <ExternalLink /> View release
              </button>
            )}
            <button type="button" className="btn btn--quiet btn--sm" onClick={onCheck}>
              <RefreshCw /> {checkLabel}
            </button>
          </div>
          <div className="faint" style={{ fontSize: '0.5938rem' }}>
            {canSelfUpdate
              ? 'The signed update downloads in the background. You choose when to restart and install it.'
              : 'Automatic updates are not available for this build. Open the latest release to download the installer or portable archive.'}
          </div>
        </div>
      ) : null}

      {phase === 'downloading' ? (
        <div className="update-card" aria-live="polite">
          <div className="update-card__head">
            <span className="update-card__title">
              Downloading Subtitle Agent {update?.latestVersion ?? ''}…
            </span>
            <span className="update-card__meta">{percent !== null ? `${percent}%` : ''}</span>
          </div>
          <div
            className={`update-progress${percent === null ? ' update-progress--indeterminate' : ''}`}
            role="progressbar"
            aria-label="Update download progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
          >
            <div
              className="update-progress__bar"
              style={percent === null ? undefined : { width: `${percent}%` }}
            />
          </div>
          <div className="update-card__meta">
            {formatBytes(downloaded)}
            {total ? ` of ${formatBytes(total)}` : ''}
            {percent !== null ? ` · ${percent}%` : ' · Starting download'}
          </div>
        </div>
      ) : null}

      {phase === 'ready' ? (
        showRestartPrompt ? (
          <div className="update-restart" role="alert">
            <div className="update-restart__title">Restart to finish updating?</div>
            <div className="update-restart__text">
              Subtitle Agent {update?.latestVersion ?? ''} is downloaded. Restart to install it and
              relaunch.
            </div>
            <div className="update-restart__actions">
              <button type="button" className="btn btn--primary" onClick={onInstall}>
                <RotateCcw /> Restart now
              </button>
              <button type="button" className="btn btn--quiet" onClick={onDeferRestart}>
                Later
              </button>
            </div>
          </div>
        ) : (
          <div className="line-form__row">
            <span className="status-line status-line--ok">
              <Check /> Update {update?.latestVersion ?? ''} is downloaded.
            </span>
            <button type="button" className="btn btn--primary btn--sm" onClick={onInstall}>
              <RotateCcw /> Restart to update
            </button>
          </div>
        )
      ) : null}

      {phase === 'installing' ? (
        <div className="status-line" aria-live="polite">
          <Loader2 className="spin" /> Installing update and restarting…
        </div>
      ) : null}

      {phase === 'error' ? (
        <div className="form-note form-note--warn" role="alert">
          <AlertTriangle />
          <span>{error ?? 'The update could not be checked.'}</span>
        </div>
      ) : null}

      {phase === 'error' && update && canSelfUpdate ? (
        <div className="line-form__row" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn--primary btn--sm" onClick={onDownload}>
            <Download /> Try update again
          </button>
          <button type="button" className="btn btn--sm" onClick={onCheck}>
            <RefreshCw /> {checkLabel}
          </button>
        </div>
      ) : null}

      {phase === 'error' && update && !canSelfUpdate ? (
        <div className="line-form__row" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn--primary btn--sm" onClick={onOpenRelease}>
            <ExternalLink /> View release
          </button>
          <button type="button" className="btn btn--sm" onClick={onCheck}>
            <RefreshCw /> {checkLabel}
          </button>
        </div>
      ) : null}

      {phase === 'error' && !update ? (
        <div className="line-form__row" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn--sm" onClick={onCheck}>
            <RefreshCw /> {checkLabel}
          </button>
        </div>
      ) : null}

      {phase === 'ready' && error ? (
        <div className="form-note form-note--warn" role="alert" style={{ marginTop: 8 }}>
          <AlertTriangle />
          <span>{error}</span>
        </div>
      ) : null}
    </section>
  );
}

export function UpdaterSection() {
  const phase = useUpdaterStore((state) => state.phase);
  const currentVersion = useUpdaterStore((state) => state.currentVersion);
  const update = useUpdaterStore((state) => state.update);
  const canSelfUpdate = useUpdaterStore((state) => state.canSelfUpdate);
  const progress = useUpdaterStore((state) => state.progress);
  const percent = useUpdaterStore((state) => state.percent);
  const error = useUpdaterStore((state) => state.error);
  const showRestartPrompt = useUpdaterStore((state) => state.showRestartPrompt);
  const checkedAt = useUpdaterStore((state) => state.checkedAt);
  const check = useUpdaterStore((state) => state.check);
  const download = useUpdaterStore((state) => state.download);
  const installAndRestart = useUpdaterStore((state) => state.installAndRestart);
  const deferRestart = useUpdaterStore((state) => state.deferRestart);
  const openRelease = useUpdaterStore((state) => state.openRelease);
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing';

  return (
    <UpdaterPanel
      phase={phase}
      currentVersion={currentVersion}
      update={update}
      canSelfUpdate={canSelfUpdate}
      progress={progress}
      percent={percent}
      error={error}
      showRestartPrompt={showRestartPrompt}
      checkedAt={checkedAt}
      onCheck={() => {
        if (!busy) void check();
      }}
      onDownload={() => {
        if (!busy) void download();
      }}
      onInstall={() => {
        if (!busy) void installAndRestart();
      }}
      onDeferRestart={deferRestart}
      onOpenRelease={() => void openRelease()}
    />
  );
}
