import { create } from 'zustand';
import {
  DEFAULT_STYLE_NAME,
  EditHistory,
  assessBatchSafety,
  cloneDocument,
  commitOperations,
  convertSrtToAss,
  createCheckpoint as makeCheckpoint,
  createEmptyDocument,
  createEvent,
  detectSubtitleFormat,
  parseAss,
  parseSrt,
  resolveOverlaps,
  sanitizeDocument,
  snapEventsToSpeech,
  toggleGlossaryLock as toggleGlossaryLockIn,
  upsertGlossaryEntries,
  type Checkpoint,
  type GlossaryEntry,
  type MediaMetadata,
  type ParseIssue,
  type SpeechSegment,
  type SubtitleDocument,
  type SubtitleEvent,
  type SubtitleOperation,
} from '@subtitle-agent/core-domain';
import type {
  FileRef,
  PlatformPorts,
  RagSourceInfo,
  RecentProject,
} from '@subtitle-agent/platform-ports';
import {
  chunkExtractedDocument,
  speechSegmentsFromPeaks,
  summarizeChunks,
  type EditsResult,
} from '@subtitle-agent/ai-orchestrator';
import { createDemoProject, DEMO_DURATION_MS, DEMO_RECENT, demoWaveform } from '../lib/demo.js';
import { useUiStore } from './uiStore.js';
import { usePlaybackStore } from './playbackStore.js';
import { useFontStore } from './fontStore.js';
import { waveformSampleRate } from '../lib/waveform.js';

const DRAFT_KEY = 'subtitle-agent:draft:v1';
const ANALYSIS_CACHE_PREFIX = 'subtitle-agent:analysis:v1:';
const ANALYSIS_IDLE_MS = 12_000;

interface CachedMediaAnalysis {
  version: 1;
  durationMs: number;
  sceneBoundariesMs: number[];
  speechSegments: SpeechSegment[];
}

let analysisTimer: ReturnType<typeof setTimeout> | null = null;

function readCachedAnalysis(sourceUri: string, durationMs: number): CachedMediaAnalysis | null {
  try {
    const raw = localStorage.getItem(`${ANALYSIS_CACHE_PREFIX}${sourceUri}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedMediaAnalysis>;
    if (
      parsed.version !== 1 ||
      typeof parsed.durationMs !== 'number' ||
      Math.abs(parsed.durationMs - durationMs) > 1000 ||
      !Array.isArray(parsed.sceneBoundariesMs) ||
      !Array.isArray(parsed.speechSegments)
    ) {
      return null;
    }
    return {
      version: 1,
      durationMs,
      sceneBoundariesMs: parsed.sceneBoundariesMs.filter(
        (value): value is number => typeof value === 'number' && Number.isFinite(value),
      ),
      speechSegments: parsed.speechSegments.filter(
        (segment): segment is SpeechSegment =>
          typeof segment === 'object' &&
          segment !== null &&
          typeof segment.startMs === 'number' &&
          Number.isFinite(segment.startMs) &&
          typeof segment.endMs === 'number' &&
          Number.isFinite(segment.endMs),
      ),
    };
  } catch {
    return null;
  }
}

function writeCachedAnalysis(
  sourceUri: string,
  durationMs: number,
  sceneBoundariesMs: number[],
  speechSegments: SpeechSegment[],
): void {
  try {
    const payload: CachedMediaAnalysis = {
      version: 1,
      durationMs,
      sceneBoundariesMs,
      speechSegments,
    };
    localStorage.setItem(`${ANALYSIS_CACHE_PREFIX}${sourceUri}`, JSON.stringify(payload));
  } catch {
    // Analysis caching is best-effort and must never block media opening.
  }
}

export interface AgentTouch {
  before: string;
  after: string;
  at: number;
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface PersistedProject {
  version: 1;
  projectName: string;
  subtitleName: string;
  fileName: string;
  document: SubtitleDocument;
  glossary: GlossaryEntry[];
  media: MediaMetadata | null;
  touched: Record<string, AgentTouch>;
  embeddedSubtitleIndex?: number | null;
  savedAt: number;
}

interface ProjectState {
  platform: PlatformPorts | null;
  hostKind: 'web' | 'tauri' | null;
  loaded: boolean;
  isDemo: boolean;
  busy: boolean;
  busyLabel: string | null;
  openingVideo: boolean;
  projectName: string;
  fileName: string;
  subtitleName: string;
  media: MediaMetadata | null;
  mediaFile: FileRef | null;
  /** Set when the current document was loaded from an embedded video track. */
  embeddedSubtitleIndex: number | null;
  playbackUrl: string;
  document: SubtitleDocument;
  glossary: GlossaryEntry[];
  checkpoints: Checkpoint[];
  sources: RagSourceInfo[];
  selectedIds: string[];
  activeId: string | null;
  touched: Record<string, AgentTouch>;
  dirty: boolean;
  saveState: SaveState;
  lastSavedAt: number | null;
  historyVersion: number;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  recent: RecentProject[];

  boot(platform: PlatformPorts): Promise<void>;
  openDemo(): Promise<void>;
  openVideo(): Promise<void>;
  openVideoFromRef(file: FileRef): Promise<void>;
  openRecentProject(project: RecentProject): Promise<void>;
  importSubtitle(): Promise<void>;
  importSubtitleFromRef(file: FileRef, silent: boolean): Promise<void>;
  openEmbeddedSubtitle(
    streamIndex: number,
  ): Promise<{ lineCount: number; format: string } | null>;
  resumeDraft(): Promise<void>;
  hasDraft(): boolean;
  saveProject(): Promise<void>;
  loadProject(): Promise<void>;
  attachSources(): Promise<void>;
  refreshSources(): Promise<void>;
  removeSource(id: string): Promise<void>;
  selectEvent(id: string, additive?: boolean): void;
  focusEvent(id: string): void;
  updateEvent(id: string, patch: Partial<SubtitleEvent>, mergeKey?: string): void;
  applyAgentEdits(
    operations: SubtitleOperation[],
    reason: string,
    allowDestructive?: boolean,
  ): Promise<EditsResult>;
  addLine(): void;
  deleteEvent(id: string): void;
  deleteSelected(): void;
  shiftSelected(deltaMs: number): void;
  fixOverlaps(): void;
  snapToSpeech(): Promise<void>;
  convertToAss(): void;
  clearUnusedStyles(): void;
  updateStyle(name: string, patch: Partial<SubtitleDocument['styles'][string]>): void;
  undo(): void;
  redo(): void;
  createCheckpoint(label: string): Checkpoint;
  restoreCheckpoint(id: string): void;
  revertTouch(id: string): void;
  upsertGlossary(drafts: Parameters<typeof upsertGlossaryEntries>[1]): ReturnType<typeof upsertGlossaryEntries>;
  toggleGlossaryLock(id: string, locked: boolean): void;
  refreshHistory(): void;
  writeDraft(): void;
  clearDraft(): void;
  setPlaybackUrl(url: string): void;
  reset(): void;
}

let history = new EditHistory();
let releasePlayback: (() => Promise<void>) | null = null;
let draftTimer: ReturnType<typeof setTimeout> | null = null;

function toast(
  title: string,
  message?: string,
  tone: 'info' | 'success' | 'warning' | 'error' = 'info',
) {
  useUiStore.getState().pushToast({ title, message, tone });
}

function resetHistory(state: Pick<ProjectState, 'historyVersion'>): Pick<ProjectState, 'historyVersion' | 'canUndo' | 'canRedo' | 'undoLabel'> {
  return {
    historyVersion: state.historyVersion + 1,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    undoLabel: history.undoLabel,
  };
}

function syncHistory(): Pick<ProjectState, 'canUndo' | 'canRedo' | 'undoLabel'> {
  return { canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel };
}

function selectionAfter(events: SubtitleEvent[], selectedIds: string[], activeId: string | null) {
  const existing = new Set(events.map((event) => event.id));
  const nextIds = selectedIds.filter((id) => existing.has(id));
  return {
    selectedIds: nextIds,
    activeId: activeId && existing.has(activeId) ? activeId : (nextIds.at(-1) ?? null),
  };
}

function durationOf(document: SubtitleDocument): number {
  return Math.max(1000, ...document.events.map((event) => event.endMs));
}

function persistDraftFrom(state: ProjectState): void {
  try {
    const payload: PersistedProject = {
      version: 1,
      projectName: state.projectName,
      subtitleName: state.subtitleName,
      fileName: state.fileName,
      document: state.document,
      glossary: state.glossary,
      media: state.media,
      touched: state.touched,
      embeddedSubtitleIndex: state.embeddedSubtitleIndex,
      savedAt: Date.now(),
    };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // Draft storage is best-effort; a full quota must never block editing.
  }
}

function scheduleDraft(get: () => ProjectState): void {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => persistDraftFrom(get()), 900);
}

function readDraft(): PersistedProject | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedProject;
    if (parsed.version !== 1 || !parsed.document || !Array.isArray(parsed.document.events)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function issueSummary(issues: ParseIssue[]): string | null {
  if (issues.length === 0) return null;
  const first = issues[0]!;
  return `${first.message}${issues.length > 1 ? ` (+${issues.length - 1} more)` : ''}`;
}

async function registerVideoFonts(
  platform: PlatformPorts,
  file: FileRef,
): Promise<void> {
  if (!platform.media.extractFontAttachments) return;
  try {
    const fonts = await platform.media.extractFontAttachments(file);
    for (const font of fonts) useFontStore.getState().addEmbedded(font.name, font.bytes);
  } catch {
    // Font attachments are an enhancement; malformed ones must not block playback.
  }
}

interface RelinkedMedia {
  media: MediaMetadata | null;
  file: FileRef | null;
  playbackUrl: string;
  release?: () => Promise<void>;
}

/**
 * Drafts and saved projects store the source path but not the ephemeral loopback
 * playback URL. Hosts that can reopen a native path re-link it here so frame tools and
 * the player keep working after a restart; browsers wait for the user to pick the file.
 */
async function relinkDraftMedia(
  platform: PlatformPorts | null,
  source: MediaMetadata | null,
): Promise<RelinkedMedia> {
  const cleared = source ? { ...source, playbackUrl: '' } : null;
  if (!platform || !cleared) return { media: cleared, file: null, playbackUrl: '' };
  try {
    const file = await platform.files.fromPath(cleared.sourceUri);
    if (!file) return { media: cleared, file: null, playbackUrl: '' };
    void registerVideoFonts(platform, file);
    const sourcePlayback = await platform.media.createPlaybackSource(file);
    return {
      media: { ...cleared, playbackUrl: sourcePlayback.url },
      file,
      playbackUrl: sourcePlayback.url,
      release: sourcePlayback.release,
    };
  } catch {
    return { media: cleared, file: null, playbackUrl: '' };
  }
}

export const useProjectStore = create<ProjectState>((set, get) => {
  const clearAnalysisTimer = () => {
    if (analysisTimer !== null) {
      clearTimeout(analysisTimer);
      analysisTimer = null;
    }
  };

  const loadDisplayWaveform = (
    platform: PlatformPorts,
    file: FileRef,
    durationMs: number,
    sourceUri: string,
  ): void => {
    void platform.media
      .extractWaveform(file, waveformSampleRate(durationMs))
      .then((waveform) => {
        if (get().media?.sourceUri !== sourceUri) return;
        usePlaybackStore.getState().setWaveform(waveform);
      })
      .catch(() => undefined);
  };

  const applyMediaAnalysis = (
    sourceUri: string,
    analysis: { sceneBoundariesMs: number[]; speechSegments: SpeechSegment[] },
  ): void => {
    const state = get();
    if (!state.media || state.media.sourceUri !== sourceUri) return;
    const scenes = analysis.sceneBoundariesMs;
    const speech = analysis.speechSegments;
    writeCachedAnalysis(sourceUri, state.media.durationMs, scenes, speech);
    if (scenes.length === 0 && speech.length === 0) return;
    set({
      media: {
        ...state.media,
        ...(scenes.length > 0 ? { sceneBoundariesMs: scenes } : {}),
        ...(speech.length > 0
          ? { speechSegments: speech, speechSource: 'analysis' as const }
          : {}),
      },
    });
    scheduleDraft(get);
  };

  const analyzeScenesLater = (
    platform: PlatformPorts,
    file: FileRef,
    sourceUri: string,
  ): void => {
    const analyze = platform.media.analyzeScenes;
    if (typeof analyze !== 'function') return;
    clearAnalysisTimer();
    const waitForIdle = () => {
      const state = get();
      if (!state.media || state.media.sourceUri !== sourceUri) return;
      const playback = usePlaybackStore.getState();
      if (playback.playing || playback.seeking) {
        analysisTimer = setTimeout(waitForIdle, 2000);
        return;
      }
      analysisTimer = setTimeout(() => {
        analysisTimer = null;
        const current = get();
        if (!current.media || current.media.sourceUri !== sourceUri) return;
        const now = usePlaybackStore.getState();
        if (now.playing || now.seeking) {
          waitForIdle();
          return;
        }
        void analyze
          .call(platform.media, file)
          .then((analysis) => applyMediaAnalysis(sourceUri, analysis))
          .catch(() => undefined);
      }, ANALYSIS_IDLE_MS);
    };
    // Opening and seeking a large video must stay responsive. Indexing only
    // starts after the user has left playback idle for a while; once started,
    // the Rust pass runs it with limited threads and below-normal priority.
    analysisTimer = setTimeout(waitForIdle, 1500);
  };

  const scheduleAnalysisIfMissing = (
    platform: PlatformPorts,
    file: FileRef,
    media: MediaMetadata | null,
  ): void => {
    clearAnalysisTimer();
    if (!media) return;
    const hasScenes = media.sceneBoundariesMs.length > 0;
    const hasSpeech = (media.speechSegments?.length ?? 0) > 0;
    if (hasScenes && hasSpeech) return;
    const cached = readCachedAnalysis(media.sourceUri, media.durationMs);
    if (cached) {
      applyMediaAnalysis(media.sourceUri, {
        sceneBoundariesMs: cached.sceneBoundariesMs,
        speechSegments: cached.speechSegments,
      });
      return;
    }
    analyzeScenesLater(platform, file, media.sourceUri);
  };

  const commit = (
    operations: SubtitleOperation[],
    label: string,
    options: { mergeKey?: string; agent?: boolean; touchChanges?: boolean } = {},
  ) => {
    const state = get();
    const result = commitOperations(state.document, operations);
    if (result.errors.length > 0) {
      toast('Edit was not applied', result.errors[0]!.message, 'error');
      return result;
    }
    history.push(label, operations, result.inverse, options.mergeKey);
    const touched = { ...state.touched };
    if (options.touchChanges) {
      for (const change of result.changes) {
        if (!change.before || !change.after) continue;
        if (change.before.rawText === change.after.rawText) continue;
        touched[change.id] = {
          before: change.before.rawText,
          after: change.after.rawText,
          at: Date.now(),
        };
      }
    }
    const selection = selectionAfter(result.document.events, state.selectedIds, state.activeId);
    set({
      document: result.document,
      touched,
      dirty: true,
      ...selection,
      ...syncHistory(),
    });
    scheduleDraft(get);
    return result;
  };

  return {
    platform: null,
    hostKind: null,
    loaded: false,
    isDemo: false,
    busy: false,
    busyLabel: null,
    openingVideo: false,
    projectName: 'Untitled project',
    fileName: '',
    subtitleName: 'untitled.ass',
    media: null,
    mediaFile: null,
    embeddedSubtitleIndex: null,
    playbackUrl: '',
    document: createEmptyDocument('ass'),
    glossary: [],
    checkpoints: [],
    sources: [],
    selectedIds: [],
    activeId: null,
    touched: {},
    dirty: false,
    saveState: 'idle',
    lastSavedAt: null,
    historyVersion: 0,
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    recent: [],

    async boot(platform) {
      const tag = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window ? 'tauri' : 'web';
      let recent: RecentProject[] = [];
      try {
        recent = await platform.files.listRecentProjects();
      } catch {
        recent = [];
      }
      if (!recent.some((project) => project.id === DEMO_RECENT.id)) {
        recent = [DEMO_RECENT, ...recent];
      }
      set({ platform, hostKind: tag, recent });
    },

    async openDemo() {
      const demo = createDemoProject();
      await releasePlayback?.().catch(() => undefined);
      releasePlayback = null;
      history = new EditHistory();
      draftTimer && clearTimeout(draftTimer);
      set({
        loaded: true,
        isDemo: true,
        busy: false,
        openingVideo: false,
        busyLabel: null,
        projectName: demo.projectName,
        fileName: demo.fileName,
        subtitleName: demo.subtitleName,
        media: demo.media,
        mediaFile: null,
        embeddedSubtitleIndex: null,
        playbackUrl: '',
        document: demo.document,
        glossary: demo.glossary,
        checkpoints: [
          makeCheckpoint(demo.document, demo.glossary, 'Imported project', 'user'),
        ],
        sources: [],
        touched: demo.touched,
        dirty: false,
        saveState: 'saved',
        lastSavedAt: Date.now(),
        ...syncHistory(),
        ...selectionAfter(demo.document.events, [demo.document.events[5]?.id ?? ''], demo.document.events[5]?.id ?? null),
      });
      usePlaybackStore.getState().setDuration(demo.media.durationMs);
      usePlaybackStore.getState().setWaveform(demoWaveform());
      usePlaybackStore.getState().seek(16_700);
      usePlaybackStore.getState().pause();
      const platform = get().platform;
      if (platform) {
        await platform.files
          .rememberProject({
            ...DEMO_RECENT,
            lastOpenedAt: Date.now(),
            lineCount: demo.document.events.length,
          })
          .catch(() => undefined);
        const recent = await platform.files.listRecentProjects().catch(() => []);
        set({
          recent: recent.some((project) => project.id === DEMO_RECENT.id)
            ? recent
            : [DEMO_RECENT, ...recent],
        });
      }
      get().writeDraft();
    },

    async openVideo() {
      const { platform } = get();
      if (!platform) return;
      const file = await platform.files.pickVideo();
      if (!file) return;
      await get().openVideoFromRef(file);
    },

    async openRecentProject(project) {
      if (project.id === DEMO_RECENT.id) {
        await get().openDemo();
        return;
      }
      const { platform } = get();
      if (!platform) return;
      if (!project.path) {
        useUiStore.getState().pushToast({
          title: 'Reconnect this session',
          message:
            'The browser cannot reopen a local file without your permission. Choose the video once to restore the session.',
          tone: 'info',
          actionLabel: 'Choose video',
          onAction: () => void get().openVideo(),
        });
        return;
      }
      try {
        const file = await platform.files.openRecent(project);
        if (!file) {
          useUiStore.getState().pushToast({
            title: 'That video moved',
            message: `${project.name} is no longer at the saved path. Choose it from its new location.`,
            tone: 'warning',
            actionLabel: 'Choose video',
            onAction: () => void get().openVideo(),
          });
          return;
        }
        await get().openVideoFromRef(file);
      } catch (error) {
        toast(
          'Could not reopen that session',
          error instanceof Error ? error.message : String(error),
          'error',
        );
      }
    },

    async openVideoFromRef(file: FileRef) {
      const { platform } = get();
      if (!platform) return;
      set({ busy: true, busyLabel: 'Preparing playback…', openingVideo: true });
      try {
        const metadata = await platform.media.probe(file);
        // Font extraction reads the whole container; run it alongside the
        // playback-source preparation instead of adding another wait.
        void registerVideoFonts(platform, file);
        if (metadata.needsProxyRemux) {
          set({ busyLabel: 'Building a seekable playback proxy…' });
        }
        const source = await platform.media.createPlaybackSource(file, {
          width: metadata.width,
          height: metadata.height,
          fps: metadata.fps,
        });
        await releasePlayback?.().catch(() => undefined);
        releasePlayback = source.release;
        const title = file.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ');
        history = new EditHistory();
        const document = createEmptyDocument('ass', {
          title,
          playResX: metadata.width,
          playResY: metadata.height,
        });
        set({
          loaded: true,
          isDemo: false,
          busy: false,
          busyLabel: null,
          openingVideo: false,
          projectName: title,
          fileName: file.name,
          subtitleName: `${title.replace(/\s+/g, '-').toLowerCase()}.ass`,
          media: { ...metadata, playbackUrl: source.url },
          mediaFile: file,
          embeddedSubtitleIndex: null,
          playbackUrl: source.url,
          document,
          glossary: [],
          checkpoints: [],
          sources: [],
          selectedIds: [],
          activeId: null,
          touched: {},
          dirty: false,
          saveState: 'idle',
          lastSavedAt: null,
          ...resetHistory(get()),
        });
        usePlaybackStore.getState().setDuration(metadata.durationMs || durationOf(document));
        usePlaybackStore.getState().seek(0);
        usePlaybackStore.getState().pause();
        loadDisplayWaveform(platform, file, metadata.durationMs, metadata.sourceUri);
        scheduleAnalysisIfMissing(platform, file, get().media);
        await platform.files
          .rememberProject({
            id: `local:${file.name}`,
            name: title,
            path: file.path,
            lastOpenedAt: Date.now(),
            format: 'ass',
            durationMs: metadata.durationMs,
            lineCount: 0,
          })
          .catch(() => undefined);
        const sibling = await platform.files.findSiblingSubtitle(file).catch(() => null);
        if (sibling) {
          await get().importSubtitleFromRef(sibling, true);
        } else {
          toast('Video ready', 'No sibling subtitle found. Add one, or start typing.', 'success');
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set({ busy: false, busyLabel: null, openingVideo: false });
        toast('Could not open that video', message, 'error');
      }
    },

    async importSubtitle() {
      const { platform } = get();
      if (!platform) return;
      try {
        const file = await platform.files.pickSubtitles();
        if (!file) return;
        await get().importSubtitleFromRef(file, false);
      } catch (error) {
        toast(
          'Could not import subtitles',
          error instanceof Error ? error.message : String(error),
          'error',
        );
      }
    },

    async importSubtitleFromRef(file: FileRef, silent: boolean) {
      const { platform } = get();
      if (!platform) return;
      try {
        const text = await platform.files.readText(file);
        const format = detectSubtitleFormat(file.name, text.text);
        if (!format) throw new Error('The file is neither SRT nor ASS. Choose a .srt, .ass, or .ssa file.');
        const parsed = format === 'ass' ? parseAss(text.text) : parseSrt(text.text);
        const sanitized =
          parsed.value.format === 'ass'
            ? sanitizeDocument(parsed.value, { mode: 'ass' })
            : null;
        const issues = [...parsed.issues, ...(sanitized?.issues ?? [])];
        if (issues.some((issue) => issue.severity === 'error')) {
          throw new Error(issueSummary(issues) ?? 'The subtitle file could not be parsed.');
        }
        const state = get();
        const document = sanitized?.document ?? parsed.value;
        history = new EditHistory();
        const checkpoint =
          state.document.events.length > 0
            ? makeCheckpoint(
                state.document,
                state.glossary,
                'Before subtitle import',
                'agent_auto',
              )
            : null;
        const projectName =
          state.media && state.fileName
            ? state.projectName
            : file.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ');
        const duration = Math.max(durationOf(document), state.media?.durationMs ?? 0);
        set({
          loaded: true,
          isDemo: false,
          projectName,
          subtitleName: file.name,
          embeddedSubtitleIndex: null,
          document,
          checkpoints: checkpoint ? [checkpoint, ...state.checkpoints] : state.checkpoints,
          selectedIds: [],
          activeId: null,
          touched: {},
          dirty: true,
          saveState: 'idle',
          ...resetHistory(get()),
        });
        usePlaybackStore.getState().setDuration(duration);
        if (!state.media) {
          usePlaybackStore.getState().setWaveform(demoWaveform());
          usePlaybackStore.getState().seek(0);
        }
        toast(
          `${format.toUpperCase()} imported`,
          `${document.events.length} lines · ${text.encoding}. ${issues.length ? issueSummary(issues) : 'No parse warnings.'}`,
          issues.length ? 'warning' : 'success',
        );
        if (!silent) toast('Check the import report', 'Warnings are non-fatal; nothing was dropped silently.', 'info');
      } catch (error) {
        toast(
          'Subtitle import failed',
          error instanceof Error ? error.message : String(error),
          'error',
        );
      }
    },

    async openEmbeddedSubtitle(streamIndex) {
      const { platform, mediaFile } = get();
      if (!platform?.media.extractSubtitleTrack) {
        toast('Embedded tracks need the desktop app', 'This host cannot read streams inside the video.', 'warning');
        return null;
      }
      if (!mediaFile) {
        toast('Open a video first', 'Load the source video, then choose an embedded subtitle track.', 'warning');
        return null;
      }
      set({ busy: true, busyLabel: 'Extracting subtitle track…' });
      try {
        const extracted = await platform.media.extractSubtitleTrack(mediaFile, streamIndex);
        await registerVideoFonts(platform, mediaFile);
        if (extracted.format !== 'ass' && extracted.format !== 'srt') {
          throw new Error(`The ${extracted.format} subtitle format is not editable in this build.`);
        }
        const parsed =
          extracted.format === 'ass' ? parseAss(extracted.text) : parseSrt(extracted.text);
        const sanitized =
          parsed.value.format === 'ass'
            ? sanitizeDocument(parsed.value, { mode: 'ass' })
            : null;
        const issues = [...parsed.issues, ...(sanitized?.issues ?? [])];
        if (issues.some((issue) => issue.severity === 'error')) {
          throw new Error(issueSummary(issues) ?? 'The embedded subtitle track could not be parsed.');
        }
        const document = sanitized?.document ?? parsed.value;
        const state = get();
        const checkpoint = makeCheckpoint(
          state.document,
          state.glossary,
          'Before loading embedded track',
          'agent_auto',
        );
        history = new EditHistory();
        const base = state.fileName.replace(/\.[^.]+$/, '') || 'subtitles';
        set({
          busy: false,
          busyLabel: null,
          loaded: true,
          isDemo: false,
          document,
          subtitleName: `${base}-track-${streamIndex}.${extracted.format}`,
          embeddedSubtitleIndex: streamIndex,
          checkpoints: [checkpoint, ...state.checkpoints],
          selectedIds: [],
          activeId: null,
          dirty: true,
          saveState: 'idle',
          ...resetHistory(get()),
        });
        usePlaybackStore.getState().setDuration(
          Math.max(durationOf(document), state.media?.durationMs ?? 0),
        );
        scheduleDraft(get);
        const warning = extracted.warnings[0] ?? issues[0]?.message;
        toast(
          'Embedded track loaded',
          `${document.events.length} lines · ${extracted.encoding}${warning ? ` · ${warning}` : ''}`,
          warning ? 'warning' : 'success',
        );
        return { lineCount: document.events.length, format: extracted.format };
      } catch (error) {
        set({ busy: false, busyLabel: null });
        toast(
          'Could not load that subtitle track',
          error instanceof Error ? error.message : String(error),
          'error',
        );
        return null;
      }
    },

    async resumeDraft() {
      const draft = readDraft();
      if (!draft) {
        toast('No draft found', 'Open the demo or choose a video to start.', 'warning');
        return;
      }
      await releasePlayback?.().catch(() => undefined);
      releasePlayback = null;
      history = new EditHistory();
      const platform = get().platform;
      const linked = await relinkDraftMedia(platform, draft.media);
      releasePlayback = linked.release ?? null;
      const media = linked.media;
      const document = sanitizeDocument(draft.document, {
        mode: draft.document.format,
      }).document;
      set({
        loaded: true,
        isDemo: false,
        openingVideo: false,
        busy: false,
        busyLabel: null,
        projectName: draft.projectName,
        fileName: draft.fileName,
        subtitleName: draft.subtitleName,
        media,
        mediaFile: linked.file,
        embeddedSubtitleIndex: draft.embeddedSubtitleIndex ?? null,
        playbackUrl: linked.playbackUrl,
        document,
        glossary: draft.glossary ?? [],
        checkpoints: [],
        sources: [],
        selectedIds: [],
        activeId: document.events[0]?.id ?? null,
        touched: draft.touched ?? {},
        dirty: false,
        saveState: 'saved',
        lastSavedAt: draft.savedAt,
        ...resetHistory(get()),
      });
      usePlaybackStore.getState().setDuration(media?.durationMs ?? durationOf(document));
      usePlaybackStore.getState().setWaveform([]);
      usePlaybackStore.getState().seek(0);
      usePlaybackStore.getState().pause();
      if (linked.file && platform) {
        if (media) {
          loadDisplayWaveform(platform, linked.file, media.durationMs, media.sourceUri);
          scheduleAnalysisIfMissing(platform, linked.file, media);
        }
      }
      toast(
        'Draft restored',
        linked.file
          ? 'Video re-linked from its original path.'
          : 'Open the video again to re-link playback and frame inspection.',
        linked.file ? 'success' : 'info',
      );
      void get().refreshSources();
    },

    hasDraft() {
      return readDraft() !== null;
    },

    async saveProject() {
      const { platform, document, glossary, media } = get();
      if (!platform) return;
      set({ saveState: 'saving' });
      try {
        const payload: PersistedProject = {
          version: 1,
          projectName: get().projectName,
          subtitleName: get().subtitleName,
          fileName: get().fileName,
          document,
          glossary,
          media,
          touched: get().touched,
          embeddedSubtitleIndex: get().embeddedSubtitleIndex,
          savedAt: Date.now(),
        };
        const result = await platform.files.saveProject(get().projectName, JSON.stringify(payload, null, 2));
        if (!result.saved) {
          set({ saveState: 'idle' });
          return;
        }
        set({ saveState: 'saved', lastSavedAt: Date.now(), dirty: false });
        get().writeDraft();
        toast('Project saved', result.name, 'success');
      } catch (error) {
        set({ saveState: 'error' });
        toast('Save failed', error instanceof Error ? error.message : String(error), 'error');
      }
    },

    async loadProject() {
      const { platform } = get();
      if (!platform) return;
      set({ busy: true, busyLabel: 'Opening project…' });
      try {
        const loaded = await platform.files.loadProject();
        if (!loaded) {
          set({ busy: false, busyLabel: null });
          return;
        }
        const parsed = JSON.parse(loaded.json) as PersistedProject;
        if (parsed.version !== 1 || !parsed.document || !Array.isArray(parsed.document.events)) {
          throw new Error('This is not a Subtitle Agent project file.');
        }
        history = new EditHistory();
        await releasePlayback?.().catch(() => undefined);
        releasePlayback = null;
        const linked = await relinkDraftMedia(platform, parsed.media);
        releasePlayback = linked.release ?? null;
        set({
          loaded: true,
          isDemo: false,
          busy: false,
          busyLabel: null,
          projectName: parsed.projectName,
          fileName: parsed.fileName,
          subtitleName: parsed.subtitleName,
          media: linked.media,
          mediaFile: linked.file,
          embeddedSubtitleIndex: parsed.embeddedSubtitleIndex ?? null,
          playbackUrl: linked.playbackUrl,
          document: parsed.document,
          glossary: parsed.glossary ?? [],
          checkpoints: [],
          sources: [],
          selectedIds: [],
          activeId: parsed.document.events[0]?.id ?? null,
          touched: parsed.touched ?? {},
          dirty: false,
          saveState: 'saved',
          lastSavedAt: parsed.savedAt,
          ...resetHistory(get()),
        });
        usePlaybackStore.getState().setDuration(parsed.media?.durationMs ?? durationOf(parsed.document));
        usePlaybackStore.getState().setWaveform([]);
        usePlaybackStore.getState().seek(0);
        usePlaybackStore.getState().pause();
        if (linked.file) {
          if (linked.media) {
            loadDisplayWaveform(platform, linked.file, linked.media.durationMs, linked.media.sourceUri);
            scheduleAnalysisIfMissing(platform, linked.file, linked.media);
          }
        }
        void get().refreshSources();
        toast('Project opened', parsed.projectName, 'success');
      } catch (error) {
        set({ busy: false, busyLabel: null });
        toast('Could not open project', error instanceof Error ? error.message : String(error), 'error');
      }
    },

    async attachSources() {
      const { platform } = get();
      if (!platform) return;
      try {
        const files = await platform.files.pickSourceDocuments();
        if (files.length === 0) return;
        set({ busy: true, busyLabel: 'Indexing source material…' });
        const added: RagSourceInfo[] = [];
        for (const file of files) {
          const extracted = await platform.documents.extract(file);
          const sourceId = `src:${file.name}:${file.size}`;
          const chunks = chunkExtractedDocument(extracted, sourceId, file.name);
          const summary = summarizeChunks(chunks);
          const info: RagSourceInfo = {
            id: sourceId,
            name: file.name,
            format: extracted.format,
            chunkCount: summary.count,
            indexedAt: Date.now(),
            warnings: extracted.warnings,
          };
          await platform.rag.ingestSource(info, chunks);
          added.push(info);
        }
        const sources = await platform.rag.listSources();
        set({ sources, busy: false, busyLabel: null });
        toast(
          added.length === 1 ? 'Source indexed' : `${added.length} sources indexed`,
          added.map((source) => `${source.name} · ${source.chunkCount} chunks`).join(', '),
          'success',
        );
      } catch (error) {
        set({ busy: false, busyLabel: null });
        toast('Could not index source', error instanceof Error ? error.message : String(error), 'error');
      }
    },

    async refreshSources() {
      const { platform } = get();
      if (!platform) return;
      try {
        const sources = await platform.rag.listSources();
        set({ sources });
      } catch {
        // A missing IndexedDB should not break editing.
      }
    },

    async removeSource(id) {
      const { platform } = get();
      if (!platform) return;
      await platform.rag.removeSource(id).catch(() => undefined);
      set({ sources: get().sources.filter((source) => source.id !== id) });
    },

    selectEvent(id, additive = false) {
      const state = get();
      if (!additive) {
        set({ selectedIds: [id], activeId: id });
        return;
      }
      const selected = new Set(state.selectedIds);
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      set({ selectedIds: [...selected], activeId: selected.has(id) ? id : (selected.values().next().value ?? null) });
    },

    focusEvent(id) {
      const event = get().document.events.find((candidate) => candidate.id === id);
      if (!event) return;
      set({ selectedIds: [id], activeId: id });
      usePlaybackStore.getState().seek(event.startMs);
    },

    updateEvent(id, patch, mergeKey) {
      const event = get().document.events.find((candidate) => candidate.id === id);
      if (!event) return;
      commit([{ type: 'update', id, patch: { ...patch, lastModifiedBy: 'user' } }], 'Edit line', {
        mergeKey: mergeKey ?? `line:${id}`,
      });
    },

    async applyAgentEdits(operations, reason, allowDestructive = false) {
      const state = get();
      const safety = assessBatchSafety(state.document, operations);
      if (safety.requiresApproval && !allowDestructive) {
        return {
          applied: false,
          changes: [],
          issues: [],
          requiresApproval: true,
          message: `Blocked: this batch would delete ${safety.deletedCount} lines (${Math.round(
            safety.deletedRatio * 100,
          )}% of the script). Review and confirm before applying.`,
        };
      }
      const result = commit(operations, reason, { agent: true, touchChanges: true });
      if (result.errors.length > 0) {
        return {
          applied: false,
          changes: result.changes,
          issues: result.issues,
          requiresApproval: false,
          message: result.errors.map((error) => error.message).join(' '),
        };
      }
      return {
        applied: true,
        changes: result.changes,
        issues: result.issues,
        requiresApproval: false,
        message: `${result.changes.length} line${result.changes.length === 1 ? '' : 's'} updated.`,
      };
    },

    addLine() {
      const { document } = get();
      const at = usePlaybackStore.getState().currentMs;
      const next = document.events.find((event) => event.startMs > at);
      const start = Math.max(0, Math.round(at));
      const end = Math.min(next?.startMs ?? start + 2200, start + 2200);
      const event = createEvent({
        startMs: start,
        endMs: Math.max(start + 600, end),
        rawText: '',
        style: DEFAULT_STYLE_NAME,
        category: 'dialogue',
        lastModifiedBy: 'user',
      });
      commit([{ type: 'insert', event }], 'Add line');
      set({ selectedIds: [event.id], activeId: event.id, dirty: true });
      scheduleDraft(get);
    },

    deleteSelected() {
      const ids = get().selectedIds;
      if (ids.length === 0) {
        toast('Nothing selected', 'Select one or more lines first.', 'warning');
        return;
      }
      commit(ids.map((id) => ({ type: 'delete' as const, id })), `Delete ${ids.length} line${ids.length === 1 ? '' : 's'}`);
      set({ selectedIds: [], activeId: null });
    },

    deleteEvent(id) {
      const state = get();
      commit([{ type: 'delete', id }], 'Delete line');
      const selection = selectionAfter(
        state.document.events.filter((event) => event.id !== id),
        state.selectedIds.filter((candidate) => candidate !== id),
        state.activeId === id ? null : state.activeId,
      );
      set(selection);
    },

    shiftSelected(deltaMs) {
      const { selectedIds, document } = get();
      if (selectedIds.length === 0) {
        toast('Nothing selected', 'Select lines to shift.', 'warning');
        return;
      }
      const ids = new Set(selectedIds);
      const operations = document.events
        .filter((event) => ids.has(event.id))
        .map((event) => ({
          type: 'update' as const,
          id: event.id,
          patch: {
            startMs: Math.max(0, event.startMs + deltaMs),
            endMs: Math.max(100, event.endMs + deltaMs),
            lastModifiedBy: 'user' as const,
          },
        }));
      commit(operations, `Shift ${deltaMs > 0 ? '+' : ''}${deltaMs} ms`);
    },

    fixOverlaps() {
      const before = get().document;
      const result = resolveOverlaps(before, 250);
      if (result.fixed === 0) {
        toast('No overlaps found', 'Every cue already has clean boundaries.', 'success');
        return;
      }
      const operations: SubtitleOperation[] = [];
      const beforeMap = new Map(before.events.map((event) => [event.id, event]));
      for (const event of result.document.events) {
        const previous = beforeMap.get(event.id);
        if (!previous) continue;
        if (previous.startMs === event.startMs && previous.endMs === event.endMs) continue;
        operations.push({
          type: 'update',
          id: event.id,
          patch: { startMs: event.startMs, endMs: event.endMs, lastModifiedBy: 'user' },
        });
      }
      commit(operations, 'Resolve overlaps');
      toast('Overlaps resolved', `${result.fixed} cue boundary${result.fixed === 1 ? '' : 's'} adjusted.`, 'success');
    },

    async snapToSpeech() {
      const state = get();
      const { platform, media, mediaFile, isDemo } = state;
      if (!platform || !media || !mediaFile || isDemo) {
        toast('Open a video first', 'Speech snapping needs a loaded video with audio.', 'warning');
        return;
      }
      try {
        let segments = media.speechSegments ?? [];
        if (segments.length === 0) {
          set({ busy: true, busyLabel: 'Analyzing speech activity…' });
          try {
            const peaks = await platform.media.extractWaveform(mediaFile, 20);
            segments = speechSegmentsFromPeaks(peaks, 20);
            if (segments.length > 0) {
              const current = get();
              if (current.media?.sourceUri === media.sourceUri) {
                set({
                  media: {
                    ...current.media,
                    speechSegments: segments,
                    speechSource: 'waveform',
                  },
                });
                scheduleDraft(get);
              }
            }
          } finally {
            set({ busy: false, busyLabel: null });
          }
        }
        if (segments.length === 0) {
          toast(
            'No speech detected',
            'The audio looks silent, or this host could not decode it.',
            'warning',
          );
          return;
        }
        const doc = get().document;
        const selected = new Set(get().selectedIds);
        const targets =
          selected.size > 0 ? doc.events.filter((event) => selected.has(event.id)) : doc.events;
        const result = snapEventsToSpeech(targets, segments, {
          lastModifiedBy: 'user',
          maxShiftMs: 400,
          minDurationMs: 350,
        });
        if (result.operations.length === 0) {
          toast(
            'Timing already matches speech',
            `${result.skipped} cue${result.skipped === 1 ? '' : 's'} left unchanged.`,
            'success',
          );
          return;
        }
        commit(result.operations, 'Snap timing to speech');
        toast(
          'Snapped to speech',
          `${result.changed} cue${result.changed === 1 ? '' : 's'} aligned; ${result.skipped} left unchanged.`,
          'success',
        );
      } catch (error) {
        set({ busy: false, busyLabel: null });
        toast(
          'Audio analysis failed',
          error instanceof Error ? error.message : String(error),
          'error',
        );
      }
    },

    convertToAss() {
      const state = get();
      if (state.document.format === 'ass') return;
      const checkpoint = makeCheckpoint(
        state.document,
        state.glossary,
        'Pre-ASS conversion',
        'agent_auto',
      );
      const converted = convertSrtToAss(state.document, {
        width: state.media?.width ?? 1920,
        height: state.media?.height ?? 1080,
        title: state.projectName,
      });
      history = new EditHistory();
      set({
        document: converted,
        checkpoints: [checkpoint, ...state.checkpoints],
        subtitleName: state.subtitleName.replace(/\.srt$/i, '.ass'),
        dirty: true,
        ...resetHistory(get()),
      });
      scheduleDraft(get);
      toast(
        'Converted to ASS',
        'PlayRes matches the video; the import is checkpointed and reversible.',
        'success',
      );
    },

    clearUnusedStyles() {
      const { document } = get();
      const used = new Set(document.events.map((event) => event.style));
      const unused = Object.keys(document.styles).filter((name) => name !== DEFAULT_STYLE_NAME && !used.has(name));
      if (unused.length === 0) {
        toast('No unused styles', 'Every style is referenced by at least one line.', 'success');
        return;
      }
      commit(unused.map((name) => ({ type: 'deleteStyle' as const, name })), 'Clear unused styles');
      toast('Styles cleared', `${unused.length} unused style${unused.length === 1 ? '' : 's'} removed.`, 'success');
    },

    updateStyle(name, patch) {
      const style = get().document.styles[name];
      if (!style) return;
      commit([{ type: 'upsertStyle', style: { ...style, ...patch } }], `Edit ${name} style`, {
        mergeKey: `style:${name}:${Object.keys(patch).join(',')}`,
      });
    },

    undo() {
      const result = history.undo(get().document);
      if (!result) return;
      const selection = selectionAfter(result.document.events, get().selectedIds, get().activeId);
      set({ document: result.document, dirty: true, ...selection, ...syncHistory() });
      scheduleDraft(get);
    },

    redo() {
      const result = history.redo(get().document);
      if (!result) return;
      const selection = selectionAfter(result.document.events, get().selectedIds, get().activeId);
      set({ document: result.document, dirty: true, ...selection, ...syncHistory() });
      scheduleDraft(get);
    },

    createCheckpoint(label) {
      const state = get();
      const checkpoint = makeCheckpoint(state.document, state.glossary, label, 'user');
      set({ checkpoints: [checkpoint, ...state.checkpoints] });
      return checkpoint;
    },

    restoreCheckpoint(id) {
      const checkpoint = get().checkpoints.find((candidate) => candidate.id === id);
      if (!checkpoint) return;
      history = new EditHistory();
      set({
        document: cloneDocument(checkpoint.documentSnapshot),
        glossary: checkpoint.glossarySnapshot,
        selectedIds: [],
        activeId: null,
        dirty: true,
        ...resetHistory(get()),
      });
      scheduleDraft(get);
      toast('Checkpoint restored', checkpoint.label, 'success');
    },

    revertTouch(id) {
      const touch = get().touched[id];
      if (!touch) return;
      const event = get().document.events.find((candidate) => candidate.id === id);
      if (!event) return;
      commit([{ type: 'update', id, patch: { rawText: touch.before, lastModifiedBy: 'user' } }], 'Revert agent line');
      const touched = { ...get().touched };
      delete touched[id];
      set({ touched });
    },

    upsertGlossary(drafts) {
      const result = upsertGlossaryEntries(get().glossary, drafts);
      set({ glossary: result.entries, dirty: true });
      scheduleDraft(get);
      return result;
    },

    toggleGlossaryLock(id, locked) {
      set({ glossary: toggleGlossaryLockIn(get().glossary, id, locked), dirty: true });
      scheduleDraft(get);
    },

    refreshHistory() {
      set(syncHistory());
    },

    writeDraft() {
      persistDraftFrom(get());
    },

    clearDraft() {
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        // Ignore unavailable storage.
      }
    },

    setPlaybackUrl(url) {
      const media = get().media;
      set({ playbackUrl: url, media: media ? { ...media, playbackUrl: url } : null });
    },

    reset() {
      void releasePlayback?.().catch(() => undefined);
      releasePlayback = null;
      history = new EditHistory();
      set({
        loaded: false,
        isDemo: false,
        busy: false,
        busyLabel: null,
        openingVideo: false,
        projectName: 'Untitled project',
        fileName: '',
        subtitleName: 'untitled.ass',
        media: null,
        mediaFile: null,
        embeddedSubtitleIndex: null,
        playbackUrl: '',
        document: createEmptyDocument('ass'),
        glossary: [],
        checkpoints: [],
        sources: [],
        selectedIds: [],
        activeId: null,
        touched: {},
        dirty: false,
        saveState: 'idle',
        ...resetHistory(get()),
      });
    },
  };
});

export type ProjectStore = ProjectState;
export type { PersistedProject };
