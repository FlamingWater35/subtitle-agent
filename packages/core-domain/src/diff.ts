import type { SubtitleDocument, SubtitleEvent } from './subtitle/ast.js';

export interface EventDiff {
  id: string;
  kind: 'added' | 'removed' | 'modified';
  before?: SubtitleEvent;
  after?: SubtitleEvent;
  changedFields: (keyof SubtitleEvent)[];
}

export interface DocumentDiff {
  changes: EventDiff[];
  added: number;
  removed: number;
  modified: number;
  unchanged: number;
  hasChanges: boolean;
}

const FIELDS: (keyof SubtitleEvent)[] = [
  'layer',
  'startMs',
  'endMs',
  'style',
  'actor',
  'marginL',
  'marginR',
  'marginV',
  'effect',
  'rawText',
  'category',
  'isComment',
];

function changedFields(before: SubtitleEvent, after: SubtitleEvent): (keyof SubtitleEvent)[] {
  const changed: (keyof SubtitleEvent)[] = [];
  for (const field of FIELDS) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) changed.push(field);
  }
  return changed;
}

/** Structural diff used by checkpoint review and the agent's pending-change UI. */
export function diffDocuments(before: SubtitleDocument, after: SubtitleDocument): DocumentDiff {
  const beforeMap = new Map(before.events.map((event) => [event.id, event]));
  const afterMap = new Map(after.events.map((event) => [event.id, event]));
  const changes: EventDiff[] = [];
  let added = 0;
  let removed = 0;
  let modified = 0;
  let unchanged = 0;

  for (const [id, event] of afterMap) {
    const old = beforeMap.get(id);
    if (!old) {
      added += 1;
      changes.push({ id, kind: 'added', after: event, changedFields: ['rawText'] });
    } else {
      const fields = changedFields(old, event);
      if (fields.length > 0) {
        modified += 1;
        changes.push({ id, kind: 'modified', before: old, after: event, changedFields: fields });
      } else {
        unchanged += 1;
      }
    }
  }
  for (const [id, event] of beforeMap) {
    if (!afterMap.has(id)) {
      removed += 1;
      changes.push({ id, kind: 'removed', before: event, changedFields: [] });
    }
  }

  changes.sort((a, b) => (a.after ?? a.before)!.startMs - (b.after ?? b.before)!.startMs);
  return { changes, added, removed, modified, unchanged, hasChanges: changes.length > 0 };
}

export interface LineDiffPart {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/**
 * Word-level LCS diff for the before/after inspector. Whitespace is preserved so
 * subtitle authors can see exactly what changed, including `\N` breaks.
 */
export function diffText(before: string, after: string): LineDiffPart[] {
  const tokenize = (value: string) => value.match(/(\s+|\\N|[^\s\\]+)/g) ?? [];
  const a = tokenize(before);
  const b = tokenize(after);
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      table[i]![j] =
        a[i - 1] === b[j - 1]
          ? table[i - 1]![j - 1]! + 1
          : Math.max(table[i - 1]![j]!, table[i]![j - 1]!);
    }
  }
  const parts: LineDiffPart[] = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      parts.push({ kind: 'same', text: a[i - 1]! });
      i -= 1;
      j -= 1;
    } else if (j > 0 && (i === 0 || table[i]![j - 1]! >= table[i - 1]![j]!)) {
      parts.push({ kind: 'added', text: b[j - 1]! });
      j -= 1;
    } else {
      parts.push({ kind: 'removed', text: a[i - 1]! });
      i -= 1;
    }
  }
  return parts.reverse();
}