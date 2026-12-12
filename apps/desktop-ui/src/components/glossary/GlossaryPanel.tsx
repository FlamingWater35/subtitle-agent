import { useMemo, useState } from 'react';
import {
  Check,
  Lock,
  Plus,
  Search,
  Shapes,
  Unlock,
  X,
} from 'lucide-react';
import type { GlossaryEntry } from '@subtitle-agent/core-domain';
import { useProjectStore } from '../../stores/projectStore.js';
import { useUiStore } from '../../stores/uiStore.js';

const CATEGORIES: GlossaryEntry['category'][] = [
  'character',
  'location',
  'honorific',
  'term',
  'sign_convention',
];

export function GlossaryPanel() {
  const glossary = useProjectStore((state) => state.glossary);
  const upsertGlossary = useProjectStore((state) => state.upsertGlossary);
  const toggleLock = useProjectStore((state) => state.toggleGlossaryLock);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [sourceTerm, setSourceTerm] = useState('');
  const [targetTerm, setTargetTerm] = useState('');
  const [aliases, setAliases] = useState('');
  const [category, setCategory] = useState<GlossaryEntry['category']>('term');
  const [notes, setNotes] = useState('');
  const pushToast = useUiStore((state) => state.pushToast);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return glossary;
    return glossary.filter(
      (entry) =>
        entry.sourceTerm.toLowerCase().includes(needle) ||
        entry.targetTerm.toLowerCase().includes(needle) ||
        entry.aliases.some((alias) => alias.toLowerCase().includes(needle)) ||
        entry.notes.toLowerCase().includes(needle),
    );
  }, [glossary, query]);

  const resetForm = () => {
    setSourceTerm('');
    setTargetTerm('');
    setAliases('');
    setCategory('term');
    setNotes('');
    setAdding(false);
  };

  const submit = () => {
    if (!sourceTerm.trim() || !targetTerm.trim()) {
      pushToast({
        title: 'Both terms are required',
        message: 'Add the source term and the target term used in subtitles.',
        tone: 'warning',
      });
      return;
    }
    const result = upsertGlossary([
      {
        sourceTerm,
        targetTerm,
        aliases: aliases.split(',').map((alias) => alias.trim()).filter(Boolean),
        category,
        notes,
      },
    ]);
    if (result.rejected.length > 0) {
      pushToast({
        title: 'Locked term kept',
        message: `${result.rejected[0]!.sourceTerm} is user-locked; the existing translation wins.`,
        tone: 'warning',
      });
      return;
    }
    pushToast({
      title: result.conflicts.length ? 'Glossary term updated' : 'Glossary term added',
      message: `${sourceTerm} → ${targetTerm}`,
      tone: 'success',
    });
    resetForm();
  };

  return (
    <div className="dock__scroll">
      <div className="panel-head">
        <div className="panel-head__row">
          <h2>Consistency engine</h2>
          <span className="panel-head__count">{glossary.length} terms</span>
          <div className="panel-head__actions">
            <button
              type="button"
              className="icon-btn"
              aria-label="Add glossary term"
              title="Add term"
              onClick={() => setAdding((value) => !value)}
            >
              {adding ? <X /> : <Plus />}
            </button>
          </div>
        </div>
        <p>
          Locked terms are enforced on every translation and glossary tool call. Agents can add
          terms, but never overwrite a lock.
        </p>
      </div>

      {adding ? (
        <div className="add-form">
          <div className="add-form__row">
            <div className="field">
              <label htmlFor="gloss-source">Source term</label>
              <input
                id="gloss-source"
                className="input"
                value={sourceTerm}
                onChange={(event) => setSourceTerm(event.target.value)}
                placeholder="終電"
              />
            </div>
            <div className="field">
              <label htmlFor="gloss-target">Target term</label>
              <input
                id="gloss-target"
                className="input"
                value={targetTerm}
                onChange={(event) => setTargetTerm(event.target.value)}
                placeholder="the last train"
              />
            </div>
          </div>
          <div className="add-form__row">
            <div className="field">
              <label htmlFor="gloss-aliases">Aliases</label>
              <input
                id="gloss-aliases"
                className="input"
                value={aliases}
                onChange={(event) => setAliases(event.target.value)}
                placeholder="last service, 終電"
              />
            </div>
            <div className="field">
              <label htmlFor="gloss-category">Category</label>
              <select
                id="gloss-category"
                className="input"
                value={category}
                onChange={(event) => setCategory(event.target.value as GlossaryEntry['category'])}
              >
                {CATEGORIES.map((item) => (
                  <option value={item} key={item}>
                    {item.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="gloss-notes">Notes</label>
            <input
              id="gloss-notes"
              className="input"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Formality, casing, honorific handling…"
            />
          </div>
          <div className="add-form__actions">
            <button type="button" className="btn btn--sm btn--quiet" onClick={resetForm}>
              Cancel
            </button>
            <button type="button" className="btn btn--sm btn--primary" onClick={submit}>
              <Check /> Save term
            </button>
          </div>
        </div>
      ) : null}

      <div className="search">
        <Search />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search terms, aliases, notes…"
          aria-label="Search glossary"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="empty">
          <div className="empty__icon">
            <Shapes />
          </div>
          <strong>{glossary.length === 0 ? 'No glossary yet' : 'No matching terms'}</strong>
          {glossary.length === 0
            ? 'Add names and recurring terms, or ask the agent to build a glossary from the script and source material.'
            : 'Try a different spelling, or clear the search.'}
        </div>
      ) : (
        <div className="gloss-list">
          {filtered.map((entry) => (
            <article className="gloss" key={entry.id}>
              <div className="gloss__top">
                <span className="gloss__source">{entry.sourceTerm}</span>
                <span className="gloss__arrow">→</span>
                <span className="gloss__target">{entry.targetTerm}</span>
                <button
                  type="button"
                  className={`gloss__lock${entry.lockedByUser ? ' gloss__lock--on' : ''}`}
                  aria-label={entry.lockedByUser ? `Unlock ${entry.sourceTerm}` : `Lock ${entry.sourceTerm}`}
                  title={entry.lockedByUser ? 'Unlock term' : 'Lock term'}
                  onClick={() => toggleLock(entry.id, !entry.lockedByUser)}
                >
                  {entry.lockedByUser ? <Lock /> : <Unlock />}
                </button>
              </div>
              <div className="gloss__meta">
                <span className="gloss__cat">{entry.category.replace('_', ' ')}</span>
                {entry.lockedByUser ? <span className="pill pill--good">locked</span> : null}
                {entry.aliases.length > 0 ? (
                  <span className="gloss__alias">
                    aliases: {entry.aliases.slice(0, 3).join(', ')}
                  </span>
                ) : null}
              </div>
              {entry.notes ? <div className="gloss__notes">{entry.notes}</div> : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}