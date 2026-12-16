import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UpdaterPanel, type UpdaterPanelProps } from './UpdaterSection.js';

const update = {
  latestVersion: '2.0.0',
  releaseUrl: 'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v2.0.0',
};

function render(overrides: Partial<UpdaterPanelProps> = {}): string {
  const props: UpdaterPanelProps = {
    phase: 'available',
    currentVersion: '1.2.0',
    update,
    canSelfUpdate: true,
    progress: null,
    percent: null,
    error: null,
    showRestartPrompt: false,
    checkedAt: 1,
    onCheck: () => undefined,
    onDownload: () => undefined,
    onInstall: () => undefined,
    onDeferRestart: () => undefined,
    onOpenRelease: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(<UpdaterPanel {...props} />);
}

describe('updater settings panel', () => {
  it('offers an update button for self-updating builds', () => {
    const html = render();
    expect(html).toContain('Version 2.0.0 is available');
    expect(html).toContain('Update to 2.0.0');
    expect(html).not.toContain('View release');
  });

  it('offers the release page when self-update is unsupported', () => {
    const html = render({ canSelfUpdate: false });
    expect(html).toContain('View release');
    expect(html).not.toContain('Update to 2.0.0</button>');
    expect(html).toContain('Automatic updates are not available');
  });

  it('shows download progress with an accessible progress bar', () => {
    const html = render({
      phase: 'downloading',
      progress: { downloadedBytes: 5_000_000, totalBytes: 10_000_000 },
      percent: 50,
    });
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain('width:50%');
    expect(html).toContain('50%');
  });

  it('asks for restart confirmation after a completed download', () => {
    const html = render({ phase: 'ready', showRestartPrompt: true, percent: 100 });
    expect(html).toContain('Restart to finish updating?');
    expect(html).toContain('Restart now');
    expect(html).toContain('Later');
  });

  it('keeps a restart button when the prompt was dismissed', () => {
    const html = render({ phase: 'ready', showRestartPrompt: false, percent: 100 });
    expect(html).toContain('Restart to update');
    expect(html).not.toContain('Restart to finish updating?');
  });

  it('shows install progress and reports errors', () => {
    expect(render({ phase: 'installing' })).toContain('Installing update and restarting');
    expect(render({ phase: 'error', error: 'No network' })).toContain('No network');
  });
});
