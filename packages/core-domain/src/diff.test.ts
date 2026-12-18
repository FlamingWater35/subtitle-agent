import { describe, expect, it } from 'vitest';
import { diffDocuments, diffText } from './diff.js';
import { filterToolsForMode, getModeCapabilities, isToolAvailable } from './mode-capabilities.js';
import { applyOperations } from './subtitle/commands.js';
import { createDemoSubtitleDocument } from './sample-project.js';

describe('document diff', () => {
  it('reports added, removed, and modified lines with fields', () => {
    const before = createDemoSubtitleDocument();
    const target = before.events[0]!;
    const removed = before.events[1]!;
    const changed = applyOperations(before, [
      { type: 'update', id: target.id, patch: { rawText: 'Updated line' } },
      { type: 'delete', id: removed.id },
      { type: 'insert', event: { ...target, id: 'new-id', rawText: 'Inserted', startMs: 50_000, endMs: 51_000 } },
    ]).document;
    const diff = diffDocuments(before, changed);
    expect(diff.added).toBe(1);
    expect(diff.removed).toBe(1);
    expect(diff.modified).toBe(1);
    expect(diff.changes.find((change) => change.id === target.id)?.changedFields).toEqual(['rawText']);
  });

  it('produces a word-level diff', () => {
    const parts = diffText('Hello world', 'Hello brave world');
    expect(parts.filter((part) => part.kind === 'added').map((part) => part.text).join('')).toContain('brave');
    expect(parts.filter((part) => part.kind === 'same').map((part) => part.text).join('')).toContain('Hello');
  });

  it('does not call an identical document changed', () => {
    const doc = createDemoSubtitleDocument();
    expect(diffDocuments(doc, structuredClone(doc)).hasChanges).toBe(false);
  });
});

describe('mode capabilities', () => {
  it('exposes ASS-only tools and columns only in ASS mode', () => {
    const ass = getModeCapabilities('ass');
    const srt = getModeCapabilities('srt');
    expect(ass.availableTools).toContain('apply_ass_typesetting');
    expect(ass.availableTools).toContain('draw_ass_shape');
    expect(ass.availableTools).toContain('list_fonts');
    expect(ass.availableTools).toContain('clean_unused_styles');
    expect(ass.availableTools).not.toContain('convert_to_ass');
    expect(ass.availableTools).toContain('inspect_media_streams');
    expect(srt.availableTools).not.toContain('apply_ass_typesetting');
    expect(srt.availableTools).toContain('convert_to_ass');
    expect(srt.availableTools).not.toContain('clean_unused_styles');
    expect(srt.availableTools).not.toContain('draw_ass_shape');
    expect(srt.availableTools).not.toContain('list_fonts');
    expect(srt.disabledTools).toContain('manage_ass_styles');
    expect(srt.gridColumns).toEqual(['#', 'Start', 'End', 'Text']);
    expect(isToolAvailable('srt', 'batch_edit_subtitles')).toBe(true);
    expect(isToolAvailable('srt', 'apply_ass_typesetting')).toBe(false);
  });

  it('filters tool objects without mutating input', () => {
    const tools = [
      { name: 'query_subtitles' },
      { name: 'manage_ass_styles' },
      { name: 'create_checkpoint' },
    ];
    const filtered = filterToolsForMode('srt', tools);
    expect(filtered.map((tool) => tool.name)).toEqual(['query_subtitles', 'create_checkpoint']);
    expect(tools).toHaveLength(3);
  });
});
