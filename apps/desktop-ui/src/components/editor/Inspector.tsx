import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Clock3,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  ALIGNMENTS,
  assColorToCss,
  cssColorToAssColor,
  parseTimeToMs,
  type SubtitleEvent,
} from '@subtitle-agent/core-domain';
import { useProjectStore } from '../../stores/projectStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { formatDuration } from '../../lib/format.js';
import { stripPreviewText } from '../../lib/preview.js';
import { AssTools } from './AssTools.js';

function TimeField({
  label,
  value,
  onCommit,
  step = 10,
}: {
  label: string;
  value: number;
  onCommit: (next: number) => void;
  step?: number;
}) {
  const [draft, setDraft] = useState(formatDuration(value));

  useEffect(() => {
    setDraft(formatDuration(value));
  }, [value]);

  const commit = () => {
    const parsed = parseTimeToMs(draft);
    if (parsed === null) {
      setDraft(formatDuration(value));
      return;
    }
    onCommit(parsed);
  };

  return (
    <div className="field time-field">
      <label htmlFor={`time-${label}`}>{label}</label>
      <input
        id={`time-${label}`}
        className="input input--mono"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur();
          }
        }}
        spellCheck={false}
      />
      <div className="time-field__nudge">
        <button
          type="button"
          aria-label={`${label} earlier`}
          onClick={() => onCommit(Math.max(0, value - step))}
        >
          −
        </button>
        <button
          type="button"
          aria-label={`${label} later`}
          onClick={() => onCommit(value + step)}
        >
          +
        </button>
      </div>
    </div>
  );
}

function LineInspector({ event }: { event: SubtitleEvent }) {
  const document = useProjectStore((state) => state.document);
  const updateEvent = useProjectStore((state) => state.updateEvent);
  const focusEvent = useProjectStore((state) => state.focusEvent);
  const deleteSelected = useProjectStore((state) => state.deleteSelected);
  const selectedIds = useProjectStore((state) => state.selectedIds);
  const touched = useProjectStore((state) => state.touched);
  const hasTouch = Boolean(touched[event.id]);
  const styleNames = Object.keys(document.styles);

  return (
    <div className="line-form">
      <div className="line-form__main">
        <div className="line-form__row">
          <TimeField
            label="Start"
            value={event.startMs}
            onCommit={(next) =>
              updateEvent(
                event.id,
                { startMs: Math.max(0, Math.min(next, event.endMs - 100)) },
                `time:${event.id}:start`,
              )
            }
            step={10}
          />
          <TimeField
            label="End"
            value={event.endMs}
            onCommit={(next) =>
              updateEvent(
                event.id,
                { endMs: Math.max(event.startMs + 100, next) },
                `time:${event.id}:end`,
              )
            }
            step={10}
          />
          <div className="field" style={{ flex: '0 0 88px' }}>
            <span className="field-label">Duration</span>
            <div className="input input--mono" style={{ lineHeight: '27px', color: 'var(--faint)' }}>
              {formatDuration(event.endMs - event.startMs)}
            </div>
          </div>
          <button
            type="button"
            className="btn btn--sm"
            style={{ marginTop: 12 }}
            onClick={() => focusEvent(event.id)}
          >
            <Clock3 /> Seek
          </button>
        </div>

        <div className="field">
          <label htmlFor={`text-${event.id}`}>Text / override tags</label>
          <textarea
            id={`text-${event.id}`}
            className="textarea textarea--mono"
            value={event.rawText}
            onChange={(change) =>
              updateEvent(event.id, { rawText: change.target.value }, `text:${event.id}`)
            }
            placeholder="Dialogue, or {\pos(x,y)}typeset sign"
            spellCheck={false}
          />
        </div>
        <AssTools event={event} format={document.format} />
        <div className="line-form__row" style={{ color: 'var(--faint)', fontSize: 9.5 }}>
          <span>{stripPreviewText(event.rawText).length} visible chars</span>
          <span>·</span>
          <span>{event.rawText.includes('{') ? 'override tags present' : 'plain text'}</span>
          <span>·</span>
          <span>
            id <span className="mono">{event.id.slice(0, 8)}</span>
          </span>
        </div>
      </div>

      <div className="inspector__side">
        {document.format === 'ass' ? (
          <div className="field">
            <label htmlFor={`style-${event.id}`}>Style</label>
            <select
              id={`style-${event.id}`}
              className="input"
              value={event.style}
              onChange={(change) => updateEvent(event.id, { style: change.target.value })}
            >
              {styleNames.map((name) => (
                <option value={name} key={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="inspector__side-row">
          <div className="field">
            <label htmlFor={`actor-${event.id}`}>Actor</label>
            <input
              id={`actor-${event.id}`}
              className="input"
              value={event.actor}
              onChange={(change) => updateEvent(event.id, { actor: change.target.value }, `actor:${event.id}`)}
              placeholder="Speaker"
            />
          </div>
          <div className="field">
            <label htmlFor={`category-${event.id}`}>Category</label>
            <select
              id={`category-${event.id}`}
              className="input"
              value={event.category}
              onChange={(change) => updateEvent(event.id, { category: change.target.value as SubtitleEvent['category'] })}
            >
              <option value="dialogue">Dialogue</option>
              <option value="sign">Sign</option>
              <option value="karaoke">Karaoke</option>
              <option value="note">Note</option>
            </select>
          </div>
        </div>
        <div className="inspector__side-row">
          <label className="switch">
            <input
              type="checkbox"
              checked={event.isComment}
              onChange={(change) => updateEvent(event.id, { isComment: change.target.checked })}
            />
            Comment line
          </label>
          <button
            type="button"
            className="btn btn--sm btn--danger"
            onClick={() => {
              if (selectedIds.length > 1) deleteSelected();
              else useProjectStore.getState().deleteEvent(event.id);
            }}
            title="Delete the selected line(s)"
          >
            <Trash2 /> Delete
          </button>
        </div>
        {hasTouch ? (
          <div className="form-note" style={{ padding: '6px 7px', fontSize: 9.5 }}>
            <Sparkles />
            <span>
              Agent touched this line.{' '}
              <button
                type="button"
                className="toast__action"
                onClick={() => useProjectStore.getState().revertTouch(event.id)}
              >
                Revert line
              </button>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function StyleInspector({ event }: { event: SubtitleEvent }) {
  const document = useProjectStore((state) => state.document);
  const updateStyle = useProjectStore((state) => state.updateStyle);
  const convertToAss = useProjectStore((state) => state.convertToAss);
  const style = document.styles[event.style] ?? document.styles.Default;
  const [styleName, setStyleName] = useState(style?.name ?? 'Default');

  useEffect(() => {
    setStyleName(style?.name ?? 'Default');
  }, [style?.name]);

  if (document.format === 'srt') {
    return (
      <div className="inspector__empty">
        <div>
          <strong>SRT has no style table</strong>
          Convert to ASS to unlock fonts, positioning, sign typesetting, and animation.
          <div style={{ marginTop: 12 }}>
            <button type="button" className="btn btn--primary" onClick={convertToAss}>
              <Zap /> Convert to ASS
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!style) {
    return <div className="inspector__empty">Select a line to inspect its style.</div>;
  }

  const patch = (next: Partial<typeof style>) => updateStyle(style.name, next);

  return (
    <div>
      <div className="line-form__row" style={{ marginBottom: 8 }}>
        <div className="field" style={{ maxWidth: 150 }}>
          <label htmlFor="style-select">Style table</label>
          <select
            id="style-select"
            className="input"
            value={styleName}
            onChange={(change) => {
              setStyleName(change.target.value);
              useProjectStore.getState().updateEvent(event.id, { style: change.target.value });
            }}
          >
            {Object.keys(document.styles).map((name) => (
              <option value={name} key={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <span className="chip chip--soft">
          <Wand2 /> PlayRes {document.scriptInfo.playResX} × {document.scriptInfo.playResY}
        </span>
        <span className="chip chip--soft">ASS &HBBGGRR colors</span>
      </div>

      <div className="style-grid">
        <div className="field field--wide">
          <label htmlFor="style-font">Font family</label>
          <input
            id="style-font"
            className="input"
            value={style.fontName}
            onChange={(change) => patch({ fontName: change.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="style-size">Size</label>
          <input
            id="style-size"
            className="input input--mono"
            type="number"
            min={6}
            max={400}
            value={style.fontSize}
            onChange={(change) => patch({ fontSize: Math.max(1, Number(change.target.value) || 1) })}
          />
        </div>
        <div className="field">
          <label htmlFor="style-align">Alignment</label>
          <select
            id="style-align"
            className="input"
            value={style.alignment}
            onChange={(change) => patch({ alignment: Number(change.target.value) as typeof style.alignment })}
          >
            {ALIGNMENTS.map((alignment) => (
              <option value={alignment} key={alignment}>
                {alignment} · {['bottom', 'bottom', 'bottom', 'middle', 'middle', 'middle', 'top', 'top', 'top'][alignment - 1]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="style-outline">Outline</label>
          <input
            id="style-outline"
            className="input input--mono"
            type="number"
            min={0}
            max={20}
            step={0.5}
            value={style.outline}
            onChange={(change) => patch({ outline: Number(change.target.value) || 0 })}
          />
        </div>
        <div className="field">
          <label htmlFor="style-shadow">Shadow</label>
          <input
            id="style-shadow"
            className="input input--mono"
            type="number"
            min={0}
            max={20}
            step={0.5}
            value={style.shadow}
            onChange={(change) => patch({ shadow: Number(change.target.value) || 0 })}
          />
        </div>
        <div className="field field--wide">
          <label htmlFor="style-primary">Primary color</label>
          <div className="color-input">
            <input
              id="style-primary"
              type="color"
              value={assColorToCss(style.primaryColor)}
              onChange={(change) => patch({ primaryColor: cssColorToAssColor(change.target.value) })}
            />
            <input
              className="input"
              value={style.primaryColor}
              onChange={(change) => patch({ primaryColor: change.target.value })}
              spellCheck={false}
            />
          </div>
        </div>
        <div className="field field--wide">
          <label htmlFor="style-outline-color">Outline color</label>
          <div className="color-input">
            <input
              id="style-outline-color"
              type="color"
              value={assColorToCss(style.outlineColor)}
              onChange={(change) => patch({ outlineColor: cssColorToAssColor(change.target.value) })}
            />
            <input
              className="input"
              value={style.outlineColor}
              onChange={(change) => patch({ outlineColor: change.target.value })}
              spellCheck={false}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="style-margin-l">Margin L</label>
          <input
            id="style-margin-l"
            className="input input--mono"
            type="number"
            value={style.marginL}
            onChange={(change) => patch({ marginL: Number(change.target.value) || 0 })}
          />
        </div>
        <div className="field">
          <label htmlFor="style-margin-r">Margin R</label>
          <input
            id="style-margin-r"
            className="input input--mono"
            type="number"
            value={style.marginR}
            onChange={(change) => patch({ marginR: Number(change.target.value) || 0 })}
          />
        </div>
        <div className="field">
          <label htmlFor="style-margin-v">Margin V</label>
          <input
            id="style-margin-v"
            className="input input--mono"
            type="number"
            value={style.marginV}
            onChange={(change) => patch({ marginV: Number(change.target.value) || 0 })}
          />
        </div>
        <div className="field">
          <span className="field-label">Emphasis</span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', height: 27 }}>
            <label className="switch">
              <input
                type="checkbox"
                checked={style.bold}
                onChange={(change) => patch({ bold: change.target.checked })}
              />
              Bold
            </label>
            <label className="switch">
              <input
                type="checkbox"
                checked={style.italic}
                onChange={(change) => patch({ italic: change.target.checked })}
              />
              Italic
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}

function DiffInspector({ event }: { event: SubtitleEvent }) {
  const touched = useProjectStore((state) => state.touched[event.id]);
  const revertTouch = useProjectStore((state) => state.revertTouch);
  const setInspectorTab = useUiStore((state) => state.setInspectorTab);

  if (!touched) {
    return (
      <div className="diff__empty">
        <strong style={{ display: 'block', color: 'var(--muted)', marginBottom: 4 }}>
          No agent edit on this line
        </strong>
        Agent changes appear here as a before/after diff. Nothing is overwritten silently.
        <div style={{ marginTop: 10 }}>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setInspectorTab('line')}
          >
            Back to line
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="diff">
        <div className="diff__pane">
          <div className="diff__head">
            <span>Before · import</span>
          </div>
          <div className="diff__body">{touched.before || '— empty —'}</div>
        </div>
        <div className="diff__pane">
          <div className="diff__head">
            <span>After · agent</span>
            <Check size={10} color="var(--good)" />
          </div>
          <div className="diff__body" style={{ borderLeft: '2px solid rgba(34,197,94,.4)' }}>
            {touched.after}
          </div>
        </div>
      </div>
      <div className="line-form__row" style={{ marginTop: 8 }}>
        <span className="chip chip--soft">
          <Sparkles /> Agent edit · {new Date(touched.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
        <button type="button" className="btn btn--sm" onClick={() => setInspectorTab('line')}>
          Edit line <ArrowRight />
        </button>
        <button type="button" className="btn btn--sm btn--danger" onClick={() => revertTouch(event.id)}>
          <RotateCcw /> Revert line
        </button>
      </div>
    </div>
  );
}

export function Inspector() {
  const document = useProjectStore((state) => state.document);
  const activeId = useProjectStore((state) => state.activeId);
  const tab = useUiStore((state) => state.inspectorTab);
  const setTab = useUiStore((state) => state.setInspectorTab);
  const touched = useProjectStore((state) => state.touched);
  const event = useMemo(
    () => document.events.find((candidate) => candidate.id === activeId) ?? null,
    [document.events, activeId],
  );
  const changeCount = Object.keys(touched).length;

  return (
    <section className="inspector" aria-label="Line and style inspector">
      <div className="inspector__head">
        <button
          type="button"
          className={`inspector__tab${tab === 'line' ? ' inspector__tab--active' : ''}`}
          onClick={() => setTab('line')}
        >
          Line
        </button>
        <button
          type="button"
          className={`inspector__tab${tab === 'style' ? ' inspector__tab--active' : ''}`}
          onClick={() => setTab('style')}
        >
          Style
        </button>
        <button
          type="button"
          className={`inspector__tab${tab === 'diff' ? ' inspector__tab--active' : ''}`}
          onClick={() => setTab('diff')}
        >
          Diff{changeCount ? ` · ${changeCount}` : ''}
        </button>
        <span className="inspector__meta">
          {event
            ? `LINE ${String(event.index + 1).padStart(2, '0')} · ${event.style.toUpperCase()} · ${document.format.toUpperCase()}`
            : 'NO LINE SELECTED'}
        </span>
      </div>
      <div className="inspector__body">
        {!event ? (
          <div className="inspector__empty">
            <div>
              <strong>Select a line to inspect it</strong>
              Click a row, or press <span className="mono">Enter</span> on a focused row to seek.
            </div>
          </div>
        ) : tab === 'line' ? (
          <LineInspector event={event} />
        ) : tab === 'style' ? (
          <StyleInspector event={event} />
        ) : (
          <DiffInspector event={event} />
        )}
      </div>
    </section>
  );
}