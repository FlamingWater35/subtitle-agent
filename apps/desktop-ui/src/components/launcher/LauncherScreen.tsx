import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  Clock3,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  History,
  LockKeyhole,
  Settings,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { getToolsForMode, preflightProvider } from '@subtitle-agent/ai-orchestrator';
import { Brand } from '../Brand.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { useUpdaterStore } from '../../stores/updaterStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { usePlatform } from '../../di/PlatformContext.js';
import { formatDurationLong, formatRelativeTime } from '../../lib/format.js';

export function LauncherScreen() {
  const platform = usePlatform();
  const recent = useProjectStore((state) => state.recent);
  const openDemo = useProjectStore((state) => state.openDemo);
  const openVideo = useProjectStore((state) => state.openVideo);
  const openRecentProject = useProjectStore((state) => state.openRecentProject);
  const openVideoFromRef = useProjectStore((state) => state.openVideoFromRef);
  const importSubtitle = useProjectStore((state) => state.importSubtitle);
  const importSubtitleFromRef = useProjectStore((state) => state.importSubtitleFromRef);
  const resumeDraft = useProjectStore((state) => state.resumeDraft);
  const hasDraft = useProjectStore((state) => state.hasDraft);
  const openDialog = useUiStore((state) => state.openDialog);
  const config = useSettingsStore((state) => state.config);
  const hasKey = useSettingsStore((state) => state.hasKey);
  const initialized = useSettingsStore((state) => state.initialized);
  const updaterPhase = useUpdaterStore((state) => state.phase);
  const updateFound =
    updaterPhase === 'available' ||
    updaterPhase === 'downloading' ||
    updaterPhase === 'ready' ||
    updaterPhase === 'installing';
  const [draftAvailable, setDraftAvailable] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    setDraftAvailable(hasDraft());
  }, [hasDraft]);

  const handleDrop = async (event: React.DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    const isVideo = (file: File) =>
      file.type.startsWith('video/') || /\.(mp4|mkv|webm|mov|m4v|avi)$/i.test(file.name);
    const isSubtitle = (file: File) => /\.(ass|ssa|srt|vtt)$/i.test(file.name);
    const video = files.find(isVideo);
    const subtitle = files.find(isSubtitle);
    try {
      if (video) {
        if (!platform.files.acceptDroppedFile) {
          useUiStore.getState().pushToast({
            title: 'Use the file picker on desktop',
            message: 'Dropped media needs the native picker until Tauri drag/drop is wired.',
            tone: 'info',
          });
          return;
        }
        const ref = await platform.files.acceptDroppedFile(video);
        if (ref) await openVideoFromRef(ref);
      } else if (subtitle) {
        const ref = platform.files.acceptDroppedFile
          ? await platform.files.acceptDroppedFile(subtitle)
          : null;
        if (ref) await importSubtitleFromRef(ref, false);
      } else {
        useUiStore.getState().pushToast({
          title: 'Unsupported drop',
          message: 'Drop a video, or an ASS, SSA, SRT, or VTT subtitle file.',
          tone: 'warning',
        });
      }
    } catch (error) {
      useUiStore.getState().pushToast({
        title: 'Could not open the dropped file',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    }
  };

  const health = useMemo(() => {
    const preflight = preflightProvider(config, hasKey);
    return {
      ready: preflight.ok,
      reason: preflight.reason,
      label: config.name,
      model: config.modelId,
      vision: config.capabilities.vision,
      tools: config.capabilities.toolCalling,
      toolCount: getToolsForMode('ass', false).length,
    };
  }, [config, hasKey]);

  const visibleRecent = recent
    .filter((project, index, list) => list.findIndex((candidate) => candidate.id === project.id) === index)
    .slice(0, 5);

  return (
    <div className="launcher">
      <header className="topbar">
        <Brand />
        <div className="topbar__right" style={{ marginLeft: 'auto' }}>
          <span className="chip chip--soft" title="Everything stays on this machine">
            <ShieldCheck /> Local-first
          </span>
          <button
            type="button"
            className="health"
            onClick={() => openDialog('settings')}
            title={health.ready ? 'Agent provider is ready' : health.reason ?? 'Choose a model'}
          >
            <span
              className={`provider-pill__status${health.ready ? ' provider-pill__status--ready' : ''}`}
            />
            <span className="health__label">
              {initialized ? (
                health.ready ? (
                  <>
                    <strong>{health.label}</strong> · Vision ready
                  </>
                ) : !hasKey ? (
                  <>
                    <strong>{health.label}</strong> · API key required
                  </>
                ) : !health.model ? (
                  'Model required'
                ) : !health.vision ? (
                  'Vision required'
                ) : (
                  'Tool calling required'
                )
              ) : (
                'Provider…'
              )}
            </span>
          </button>
          <button
            type="button"
            className={`icon-btn${updateFound ? ' icon-btn--update' : ''}`}
            aria-label="Provider settings"
            title={updateFound ? 'Provider settings — update available' : 'Provider settings'}
            data-update-available={updateFound ? 'true' : undefined}
            onClick={() => openDialog('settings')}
          >
            <Settings />
            {updateFound ? <span className="update-dot" aria-hidden="true" /> : null}
          </button>
        </div>
      </header>

      <div className="launcher__body">
        <aside className="launcher__rail">
        <div className="launcher__rail-head">
          <span className="eyebrow">Recent sessions</span>
          <History size={13} color="var(--faint)" />
        </div>
        <div className="recent-list">
          {visibleRecent.length === 0 ? (
            <div className="faint" style={{ fontSize: '0.6563rem', padding: '4px 2px' }}>
              No sessions yet.
            </div>
          ) : (
            visibleRecent.map((project) => (
              <button
                type="button"
                key={project.id}
                className={`recent${project.id === 'demo-episode-01' ? ' recent--active' : ''}`}
                onClick={() => void (project.id === 'demo-episode-01' ? openDemo() : openRecentProject(project))}
                title={project.path ?? 'Demo project'}
              >
                <span className="recent__title">{project.name}</span>
                <span className="recent__meta">
                  <span>{project.lineCount} lines</span>
                  <span>·</span>
                  <span>{formatDurationLong(project.durationMs)}</span>
                  <span>·</span>
                  <span>{formatRelativeTime(project.lastOpenedAt)}</span>
                </span>
              </button>
            ))
          )}
        </div>

        {draftAvailable ? (
          <button
            type="button"
            className="recent"
            onClick={() => void resumeDraft()}
            style={{ borderColor: 'var(--cue-line)', background: 'var(--cue-wash)' }}
          >
            <span className="recent__title" style={{ color: 'var(--cue)' }}>
              <Clock3 size={11} /> Resume unsaved draft
            </span>
            <span className="recent__meta">Picks up where autosave left off</span>
          </button>
        ) : null}

        <div className="rail-footer">
          <div className="rail-footer__row">
            <HardDrive size={12} />
            <span>Documents, not uploads</span>
          </div>
          <div className="rail-footer__row">
            <LockKeyhole size={12} />
            <span>Keys in the OS or browser vault</span>
          </div>
          <div className="rail-footer__row">
            <Sparkles size={12} />
            <span>
              Agent tools: {health.tools ? `${health.toolCount} available` : 'tool calls disabled'}
            </span>
          </div>
        </div>
      </aside>

      <main className="launcher__main">
        <div className="launcher__eyebrow">
          <span className="launcher__eyebrow-line" />
          <span className="eyebrow">Local-first subtitle studio · SRT + ASS</span>
        </div>
        <h1>
          Subtitles that sit <em>on</em> the frame, not near it.
        </h1>
        <p className="launcher__lede">
          Frame-accurate playback, lossless ASS editing, and a vision agent that can read the
          scene, place a sign, and check its own work. Your media and keys stay put.
        </p>

        <button
          type="button"
          className={`dropzone${dragActive ? ' dropzone--drag' : ''}`}
          onClick={() => void openVideo()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(event) => void handleDrop(event)}
          aria-label="Choose a video file"
        >
          <span className="dropzone__icon">
            <UploadCloud />
          </span>
          <span className="dropzone__body">
            <span className="dropzone__title">Drop a video, or choose one</span>
            <span className="dropzone__sub">
              MP4, MKV, WebM, MOV. We probe first, then remux only if the player needs it.
            </span>
            <span className="dropzone__formats">
              <span className="pill">1920 × 1080</span>
              <span className="pill">23.976 fps</span>
              <span className="pill">Matroska</span>
              <span className="pill">H.264 / HEVC</span>
            </span>
          </span>
          <span className="dropzone__arrow">
            <ArrowRight size={20} />
          </span>
        </button>

        <div className="attach-row">
          <button
            type="button"
            className="attach"
            onClick={() => void importSubtitle()}
            title="Open an ASS or SRT file without a video"
          >
            <FileText />
            <span>
              <span className="attach__title">Subtitle file</span>
              <span className="attach__hint">ASS, SSA, or SRT — optional</span>
            </span>
            <FolderOpen size={14} style={{ marginLeft: 'auto' }} />
          </button>
          <button
            type="button"
            className="attach"
            onClick={() => {
              useUiStore.getState().pushToast({
                title: 'Attach sources inside a project',
                message: 'Open the demo or a video, then use the Source tab to index a novel, script, or notes.',
                tone: 'info',
              });
            }}
          >
            <BookOpen />
            <span>
              <span className="attach__title">Source material</span>
              <span className="attach__hint">Novel, script, notes — indexed in the workspace</span>
            </span>
            <FolderOpen size={14} style={{ marginLeft: 'auto' }} />
          </button>
        </div>

        <div className="launcher__foot">
          <button type="button" className="demo-link" onClick={() => void openDemo()}>
            <Film size={14} /> Open the demo project
            <ArrowRight size={13} />
          </button>
          <span className="privacy">
            <Check size={12} /> No upload · No telemetry · A demo stage is built in
          </span>
        </div>

        <div className="launcher__ticker" aria-hidden="true">
          <span>SCENE 04 / PLATFORM 3</span>
          <span>00:00:16.700</span>
          <span>ASS · PLAYRES 1920×1080</span>
        </div>
      </main>
      </div>
    </div>
  );
}
