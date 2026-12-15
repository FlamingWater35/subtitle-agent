import {
  type AssStyle,
  type Checkpoint,
  type GlossaryEntry,
  type ScriptInfo,
  type SubtitleDocument,
  type SubtitleEvent,
  cloneDocument,
  newId,
  sortEvents,
} from './ast.js';
import { sanitizeDocument } from './sanitizer.js';
import type { ParseIssue } from './ast.js';

export type SubtitleOperation =
  | { type: 'insert'; event: SubtitleEvent }
  | { type: 'update'; id: string; patch: Partial<Omit<SubtitleEvent, 'id' | 'index'>> }
  | { type: 'delete'; id: string }
  | { type: 'upsertStyle'; style: AssStyle }
  | { type: 'deleteStyle'; name: string }
  | { type: 'updateScriptInfo'; patch: Partial<ScriptInfo> };

export interface OperationError {
  index: number;
  message: string;
}

export interface EventChange {
  id: string;
  kind: 'added' | 'modified' | 'removed';
  before?: SubtitleEvent;
  after?: SubtitleEvent;
  changedFields: (keyof SubtitleEvent)[];
}

export interface ApplyResult {
  document: SubtitleDocument;
  inverse: SubtitleOperation[];
  changes: EventChange[];
  errors: OperationError[];
}

function assignIndexes(events: SubtitleEvent[]): SubtitleEvent[] {
  return events.map((event, index) => (event.index === index ? event : { ...event, index }));
}

const DIFFABLE_FIELDS: (keyof SubtitleEvent)[] = [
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
  return DIFFABLE_FIELDS.filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  );
}

function upsertSorted(events: SubtitleEvent[], event: SubtitleEvent): SubtitleEvent[] {
  return sortEvents([...events.filter((candidate) => candidate.id !== event.id), event]);
}

/**
 * Applies a batch atomically in terms of the returned document: the input document is
 * never mutated. Unknown ids are reported rather than throwing so an agent's batch
 * can be rejected with structured feedback.
 */
export function applyOperations(
  input: SubtitleDocument,
  operations: readonly SubtitleOperation[],
): ApplyResult {
  let doc = cloneDocument(input);
  const inverse: SubtitleOperation[] = [];
  const changes: EventChange[] = [];
  const errors: OperationError[] = [];

  operations.forEach((operation, operationIndex) => {
    switch (operation.type) {
      case 'insert': {
        const event = structuredCloneSafe(operation.event);
        if (!event.id) event.id = newId();
        if (doc.events.some((candidate) => candidate.id === event.id)) {
          errors.push({ index: operationIndex, message: `Insert id "${event.id}" already exists.` });
          break;
        }
        const next = { ...event, lastModifiedBy: event.lastModifiedBy ?? 'user' };
        doc.events = upsertSorted(doc.events, next);
        inverse.push({ type: 'delete', id: event.id });
        changes.push({ id: event.id, kind: 'added', after: next, changedFields: [] });
        break;
      }
      case 'update': {
        const before = doc.events.find((event) => event.id === operation.id);
        if (!before) {
          errors.push({ index: operationIndex, message: `Update target "${operation.id}" was not found.` });
          break;
        }
        const patch: Partial<SubtitleEvent> = { ...operation.patch };
        delete (patch as { id?: string }).id;
        delete (patch as { index?: number }).index;
        const oldValues: Partial<SubtitleEvent> = {};
        for (const key of Object.keys(patch) as (keyof SubtitleEvent)[]) {
          (oldValues as Record<string, unknown>)[key] = before[key];
        }
        const next: SubtitleEvent = { ...before, ...patch };
        if (!operation.patch.lastModifiedBy) next.lastModifiedBy = 'user';
        doc.events = upsertSorted(
          doc.events.map((event) => (event.id === operation.id ? next : event)),
          next,
        );
        inverse.push({ type: 'update', id: operation.id, patch: oldValues });
        changes.push({ id: operation.id, kind: 'modified', before, after: next, changedFields: changedFields(before, next) });
        break;
      }
      case 'delete': {
        const before = doc.events.find((event) => event.id === operation.id);
        if (!before) {
          errors.push({ index: operationIndex, message: `Delete target "${operation.id}" was not found.` });
          break;
        }
        doc.events = doc.events.filter((event) => event.id !== operation.id);
        inverse.push({ type: 'insert', event: before });
        changes.push({ id: operation.id, kind: 'removed', before, changedFields: [] });
        break;
      }
      case 'upsertStyle': {
        const previous = doc.styles[operation.style.name];
        doc.styles = {
          ...doc.styles,
          [operation.style.name]: structuredCloneSafe(operation.style),
        };
        inverse.push(
          previous
            ? { type: 'upsertStyle', style: previous }
            : { type: 'deleteStyle', name: operation.style.name },
        );
        break;
      }
      case 'deleteStyle': {
        const previous = doc.styles[operation.name];
        if (!previous) {
          errors.push({ index: operationIndex, message: `Style "${operation.name}" was not found.` });
          break;
        }
        const nextStyles = { ...doc.styles };
        delete nextStyles[operation.name];
        doc.styles = nextStyles;
        inverse.push({ type: 'upsertStyle', style: previous });
        break;
      }
      case 'updateScriptInfo': {
        const oldValues: Partial<ScriptInfo> = {};
        for (const key of Object.keys(operation.patch) as (keyof ScriptInfo)[]) {
          (oldValues as Record<string, unknown>)[key] = doc.scriptInfo[key];
        }
        doc.scriptInfo = { ...doc.scriptInfo, ...operation.patch };
        inverse.push({ type: 'updateScriptInfo', patch: oldValues });
        break;
      }
    }
  });

  doc.events = assignIndexes(doc.events);
  return { document: doc, inverse, changes, errors };
}

function structuredCloneSafe<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : (JSON.parse(JSON.stringify(value)) as T);
}

export interface HistoryEntry {
  id: string;
  label: string;
  forward: SubtitleOperation[];
  inverse: SubtitleOperation[];
  at: number;
  mergeKey?: string;
}

export interface HistoryStepResult {
  document: SubtitleDocument;
  entry: HistoryEntry;
}

const DEFAULT_HISTORY_LIMIT = 200;
const MERGE_WINDOW_MS = 750;

/**
 * Operation-based undo/redo. Each entry is a batch, not a keystroke. Repeated edits
 * with the same mergeKey within 750 ms coalesce, preserving the earliest inverse.
 */
export class EditHistory {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private readonly limit: number;

  constructor(limit = DEFAULT_HISTORY_LIMIT) {
    this.limit = Math.max(1, limit);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  get depth(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }

  push(
    label: string,
    forward: SubtitleOperation[],
    inverse: SubtitleOperation[],
    mergeKey?: string,
    now = Date.now(),
  ): HistoryEntry {
    this.redoStack = [];
    const previous = this.undoStack.at(-1);
    if (
      mergeKey &&
      previous?.mergeKey === mergeKey &&
      now - previous.at <= MERGE_WINDOW_MS &&
      forward.length > 0
    ) {
      previous.forward = [...previous.forward, ...forward];
      previous.inverse = [...inverse, ...previous.inverse];
      previous.at = now;
      previous.label = label;
      return previous;
    }
    const entry: HistoryEntry = {
      id: newId(),
      label,
      forward: structuredCloneSafe(forward),
      inverse: structuredCloneSafe(inverse),
      at: now,
      ...(mergeKey ? { mergeKey } : {}),
    };
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    return entry;
  }

  undo(document: SubtitleDocument): HistoryStepResult | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    const result = applyOperations(document, entry.inverse);
    this.redoStack.push(entry);
    return { document: result.document, entry };
  }

  redo(document: SubtitleDocument): HistoryStepResult | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    const result = applyOperations(document, entry.forward);
    this.undoStack.push(entry);
    return { document: result.document, entry };
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}

let checkpointCounter = 0;

export function createCheckpoint(
  document: SubtitleDocument,
  glossary: readonly GlossaryEntry[],
  label: string,
  createdBy: Checkpoint['createdBy'] = 'user',
  now = Date.now(),
): Checkpoint {
  checkpointCounter += 1;
  return {
    id: newId(),
    label: label.trim() || `Checkpoint ${checkpointCounter}`,
    createdAt: now,
    createdBy,
    documentSnapshot: cloneDocument(document),
    glossarySnapshot: structuredCloneSafe([...glossary]),
  };
}

export interface BatchSafetyResult {
  allowed: boolean;
  deletedCount: number;
  remainingCount: number;
  deletedRatio: number;
  requiresApproval: boolean;
  reason: string | null;
}

/**
 * Guardrail for the single most dangerous action: an agent deleting a large part of
 * the script. Deleting more than 25 lines or 20% of the script requires confirmation.
 */
export function assessBatchSafety(
  document: SubtitleDocument,
  operations: readonly SubtitleOperation[],
): BatchSafetyResult {
  const ids = new Set(operations.filter((op) => op.type === 'delete').map((op) => (op as { id: string }).id));
  const deletedCount = document.events.filter((event) => ids.has(event.id)).length;
  const remainingCount = Math.max(0, document.events.length - deletedCount);
  const ratio = document.events.length === 0 ? 0 : deletedCount / document.events.length;
  const requiresApproval = deletedCount > 25 || (deletedCount > 0 && ratio > 0.2);
  return {
    allowed: !requiresApproval,
    deletedCount,
    remainingCount,
    deletedRatio: ratio,
    requiresApproval,
    reason: requiresApproval
      ? `This batch deletes ${deletedCount} lines (${Math.round(ratio * 100)}% of the script).`
      : null,
  };
}

export type SubmitResult = {
  document: SubtitleDocument;
  changes: EventChange[];
  issues: ParseIssue[];
};

/** Sanitize an edit batch before it reaches the project store. */
export function commitOperations(
  document: SubtitleDocument,
  operations: readonly SubtitleOperation[],
): SubmitResult & { inverse: SubtitleOperation[]; errors: OperationError[] } {
  const result = applyOperations(document, operations);
  const sanitized = sanitizeDocument(result.document, { mode: result.document.format });
  // Report the text that was actually stored after sanitization, so agent
  // summaries and before/after cards never show repaired tags in their old form.
  const storedById = new Map(sanitized.document.events.map((event) => [event.id, event]));
  const changes = result.changes.map((change) =>
    change.after
      ? { ...change, after: storedById.get(change.id) ?? change.after }
      : change,
  );
  return {
    document: sanitized.document,
    changes,
    inverse: result.inverse,
    errors: result.errors,
    issues: sanitized.issues,
  };
}
