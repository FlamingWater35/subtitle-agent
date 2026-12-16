import { useEffect, useRef, useState } from 'react';
import type { PlatformPorts } from '@subtitle-agent/platform-ports';
import { PlatformProvider } from './di/PlatformContext.js';
import { useProjectStore } from './stores/projectStore.js';
import { useSettingsStore } from './stores/settingsStore.js';
import { useUpdaterStore } from './stores/updaterStore.js';
import { useUiStore } from './stores/uiStore.js';
import { LauncherScreen } from './components/launcher/LauncherScreen.js';
import { Workspace } from './components/workspace/Workspace.js';
import { SettingsModal } from './components/modals/SettingsModal.js';
import { ExportModal } from './components/modals/ExportModal.js';
import { HistoryModal } from './components/modals/HistoryModal.js';
import { OpeningOverlay } from './components/OpeningOverlay.js';
import { Toasts } from './components/Toasts.js';
import { useShortcuts } from './shortcuts/useShortcuts.js';

export function App() {
  const [platform, setPlatform] = useState<PlatformPorts | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const started = useRef(false);
  const loaded = useProjectStore((state) => state.loaded);
  const projectName = useProjectStore((state) => state.projectName);
  const openingVideo = useProjectStore((state) => state.openingVideo);
  const busyLabel = useProjectStore((state) => state.busyLabel);
  const dialog = useUiStore((state) => state.dialog);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const boot = async () => {
      try {
        const isTauri =
          typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
        const toast = {
          show(input: {
            title: string;
            message?: string;
            tone?: 'info' | 'success' | 'warning' | 'error';
            actionLabel?: string;
            onAction?: () => void;
          }) {
            useUiStore.getState().pushToast(input);
          },
        };

        let created: PlatformPorts;
        if (isTauri) {
          const { createTauriPlatform } = await import('@subtitle-agent/adapter-tauri');
          created = createTauriPlatform({ toast });
        } else {
          const { createWebPlatform } = await import('@subtitle-agent/adapter-web');
          created = createWebPlatform({ toast });
        }

        await useProjectStore.getState().boot(created);
        await useSettingsStore.getState().initialize();
        setPlatform(created);
      } catch (error) {
        setBootError(error instanceof Error ? error.message : String(error));
      }
    };

    void boot();
  }, []);

  useEffect(() => {
    const persist = () => useProjectStore.getState().writeDraft();
    window.addEventListener('beforeunload', persist);
    return () => window.removeEventListener('beforeunload', persist);
  }, []);

  useEffect(() => {
    document.title = loaded ? `${projectName} · Subtitle Agent` : 'Subtitle Agent';
  }, [loaded, projectName]);

  useEffect(() => {
    if (!platform) return;
    void useUpdaterStore.getState().initialize();
    const timer = window.setInterval(
      () => {
        const state = useUpdaterStore.getState();
        if (state.phase === 'up-to-date' || state.phase === 'error' || state.phase === 'idle') {
          void state.check();
        }
      },
      6 * 60 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [platform]);

  useShortcuts();

  if (bootError) {
    return (
      <div className="boot">
        <div className="boot__mark" style={{ maxWidth: 440, textAlign: 'center' }}>
          <div className="boot__glyph">!</div>
          <strong style={{ color: 'var(--text)', letterSpacing: 0 }}>The studio could not start</strong>
          <span style={{ letterSpacing: 0, textTransform: 'none', lineHeight: 1.6 }}>{bootError}</span>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }

  if (!platform) {
    return (
      <div className="boot">
        <div className="boot__mark">
          <div className="boot__glyph">sa</div>
          <span>opening the cue desk</span>
        </div>
      </div>
    );
  }

  return (
    <PlatformProvider platform={platform}>
      <div className="app">
        {loaded ? <Workspace /> : <LauncherScreen />}
        {dialog === 'settings' ? <SettingsModal /> : null}
        {dialog === 'export' ? <ExportModal /> : null}
        {dialog === 'history' ? <HistoryModal /> : null}
        {openingVideo ? <OpeningOverlay label={busyLabel ?? 'Preparing playback…'} /> : null}
        <Toasts />
      </div>
    </PlatformProvider>
  );
}
