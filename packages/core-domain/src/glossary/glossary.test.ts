import { describe, expect, it } from 'vitest';
import {
  findGlossaryConflicts,
  toggleGlossaryLock,
  upsertGlossaryEntries,
} from './model.js';
import {
  GlossaryMatcher,
  renderGlossaryContext,
  selectRelevantGlossary,
} from './matcher.js';
import { createDemoGlossary } from '../sample-project.js';

describe('glossary model', () => {
  it('merges aliases into an existing unlocked term', () => {
    const glossary = createDemoGlossary();
    const result = upsertGlossaryEntries(glossary, [
      {
        sourceTerm: 'the last train',
        targetTerm: 'the final train',
        aliases: ['終電'],
        notes: 'Updated note',
      },
    ]);
    const entry = result.entries.find((candidate) => candidate.sourceTerm === 'the last train')!;
    expect(entry.targetTerm).toBe('the final train');
    expect(entry.aliases).toContain('終電');
    expect(entry.aliases).toContain('last service');
    expect(result.conflicts[0]?.resolution).toBe('replaced');
  });

  it('never overwrites a locked entry', () => {
    const glossary = createDemoGlossary();
    const result = upsertGlossaryEntries(glossary, [
      { sourceTerm: 'Akira', targetTerm: 'Aki', category: 'character' },
    ]);
    const entry = result.entries.find((candidate) => candidate.sourceTerm === 'Akira')!;
    expect(entry.targetTerm).toBe('Akira');
    expect(result.rejected).toHaveLength(1);
    expect(result.conflicts[0]?.resolution).toBe('kept-locked');
  });

  it('detects conflicts by alias', () => {
    const glossary = createDemoGlossary();
    const conflicts = findGlossaryConflicts(glossary, { sourceTerm: 'ミカ', targetTerm: 'Mica' });
    expect(conflicts[0]?.sourceTerm).toBe('Mika');
  });

  it('toggles locks immutably', () => {
    const glossary = createDemoGlossary();
    const next = toggleGlossaryLock(glossary, glossary[0]!.id, false, 123);
    expect(glossary[0]?.lockedByUser).toBe(true);
    expect(next[0]?.lockedByUser).toBe(false);
    expect(next[0]?.updatedAt).toBe(123);
  });
});

describe('glossary matcher', () => {
  it('finds longest non-overlapping matches', () => {
    const glossary = createDemoGlossary();
    glossary.push(
      {
        id: 'kuro',
        sourceTerm: 'Kuro',
        targetTerm: 'Kuro',
        aliases: [],
        category: 'character',
        notes: '',
        lockedByUser: false,
        updatedAt: 0,
      },
      {
        id: 'kurosawa',
        sourceTerm: 'Kurosawa',
        targetTerm: 'Kurosawa',
        aliases: [],
        category: 'character',
        notes: '',
        lockedByUser: false,
        updatedAt: 0,
      },
    );
    const matcher = new GlossaryMatcher(glossary);
    const matches = matcher.find('Kurosawa met Akira and Mika at Platform 3.');
    expect(matches.map((match) => match.text)).toEqual(['Kurosawa', 'Akira', 'Mika', 'Platform 3']);
  });

  it('respects Latin word boundaries but matches CJK substrings', () => {
    const glossary = createDemoGlossary();
    const matcher = new GlossaryMatcher(glossary);
    expect(matcher.find('Akiras')).toHaveLength(0);
    expect(matcher.find('アキラとミカ')).toHaveLength(2);
    expect(matcher.find('the last train')[0]?.entry.sourceTerm).toBe('the last train');
  });

  it('selects only batch-relevant terms and renders a compact hint', () => {
    const glossary = createDemoGlossary();
    const relevant = selectRelevantGlossary(
      ['Akira waits.', 'Mika boards the last train.', 'Akira and Mika leave.'],
      glossary,
    );
    expect(['Akira', 'Mika']).toContain(relevant[0]?.entry.sourceTerm);
    expect(relevant.every((item) => ['Akira', 'Mika', 'the last train'].includes(item.entry.sourceTerm))).toBe(true);
    const hint = renderGlossaryContext(relevant);
    expect(hint).toContain('→');
    expect(hint).toContain('(locked)');
  });
});