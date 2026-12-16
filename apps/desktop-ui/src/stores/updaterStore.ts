import { create } from 'zustand';
import type { UpdateDownloadProgress } from '@subtitle-agent/platform-ports';
import { useProjectStore } from './projectStore.js';

export type UpdaterPhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error';

export interface AvailableUpdate {
  latestVersion: string;
  releaseUrl: string;
  releaseNotes?: string;
  publishedAt?: string;
}

interface UpdaterState {
  phase: UpdaterPhase;
  initialized: boolean;
  currentVersion: string;
  update: AvailableUpdate | null;
  canSelfUpdate: boolean;
  progress: UpdateDownloadProgress | null;
  percent: number | null;
  error: string | null;
  showRestartPrompt: boolean;
  checkedAt: number | null;
  initialize(): Promise<void>;
  check(): Promise<void>;
  download(): Promise<void>;
  installAndRestart(): Promise<void>;
  deferRestart(): void;
  openRelease(): Promise<void>;
}

const LATEST_RELEASE_URL = 'https://github.com/FlamingWater35/subtitle-agent/releases/latest';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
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

  async initialize() {
    if (get().initialized) return;
    const platform = useProjectStore.getState().platform;
    if (!platform) return;
    set({
      initialized: true,
      currentVersion: platform.host.version.replace(/-web$/, ''),
    });
    await get().check();
  },

  async check() {
    const platform = useProjectStore.getState().platform;
    if (!platform) return;
    const phase = get().phase;
    if (
      phase === 'checking' ||
      phase === 'downloading' ||
      phase === 'ready' ||
      phase === 'installing'
    ) {
      return;
    }
    set({ phase: 'checking', error: null });
    try {
      const result = await platform.updater.check();
      set({
        phase: result.available ? 'available' : 'up-to-date',
        currentVersion: result.currentVersion,
        canSelfUpdate: result.canSelfUpdate,
        update: result.available
          ? {
              latestVersion: result.latestVersion,
              releaseUrl: result.releaseUrl,
              releaseNotes: result.releaseNotes,
              publishedAt: result.publishedAt,
            }
          : null,
        progress: null,
        percent: null,
        error: null,
        showRestartPrompt: false,
        checkedAt: Date.now(),
      });
    } catch (error) {
      set({ phase: 'error', error: errorMessage(error), checkedAt: Date.now() });
    }
  },

  async download() {
    const platform = useProjectStore.getState().platform;
    const state = get();
    if (!platform || !state.update || !state.canSelfUpdate) return;
    if (state.phase === 'downloading' || state.phase === 'ready' || state.phase === 'installing') {
      return;
    }
    set({
      phase: 'downloading',
      error: null,
      progress: { downloadedBytes: 0, totalBytes: null },
      percent: null,
      showRestartPrompt: false,
    });
    try {
      await platform.updater.download((progress) => {
        if (get().phase !== 'downloading') return;
        const percent =
          progress.totalBytes && progress.totalBytes > 0
            ? Math.max(
                0,
                Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100)),
              )
            : null;
        set({ progress, percent });
      });
      set({ phase: 'ready', percent: 100, showRestartPrompt: true, error: null });
    } catch (error) {
      set({ phase: 'error', error: errorMessage(error), showRestartPrompt: false });
    }
  },

  async installAndRestart() {
    const platform = useProjectStore.getState().platform;
    if (!platform || get().phase !== 'ready') return;
    set({ phase: 'installing', error: null, showRestartPrompt: false });
    try {
      await platform.updater.installAndRestart();
    } catch (error) {
      set({
        phase: 'ready',
        error: errorMessage(error),
        showRestartPrompt: true,
      });
    }
  },

  deferRestart() {
    if (get().phase === 'ready') set({ showRestartPrompt: false });
  },

  async openRelease() {
    const platform = useProjectStore.getState().platform;
    if (!platform) return;
    const url = get().update?.releaseUrl ?? LATEST_RELEASE_URL;
    try {
      await platform.updater.openReleasePage(url);
    } catch (error) {
      set({ error: errorMessage(error) });
    }
  },
}));
