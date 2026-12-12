import { useState } from 'react';
import {
  Check,
  Clock3,
  History,
  Plus,
  Redo2,
  RotateCcw,
  ShieldCheck,
  Undo2,
  User,
  Wand2,
} from 'lucide-react';
import { useProjectStore } from '../../stores/projectStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { Modal } from '../ui/Modal.js';

export function HistoryModal() {
  const closeDialog = useUiStore((state) => state.closeDialog);
  const checkpoints = useProjectStore((state) => state.checkpoints);
  const createCheckpoint = useProjectStore((state) => state.createCheckpoint);
  const restoreCheckpoint = useProjectStore((state) => state.restoreCheckpoint);
  const undo = useProjectStore((state) => state.undo);
  const redo = useProjectStore((state) => state.redo);
  const canUndo = useProjectStore((state) => state.canUndo);
  const canRedo = useProjectStore((state) => state.canRedo);
  const undoLabel = useProjectStore((state) => state.undoLabel);
  const [label, setLabel] = useState('');

  const add = () => {
    createCheckpoint(label.trim() || 'Manual checkpoint');
    setLabel('');
  };

  return (
    <Modal
      title="Checkpoints & history"
      description="Patch-based undo is granular. Checkpoints restore the entire document and glossary."
      onClose={closeDialog}
      footer={
        <>
          <span className="modal__foot-note">
            <ShieldCheck /> Checkpoints are local snapshots; media is never duplicated.
          </span>
          <span className="modal__foot-spacer" />
          <button type="button" className="btn btn--quiet" onClick={closeDialog}>
            Close
          </button>
          <button type="button" className="btn btn--primary" onClick={add}>
            <Plus /> Create checkpoint
          </button>
        </>
      }
    >
      <div className="line-form__row" style={{ marginBottom: 13 }}>
        <input
          className="input"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder="Checkpoint label — e.g. Before sign pass"
          aria-label="Checkpoint label"
          onKeyDown={(event) => {
            if (event.key === 'Enter') add();
          }}
        />
        <button type="button" className="btn" onClick={add}>
          <Plus /> Snapshot
        </button>
      </div>

      <div className="form-note" style={{ marginBottom: 12 }}>
        <History />
        <span>
          Current history: {canUndo ? `undo “${undoLabel ?? 'edit'}”` : 'no undo entries'}
          {canRedo ? ' · redo available' : ''}. Every agent batch records inverse operations before
          it commits.
        </span>
      </div>

      <div className="line-form__row" style={{ marginBottom: 13 }}>
        <button type="button" className="btn" onClick={undo} disabled={!canUndo}>
          <Undo2 /> Undo {undoLabel ? `· ${undoLabel}` : ''}
        </button>
        <button type="button" className="btn" onClick={redo} disabled={!canRedo}>
          <Redo2 /> Redo
        </button>
      </div>

      {checkpoints.length === 0 ? (
        <div className="empty">
          <div className="empty__icon">
            <Clock3 />
          </div>
          <strong>No checkpoints yet</strong>
          Create one before a risky pass, or let the agent create an automatic checkpoint before a
          large refactor.
        </div>
      ) : (
        <div className="checkpoint-list">
          {checkpoints.map((checkpoint) => (
            <article className="checkpoint" key={checkpoint.id}>
              <span className="checkpoint__icon">
                {checkpoint.createdBy === 'agent_auto' ? <Wand2 /> : <User />}
              </span>
              <div>
                <div className="checkpoint__title">{checkpoint.label}</div>
                <div className="checkpoint__meta">
                  {new Date(checkpoint.createdAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  · {checkpoint.documentSnapshot.events.length} lines ·{' '}
                  {checkpoint.createdBy === 'agent_auto' ? 'automatic' : 'user'} ·{' '}
                  {Object.keys(checkpoint.documentSnapshot.styles).length} styles
                </div>
              </div>
              <div className="checkpoint__actions">
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    restoreCheckpoint(checkpoint.id);
                    closeDialog();
                  }}
                >
                  <RotateCcw /> Restore
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </Modal>
  );
}