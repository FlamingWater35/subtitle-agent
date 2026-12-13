import { useState } from 'react';
import {
  BookOpen,
  FileSearch,
  FileText,
  Plus,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { RagHit } from '@subtitle-agent/platform-ports';
import { usePlatform } from '../../di/PlatformContext.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { formatRelativeTime } from '../../lib/format.js';

export function SourcePanel() {
  const platform = usePlatform();
  const sources = useProjectStore((state) => state.sources);
  const attachSources = useProjectStore((state) => state.attachSources);
  const removeSource = useProjectStore((state) => state.removeSource);
  const busy = useProjectStore((state) => state.busy);
  const busyLabel = useProjectStore((state) => state.busyLabel);
  const pushToast = useUiStore((state) => state.pushToast);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<RagHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  const search = async () => {
    if (!query.trim() || sources.length === 0) return;
    setSearching(true);
    try {
      const result = await platform.rag.search(query.trim(), null, { topK: 4 });
      setHits(result);
    } catch (error) {
      pushToast({
        title: 'Retrieval failed',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="dock__scroll">
      <div className="panel-head">
        <div className="panel-head__row">
          <h2>Source material</h2>
          <span className="panel-head__count">{sources.length} indexed</span>
          <div className="panel-head__actions">
            <button
              type="button"
              className="icon-btn"
              aria-label="Add source documents"
              title="Add .txt, .md, .epub, or .pdf"
              onClick={() => void attachSources()}
              disabled={busy}
            >
              <Plus />
            </button>
          </div>
        </div>
        <p>
          Chapter-aware chunks with BM25 + optional vectors. Retrieval stays local and is fused
          with reciprocal rank fusion.
        </p>
      </div>

      {busy ? (
        <div className="form-note" style={{ marginBottom: 9 }}>
          <UploadCloud />
          <span>{busyLabel ?? 'Working…'}</span>
        </div>
      ) : null}

      {sources.length === 0 ? (
        <div className="empty">
          <div className="empty__icon">
            <BookOpen />
          </div>
          <strong>No source material indexed</strong>
          Attach a novel, shooting script, or notes. The agent can then search exact spellings and
          lore while translating.
          <div style={{ marginTop: 12 }}>
            <button type="button" className="btn btn--primary" onClick={() => void attachSources()} disabled={busy}>
              <Plus /> Add source material
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="gloss-list">
            {sources.map((source) => (
              <article className="source" key={source.id}>
                <div className="source__top">
                  <span className="source__icon">
                    <FileText />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="source__name">{source.name}</div>
                    <div className="source__meta">
                      {source.format.toUpperCase()} · {source.chunkCount} chunks ·{' '}
                      {formatRelativeTime(source.indexedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="source__remove"
                    aria-label={`Remove ${source.name}`}
                    onClick={() => void removeSource(source.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                {source.warnings.length > 0 ? (
                  <div className="form-note form-note--warn" style={{ marginTop: 7, padding: '6px 7px', fontSize: '0.5625rem' }}>
                    <FileSearch />
                    <span>{source.warnings[0]}</span>
                  </div>
                ) : null}
              </article>
            ))}
          </div>

          <div style={{ marginTop: 12 }}>
            <div className="search" style={{ marginBottom: 6 }}>
              <Search />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void search();
                }}
                placeholder="Test retrieval — “platform 3”, “終電”…"
                aria-label="Test source retrieval"
              />
            </div>
            <button
              type="button"
              className="btn btn--sm"
              style={{ width: '100%' }}
              onClick={() => void search()}
              disabled={searching || !query.trim()}
            >
              <FileSearch /> {searching ? 'Searching…' : 'Search indexed chunks'}
            </button>
            {hits ? (
              <div className="source__hits">
                {hits.length === 0 ? (
                  <div className="faint" style={{ fontSize: '0.625rem', padding: 4 }}>
                    No chunks matched this query.
                  </div>
                ) : (
                  hits.map((hit) => (
                    <div className="hit" key={hit.chunk.id}>
                      <div className="hit__title">
                        {hit.chunk.chapterTitle} · {hit.chunk.sourceName} · {hit.score.toFixed(3)}
                      </div>
                      <div className="hit__text">{hit.chunk.text}</div>
                    </div>
                  ))
                )}
                <button type="button" className="toast__action" onClick={() => setHits(null)}>
                  Clear results
                </button>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}