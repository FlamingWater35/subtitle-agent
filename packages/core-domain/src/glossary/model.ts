import {
  type GlossaryEntry,
  newId,
} from '../subtitle/ast.js';

export interface GlossaryDraft {
  sourceTerm: string;
  targetTerm: string;
  aliases?: string[];
  category?: GlossaryEntry['category'];
  preferredStyle?: string;
  notes?: string;
  lockedByUser?: boolean;
}

export interface GlossaryConflict {
  key: string;
  existing: GlossaryEntry;
  incoming: GlossaryEntry;
  resolution: 'kept-locked' | 'replaced' | 'kept-existing';
}

export function nowMs(now = Date.now()): number {
  return now;
}

export function normalizeGlossaryEntry(draft: GlossaryDraft, now = Date.now()): GlossaryEntry {
  return {
    id: newId(),
    sourceTerm: draft.sourceTerm.trim(),
    targetTerm: draft.targetTerm.trim(),
    aliases: [...new Set((draft.aliases ?? []).map((alias) => alias.trim()).filter(Boolean))],
    category: draft.category ?? 'term',
    ...(draft.preferredStyle ? { preferredStyle: draft.preferredStyle } : {}),
    notes: draft.notes?.trim() ?? '',
    lockedByUser: draft.lockedByUser ?? false,
    updatedAt: now,
  };
}

function keysOf(entry: GlossaryEntry): string[] {
  return [entry.sourceTerm, ...entry.aliases].map((term) => term.trim().toLowerCase()).filter(Boolean);
}

/** Finds entries that would collide with a draft, including alias collisions. */
export function findGlossaryConflicts(
  entries: readonly GlossaryEntry[],
  draft: GlossaryDraft,
): GlossaryEntry[] {
  const draftKeys = new Set(
    [draft.sourceTerm, ...(draft.aliases ?? [])]
      .map((term) => term.trim().toLowerCase())
      .filter(Boolean),
  );
  return entries.filter((entry) => keysOf(entry).some((key) => draftKeys.has(key)));
}

/**
 * Upserts glossary entries with a strict lock rule: an agent can never overwrite a
 * user-locked row. Conflicting unlocked rows are replaced; aliases are merged.
 */
export function upsertGlossaryEntries(
  entries: readonly GlossaryEntry[],
  drafts: readonly GlossaryDraft[],
  now = Date.now(),
): { entries: GlossaryEntry[]; conflicts: GlossaryConflict[]; rejected: GlossaryDraft[] } {
  const next = entries.map((entry) => ({ ...entry, aliases: [...entry.aliases] }));
  const conflicts: GlossaryConflict[] = [];
  const rejected: GlossaryDraft[] = [];

  for (const draft of drafts) {
    if (!draft.sourceTerm.trim()) {
      rejected.push(draft);
      continue;
    }
    const collisions = findGlossaryConflicts(next, draft);
    const locked = collisions.find((entry) => entry.lockedByUser);
    if (locked) {
      conflicts.push({
        key: locked.sourceTerm,
        existing: locked,
        incoming: normalizeGlossaryEntry(draft, now),
        resolution: 'kept-locked',
      });
      rejected.push(draft);
      continue;
    }
    if (collisions.length > 0) {
      const existing = collisions[0]!;
      const mergedAliases = [
        ...new Set([...existing.aliases, ...(draft.aliases ?? []), existing.sourceTerm, draft.sourceTerm]),
      ]
        .map((alias) => alias.trim())
        .filter((alias) => alias && alias !== draft.targetTerm);
      const updated: GlossaryEntry = {
        ...existing,
        targetTerm: draft.targetTerm.trim(),
        aliases: mergedAliases.filter((alias) => alias !== draft.sourceTerm),
        category: draft.category ?? existing.category,
        ...(draft.preferredStyle ?? existing.preferredStyle
          ? { preferredStyle: draft.preferredStyle ?? existing.preferredStyle }
          : {}),
        notes: draft.notes ?? existing.notes,
        updatedAt: now,
        lockedByUser: draft.lockedByUser ?? existing.lockedByUser,
      };
      const index = next.findIndex((entry) => entry.id === existing.id);
      next[index] = updated;
      conflicts.push({
        key: existing.sourceTerm,
        existing,
        incoming: updated,
        resolution: 'replaced',
      });
    } else {
      next.push(normalizeGlossaryEntry(draft, now));
    }
  }

  return { entries: next, conflicts, rejected };
}

export function toggleGlossaryLock(
  entries: readonly GlossaryEntry[],
  id: string,
  locked: boolean,
  now = Date.now(),
): GlossaryEntry[] {
  return entries.map((entry) =>
    entry.id === id ? { ...entry, lockedByUser: locked, updatedAt: now } : entry,
  );
}

export function removeGlossaryEntry(entries: readonly GlossaryEntry[], id: string): GlossaryEntry[] {
  return entries.filter((entry) => entry.id !== id);
}