import {
  Clock3,
  Download,
  History,
  Redo2,
  Settings,
  Undo2,
} from 'lucide-react';
import { Brand } from '../Brand.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { useUpdaterStore } from '../../stores/updaterStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { formatRelativeTime } from '../../lib/format.js';
import { preflightProvider } from '@subtitle-agent/ai-orchestrator';

export function TopBar() {
  const projectName = useProjectStore((state) => state.projectName);
  const fileName = useProjectStore((state) => state.fileName);
  const subtitleName = useProjectStore((state) => state.subtitleName);
  const document = useProjectStore((state) => state.document);
  const dirty = useProjectStore((state) => state.dirty);
  const saveState = useProjectStore((state) => state.saveState);
  const lastSavedAt = useProjectStore((state) => state.lastSavedAt);
  const canUndo = useProjectStore((state) => state.canUndo);
  const canRedo = useProjectStore((state) => state.canRedo);
  const undoLabel = useProjectStore((state) => state.undoLabel);
  const undo = useProjectStore((state) => state.undo);
  const redo = useProjectStore((state) => state.redo);
  const reset = useProjectStore((state) => state.reset);
  const openDialog = useUiStore((state) => state.openDialog);
  const config = useSettingsStore((state) => state.config);
  const hasKey = useSettingsStore((state) => state.hasKey);
  const updaterPhase = useUpdaterStore((state) => state.phase);
  const updateFound =
    updaterPhase === 'available' ||
    updaterPhase === 'downloading' ||
    updaterPhase === 'ready' ||
    updaterPhase === 'installing';
  const ready = preflightProvider(config, hasKey).ok;

  return (
    <header className="topbar">
      <button
        type="button"
        onClick={() => {
          if (dirty && !window.confirm('Leave this project? The current draft is autosaved.')) return;
          reset();
        }}
        style={{ background: 'none', border: 0, padding: 0 }}
        title="Back to projects"
        aria-label="Back to projects"
      >
        <Brand />
      </button>

      <div className="project-head">
        <span className="project-head__title" title={projectName}>
          {projectName}
        </span>
        <span className="project-head__sep">/</span>
        <span className="project-head__file">
          {fileName || 'No video linked'} · {subtitleName}
        </span>
        <span className={`pill pill--${document.format === 'ass' ? 'ass' : 'srt'}`}>
          {document.format.toUpperCase()}
        </span>
        <span className={`save-state${dirty ? ' save-state--dirty' : ''}`}>
          <span className="dot" style={{ color: dirty ? 'var(--cue)' : 'var(--good)' }} />
          {saveState === 'saving'
            ? 'Saving…'
            : dirty
              ? 'Unsaved edits'
              : lastSavedAt
                ? `Saved ${formatRelativeTime(lastSavedAt)}`
                : 'Ready'}
        </span>
      </div>

      <div className="topbar__right">
        <button
          type="button"
          className="health"
          onClick={() => openDialog('settings')}
          title={ready ? 'Vision model ready' : hasKey ? 'Enable vision and tool calling' : 'Add an API key in settings'}
        >
          <span className={`provider-pill__status${ready ? ' provider-pill__status--ready' : ''}`} />
          <span className="health__label">
            {ready
              ? `${config.name} · Ready`
              : !hasKey
                ? 'API key required'
                : config.capabilities.vision
                  ? 'Tools required'
                  : 'Vision required'}
          </span>
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={canUndo ? `Undo ${undoLabel ?? ''}` : 'Nothing to undo'}
          title={canUndo ? `Undo ${undoLabel ?? ''}` : 'Nothing to undo'}
          disabled={!canUndo}
          onClick={() => undo()}
        >
          <Undo2 />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Redo"
          title="Redo"
          disabled={!canRedo}
          onClick={() => redo()}
        >
          <Redo2 />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Checkpoints and history"
          title="Checkpoints and history"
          onClick={() => openDialog('history')}
        >
          <History />
        </button>
        <button
          type="button"
          className={`icon-btn${updateFound ? ' icon-btn--update' : ''}`}
          aria-label="Settings"
          title={updateFound ? 'Settings — update available' : 'Settings'}
          data-update-available={updateFound ? 'true' : undefined}
          onClick={() => openDialog('settings')}
        >
          <Settings />
          {updateFound ? <span className="update-dot" aria-hidden="true" /> : null}
        </button>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => openDialog('export')}
          title="Export subtitles (Ctrl/Cmd + E)"
        >
          <Download /> Export
        </button>
      </div>
    </header>
  );
}
