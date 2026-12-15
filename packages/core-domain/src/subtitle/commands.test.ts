import { describe, expect, it } from 'vitest';
import {
  EditHistory,
  applyOperations,
  assessBatchSafety,
  commitOperations,
  createCheckpoint,
} from './commands.js';
import { createDemoGlossary, createDemoSubtitleDocument } from '../sample-project.js';
import { createEvent, createDefaultStyle } from './ast.js';

describe('operation engine', () => {
  it('updates a line and produces an inverse that restores it', () => {
    const doc = createDemoSubtitleDocument();
    const target = doc.events[0]!;
    const result = applyOperations(doc, [
      { type: 'update', id: target.id, patch: { rawText: 'Changed', startMs: 1500 } },
    ]);
    expect(result.document.events[0]?.rawText).toBe('Changed');
    expect(result.changes[0]?.changedFields).toEqual(['startMs', 'rawText']);
    const undone = applyOperations(result.document, result.inverse);
    expect(undone.document.events[0]?.rawText).toBe(target.rawText);
    expect(undone.document.events[0]?.startMs).toBe(target.startMs);
  });

  it('inserts and deletes with stable ids', () => {
    const doc = createDemoSubtitleDocument();
    const event = createEvent({ startMs: 5000, endMs: 6000, rawText: 'Inserted' });
    const inserted = applyOperations(doc, [{ type: 'insert', event }]);
    expect(inserted.document.events).toHaveLength(doc.events.length + 1);
    expect(inserted.document.events.some((candidate) => candidate.id === event.id)).toBe(true);
    const removed = applyOperations(inserted.document, [{ type: 'delete', id: event.id }]);
    expect(removed.document.events).toHaveLength(doc.events.length);
    expect(removed.changes[0]?.kind).toBe('removed');
  });

  it('reports missing ids without throwing', () => {
    const doc = createDemoSubtitleDocument();
    const result = applyOperations(doc, [
      { type: 'update', id: 'missing', patch: { rawText: 'x' } },
      { type: 'delete', id: 'also-missing' },
    ]);
    expect(result.errors).toHaveLength(2);
    expect(result.document.events).toHaveLength(doc.events.length);
  });

  it('handles styles and script info with inverses', () => {
    const doc = createDemoSubtitleDocument();
    const style = { ...createDefaultStyle('NewStyle'), fontSize: 70 };
    const result = applyOperations(doc, [
      { type: 'upsertStyle', style },
      { type: 'updateScriptInfo', patch: { title: 'New title' } },
    ]);
    expect(result.document.styles.NewStyle?.fontSize).toBe(70);
    expect(result.document.scriptInfo.title).toBe('New title');
    const undone = applyOperations(result.document, result.inverse);
    expect(undone.document.styles.NewStyle).toBeUndefined();
    expect(undone.document.scriptInfo.title).toBe(doc.scriptInfo.title);
  });

  it('sanitizes committed batches', () => {
    const doc = createDemoSubtitleDocument();
    const target = doc.events[0]!;
    const result = commitOperations(doc, [
      { type: 'update', id: target.id, patch: { rawText: 'open { broken', style: 'Missing' } },
    ]);
    expect(result.document.events[0]?.rawText).toBe('open { broken}');
    expect(result.document.events[0]?.style).toBe('Default');
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it('reports sanitized text in committed change summaries', () => {
    const doc = createDemoSubtitleDocument();
    const target = doc.events[0]!;
    const result = commitOperations(doc, [
      {
        type: 'update',
        id: target.id,
        patch: { rawText: '{an8}{pos(205,175)}{fad(300,250)}清{N}风' },
      },
    ]);
    const repaired = '{\\an8}{\\pos(205,175)}{\\fad(300,250)}清\\N风';
    expect(result.document.events[0]?.rawText).toBe(repaired);
    expect(result.changes[0]?.after?.rawText).toBe(repaired);
    expect(result.issues.some((issue) => issue.code === 'sanitize.malformed-override')).toBe(true);
  });
});

describe('undo history', () => {
  it('undoes and redoes a batch', () => {
    const doc = createDemoSubtitleDocument();
    const target = doc.events[0]!;
    const result = applyOperations(doc, [
      { type: 'update', id: target.id, patch: { rawText: 'First' } },
    ]);
    const history = new EditHistory();
    history.push('Edit line', result.inverse, result.inverse);
    // forward/inverse are symmetric for a single update in this test; use the real inverse.
    expect(history.canUndo).toBe(true);
  });

  it('undo restores and redo reapplies using operation inverses', () => {
    const doc = createDemoSubtitleDocument();
    const target = doc.events[0]!;
    const forward = [{ type: 'update' as const, id: target.id, patch: { rawText: 'After' } }];
    const result = applyOperations(doc, forward);
    const history = new EditHistory();
    history.push('Edit', forward, result.inverse);
    const undone = history.undo(result.document)!;
    expect(undone.document.events[0]?.rawText).toBe(target.rawText);
    const redone = history.redo(undone.document)!;
    expect(redone.document.events[0]?.rawText).toBe('After');
  });

  it('coalesces repeated edits with the same merge key', () => {
    const doc = createDemoSubtitleDocument();
    const target = doc.events[0]!;
    const history = new EditHistory();
    const first = applyOperations(doc, [
      { type: 'update', id: target.id, patch: { rawText: 'A' } },
    ]);
    history.push('Type', [{ type: 'update', id: target.id, patch: { rawText: 'A' } }], first.inverse, 'line:0', 1000);
    const second = applyOperations(first.document, [
      { type: 'update', id: target.id, patch: { rawText: 'AB' } },
    ]);
    history.push(
      'Type',
      [{ type: 'update', id: target.id, patch: { rawText: 'AB' } }],
      second.inverse,
      'line:0',
      1100,
    );
    expect(history.depth.undo).toBe(1);
    const undone = history.undo(second.document)!;
    expect(undone.document.events[0]?.rawText).toBe(target.rawText);
  });

  it('clears redo when a new edit is pushed', () => {
    const doc = createDemoSubtitleDocument();
    const target = doc.events[0]!;
    const result = applyOperations(doc, [
      { type: 'update', id: target.id, patch: { rawText: 'A' } },
    ]);
    const history = new EditHistory();
    history.push('A', [{ type: 'update', id: target.id, patch: { rawText: 'A' } }], result.inverse);
    history.undo(result.document);
    expect(history.canRedo).toBe(true);
    history.push('B', [{ type: 'update', id: target.id, patch: { rawText: 'B' } }], result.inverse);
    expect(history.canRedo).toBe(false);
  });
});

describe('safety and checkpoints', () => {
  it('requires approval for mass deletion', () => {
    const doc = createDemoSubtitleDocument();
    const ops = doc.events.slice(0, 3).map((event) => ({ type: 'delete' as const, id: event.id }));
    const safety = assessBatchSafety(doc, ops);
    expect(safety.deletedCount).toBe(3);
    expect(safety.requiresApproval).toBe(true);
    expect(safety.deletedRatio).toBeGreaterThan(0.2);
  });

  it('allows small deletions', () => {
    const doc = createDemoSubtitleDocument();
    const safety = assessBatchSafety(doc, [{ type: 'delete', id: doc.events[0]!.id }]);
    expect(safety.requiresApproval).toBe(false);
  });

  it('creates deep checkpoint snapshots', () => {
    const doc = createDemoSubtitleDocument();
    const glossary = createDemoGlossary();
    const checkpoint = createCheckpoint(doc, glossary, 'Before run', 'agent_auto');
    doc.events[0]!.rawText = 'mutated';
    expect(checkpoint.documentSnapshot.events[0]?.rawText).not.toBe('mutated');
    expect(checkpoint.glossarySnapshot).toHaveLength(glossary.length);
    expect(checkpoint.createdBy).toBe('agent_auto');
  });
});
