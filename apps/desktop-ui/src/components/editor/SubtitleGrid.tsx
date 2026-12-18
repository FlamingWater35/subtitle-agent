import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, Filter, Plus, Search, Trash2, X } from 'lucide-react';
import { stripAssTags } from '@subtitle-agent/core-domain';
import { useProjectStore } from '../../stores/projectStore.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';
import { formatDuration, truncate } from '../../lib/format.js';
import { stripPreviewText } from '../../lib/preview.js';

const ROW_HEIGHT = 36;
const VIEWPORT_FALLBACK = 300;

export function SubtitleGrid() {
  const document = useProjectStore((state) => state.document);
  const selectedIds = useProjectStore((state) => state.selectedIds);
  const activeId = useProjectStore((state) => state.activeId);
  const selectEvent = useProjectStore((state) => state.selectEvent);
  const focusEvent = useProjectStore((state) => state.focusEvent);
  const addLine = useProjectStore((state) => state.addLine);
  const importSubtitle = useProjectStore((state) => state.importSubtitle);
  const deleteSelected = useProjectStore((state) => state.deleteSelected);
  const [query, setQuery] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(VIEWPORT_FALLBACK);
  const scrollRef = useRef<HTMLDivElement>(null);
  const mode = document.format;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return document.events;
    return document.events.filter((event) => {
      const text = stripAssTags(event.rawText).toLowerCase();
      return (
        text.includes(needle) ||
        event.actor.toLowerCase().includes(needle) ||
        event.style.toLowerCase().includes(needle) ||
        String(event.index + 1) === needle
      );
    });
  }, [document.events, query]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect.height;
      if (height) setViewport(height);
    });
    observer.observe(element);
    setViewport(element.clientHeight || VIEWPORT_FALLBACK);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!activeId) return;
    const element = scrollRef.current;
    if (!element) return;
    const index = filtered.findIndex((event) => event.id === activeId);
    if (index < 0) return;
    const top = index * ROW_HEIGHT;
    if (top < element.scrollTop || top + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
      element.scrollTo({
        top: Math.max(0, top - element.clientHeight / 2 + ROW_HEIGHT / 2),
        behavior: 'smooth',
      });
    }
  }, [activeId, filtered]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 6);
  const end = Math.min(filtered.length, start + Math.ceil(viewport / ROW_HEIGHT) + 12);
  const visible = filtered.slice(start, end);
  const selected = new Set(selectedIds);

  // Return only the active cue id from the store so the virtualized grid
  // re-renders when playback crosses a cue boundary, not on every time tick.
  const playingEventId = usePlaybackStore((state) =>
    document.events.find(
      (event) => event.startMs <= state.currentMs && event.endMs > state.currentMs,
    )?.id ?? null,
  );

  return (
    <section className="editor-card" aria-label="Subtitle grid">
      <div className="editor-toolbar">
        <div className="editor-toolbar__title">
          Subtitles
          <span className="editor-toolbar__count">
            {filtered.length === document.events.length
              ? `${document.events.length} ${document.events.length === 1 ? 'line' : 'lines'}`
              : `${filtered.length} of ${document.events.length}`}
          </span>
          {selected.size > 0 ? (
            <span className="chip chip--soft" style={{ height: 20, fontSize: '0.5625rem' }}>
              {selected.size} selected
            </span>
          ) : null}
        </div>
        <div className="editor-search">
          <Search />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter text, actor, style…"
            aria-label="Filter subtitles"
          />
          {query ? (
            <button
              type="button"
              className="icon-btn"
              style={{ position: 'absolute', right: 1, top: 1, width: 24, height: 24 }}
              aria-label="Clear filter"
              onClick={() => setQuery('')}
            >
              <X size={11} />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Import subtitles"
          title="Import an ASS or SRT file, replacing this document"
          onClick={() => void importSubtitle()}
        >
          <FileUp />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Add subtitle line"
          title="Add line at playhead"
          onClick={addLine}
        >
          <Plus />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Delete selected lines"
          title="Delete selected lines"
          disabled={selected.size === 0}
          onClick={deleteSelected}
        >
          <Trash2 />
        </button>
      </div>

      <div className={`grid__header${mode === 'srt' ? ' grid__header--srt' : ''}`}>
        <span />
        <span>#</span>
        <span>Start</span>
        <span>End</span>
        <span>Dur</span>
        {mode === 'ass' ? <span>Style</span> : null}
        <span>Text</span>
      </div>

      <div
        className="grid__scroll"
        ref={scrollRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {filtered.length === 0 ? (
          <div className="grid__empty">
            {document.events.length === 0 ? (
              <>
                <strong>No subtitle lines yet</strong>
                <span>
                  Add a line, import a subtitle, or load an embedded text track from the export
                  dialog.
                </span>
                <button type="button" className="btn" onClick={() => void importSubtitle()}>
                  <FileUp /> Import subtitles
                </button>
              </>
            ) : (
              <>
                <strong>No lines match “{query}”</strong>
                Clear the filter to see all {document.events.length} cues.
              </>
            )}
          </div>
        ) : (
          <div className="grid__spacer" style={{ height: filtered.length * ROW_HEIGHT }}>
            {visible.map((event, offset) => {
              const index = start + offset;
              const isSelected = selected.has(event.id);
              const isAgent = event.lastModifiedBy === 'agent' || Boolean(useProjectStore.getState().touched[event.id]);
              const isPlaying = event.id === playingEventId;
              const styleName = event.style;
              const styleClass =
                styleName === 'Sign'
                  ? ' grid__style-badge--sign'
                  : styleName === 'Thought'
                    ? ' grid__style-badge--thought'
                    : '';
              return (
                <div
                  key={event.id}
                  className={[
                    'grid__row',
                    isSelected ? 'grid__row--selected' : '',
                    isAgent ? 'grid__row--agent' : '',
                    event.isComment ? 'grid__row--comment' : '',
                    mode === 'srt' ? 'grid__row--srt' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{
                    top: index * ROW_HEIGHT,
                    gridTemplateColumns:
                      mode === 'srt'
                        ? '28px 38px 100px 100px 56px minmax(160px, 1fr)'
                        : '28px 38px 100px 100px 56px 92px minmax(160px, 1fr)',
                    background: isPlaying && !isSelected ? '#191d25' : undefined,
                  }}
                  onClick={() => selectEvent(event.id, false)}
                  onDoubleClick={() => focusEvent(event.id)}
                  role="row"
                  aria-selected={isSelected}
                  tabIndex={0}
                  onKeyDown={(keyEvent) => {
                    if (keyEvent.key === 'Enter') focusEvent(event.id);
                    if (keyEvent.key === ' ') {
                      keyEvent.preventDefault();
                      selectEvent(event.id, true);
                    }
                  }}
                >
                  <span className="grid__check" onClick={(click) => click.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      aria-label={`Select line ${event.index + 1}`}
                      onChange={() => selectEvent(event.id, true)}
                    />
                  </span>
                  <span className="grid__index">
                    {isPlaying ? <span className="dot" style={{ color: 'var(--cue)' }} /> : null}{' '}
                    {String(event.index + 1).padStart(2, '0')}
                  </span>
                  <span className="grid__time">{formatDuration(event.startMs)}</span>
                  <span className="grid__time grid__time--end">{formatDuration(event.endMs)}</span>
                  <span className="grid__dur">{formatDuration(event.endMs - event.startMs)}</span>
                  {mode === 'ass' ? (
                    <span className="grid__style">
                      <span className={`grid__style-badge${styleClass}`}>{styleName}</span>
                    </span>
                  ) : null}
                  <span className="grid__text">
                    {event.rawText.trim().startsWith('{') ? (
                      <span className="grid__text-tag">
                        {truncate(event.rawText.match(/^\{[^}]*\}/)?.[0] ?? '', 26)}{' '}
                      </span>
                    ) : null}
                    {truncate(stripPreviewText(event.rawText), 160) || (
                      <span className="faint">— empty line —</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {filtered.length > 0 && end < filtered.length ? (
        <div className="grid__more" aria-hidden="true">
          {filtered.length - end} more lines · virtualized
        </div>
      ) : null}
      <div className="save-state" style={{ padding: '4px 9px', borderTop: '1px solid var(--hairline)' }}>
        <Filter size={9} /> Virtual list · {mode === 'ass' ? 'styles + layers visible' : 'SRT-safe columns'} · double-click a row to seek
      </div>
    </section>
  );
}
