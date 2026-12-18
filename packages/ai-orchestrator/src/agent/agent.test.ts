import { describe, expect, it, vi } from 'vitest';
import type { HttpClientPort, HttpRequestInit, HttpResponseLike } from '@subtitle-agent/platform-ports';
import { createDemoGlossary, createDemoSubtitleDocument } from '@subtitle-agent/core-domain';
import { commitOperations } from '@subtitle-agent/core-domain';
import {
  AGENT_TOOLS,
  getToolSchemas,
  getToolsForMode,
  toToolSchema,
  type AgentToolContext,
} from './tools.js';
import { runAgent, type AgentRunEvent, type AgentToolEvent } from './loop.js';
import { compactMessages, pruneHistoryImages } from './compactor.js';
import { planFrameTimestamps } from './frame-planner.js';
import { createProviderConfig } from '../providers/registry.js';
import { estimateMessageTokens, type ChatMessage } from '../providers/types.js';

class MockHttp implements HttpClientPort {
  readonly requests: Array<{ url: string; init: HttpRequestInit }> = [];
  constructor(
    private readonly responses: Array<() => HttpResponseLike>,
  ) {}
  async request(url: string, init: HttpRequestInit = {}): Promise<HttpResponseLike> {
    this.requests.push({ url, init });
    const factory = this.responses.shift();
    if (!factory) throw new Error('No mock response queued.');
    return factory();
  }
}

function jsonResponse(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): HttpResponseLike {
  const text = JSON.stringify(data);
  return {
    status,
    headers,
    body: null,
    text: async () => text,
    json: async <T = unknown>() => data as T,
  };
}

function toolCallResponse(name: string, args: unknown) {
  return jsonResponse({
    choices: [
      {
        message: {
          content: '',
          tool_calls: [
            {
              id: `call_${name}`,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
  });
}

function contentResponse(text: string) {
  return jsonResponse({
    choices: [{ message: { content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
  });
}

function createContext(allowDestructive = false, mode: 'ass' | 'srt' = 'ass') {
  let document = createDemoSubtitleDocument();
  if (mode === 'srt') {
    document = { ...document, format: 'srt', styles: {} };
  }
  const edits = vi.fn(async (operations: Parameters<typeof commitOperations>[1], reason: string) => {
    const result = commitOperations(document, operations);
    document = result.document;
    return {
      applied: true,
      changes: result.changes,
      issues: result.issues,
      requiresApproval: false,
      message: `${reason}: applied ${result.changes.length} change(s).`,
    };
  });
  const context: AgentToolContext = {
    getDocument: () => document,
    getGlossary: () => createDemoGlossary(),
    getMedia: () => ({
      sourceUri: 'video',
      playbackUrl: 'blob:video',
      fileName: 'ep01.mkv',
      container: 'matroska',
      videoCodec: 'h264',
      audioCodec: 'aac',
      width: 1920,
      height: 1080,
      fps: 23.976,
      durationMs: 1_440_000,
      needsProxyRemux: false,
      embeddedFontNames: [],
      sceneBoundariesMs: [0, 10_000, 20_000],
      speechSegments: [
        { startMs: 1000, endMs: 2000 },
        { startMs: 3000, endMs: 4000 },
      ],
    }),
    getMediaFile: () => ({
      ref: 'video',
      name: 'ep01.mkv',
      path: null,
      size: 1000,
      mimeType: 'video/x-matroska',
      lastModified: 0,
    }),
    mediaEngine: {
      probe: async () => ({}) as never,
      createPlaybackSource: async () => ({ url: '', tokenized: false, mimeType: '', release: async () => undefined }),
      inspectStreams: async () => ({
        container: 'matroska,webm',
        durationMs: 1_440_000,
        streams: [
          {
            index: 0,
            kind: 'video',
            codec: 'h264',
            language: null,
            title: null,
            default: true,
            forced: false,
            width: 1920,
            height: 1080,
            channels: null,
            fileName: null,
            mimeType: null,
          },
          {
            index: 2,
            kind: 'subtitle',
            codec: 'ass',
            language: 'eng',
            title: 'Full',
            default: true,
            forced: false,
            width: null,
            height: null,
            channels: null,
            fileName: null,
            mimeType: null,
          },
          {
            index: 3,
            kind: 'attachment',
            codec: 'ttf',
            language: null,
            title: null,
            default: false,
            forced: false,
            width: null,
            height: null,
            channels: null,
            fileName: 'Sign.otf',
            mimeType: 'font/otf',
          },
        ],
      }),
      extractFrames: async (request) =>
        request.timestampsMs.map((timestampMs) => ({
          timestampMs,
          dataUrl: 'data:image/jpeg;base64,AAAA',
          width: 1280,
          height: 720,
          label: `#1 ${timestampMs}`,
        })),
      createContactSheet: async (request) => ({
        dataUrl: 'data:image/jpeg;base64,BBBB',
        width: 1280,
        height: 720,
        frames: [],
        generatedAtMs: 0,
      }),
      analyzeScenes: async () => ({ sceneBoundariesMs: [0, 10_000], speechSegments: [] }),
      extractWaveform: async () =>
        Array.from({ length: 120 }, (_, index) => (index % 12 < 5 ? 0.8 : 0.05)),
      burnInFrame: async () => null,
      sampleColor: async (_file, timestampMs) => ({
        timestampMs,
        colorHex: '#FACC15',
        width: 1920,
        height: 1080,
      }),
    },
    rag: {
      ingestSource: async () => undefined,
      search: async () => [
        {
          chunk: {
            id: 'c1',
            sourceId: 's1',
            sourceName: 'novel.txt',
            chapterTitle: 'Chapter 1',
            chunkIndex: 0,
            text: 'The last train only runs at midnight.',
            tokenEstimate: 10,
          },
          score: 1,
          lexicalScore: 1,
          vectorScore: null,
        },
      ],
      listSources: async () => [],
      removeSource: async () => undefined,
      clear: async () => undefined,
    },
    sourceCount: 1,
    mode,
    allowDestructive,
    applyEdits: edits as never,
    upsertGlossary: async () => ({ entries: createDemoGlossary(), rejected: 0, conflicts: [] }),
    createCheckpoint: async (label) => ({ id: 'cp', label }),
    loadEmbeddedSubtitle: async () => ({ lineCount: 12, format: 'ass' }),
    openVideoExport: async () => undefined,
  };
  return { context, edits, getDocument: () => document };
}

describe('agent tool schemas', () => {
  it('filters ASS tools in SRT mode and omits source search when empty', () => {
    const srtTools = getToolsForMode('srt', false).map((tool) => tool.name);
    expect(srtTools).not.toContain('apply_ass_typesetting');
    expect(srtTools).not.toContain('draw_ass_shape');
    expect(srtTools).not.toContain('search_source_material');
    expect(srtTools).toContain('batch_edit_subtitles');
    expect(getToolSchemas('ass', true).length).toBeGreaterThan(srtTools.length);
    expect(getToolsForMode('ass', true).map((tool) => tool.name)).toContain('draw_ass_shape');
  });

  it('emits JSON schemas accepted by providers', () => {
    const schema = toToolSchema(AGENT_TOOLS.find((tool) => tool.name === 'query_subtitles')!);
    expect(schema.parameters.type).toBe('object');
    expect(schema.parameters).not.toHaveProperty('$schema');
    expect(JSON.stringify(schema.parameters)).toContain('limit');
    const drawing = toToolSchema(AGENT_TOOLS.find((tool) => tool.name === 'draw_ass_shape')!);
    expect(drawing.parameters.type).toBe('object');
    expect(JSON.stringify(drawing.parameters)).toContain('bounds');
  });

  it('exposes embedded media tools in both modes', () => {
    for (const mode of ['ass', 'srt'] as const) {
      const names = getToolsForMode(mode, false).map((tool) => tool.name);
      expect(names).toContain('inspect_media_streams');
      expect(names).toContain('load_embedded_subtitle');
      expect(names).toContain('open_video_export');
    }
  });
});

describe('agent tools', () => {
  it('queries with filters and pagination', async () => {
    const { context } = createContext();
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'query_subtitles')!;
    const result = await tool.execute({ search_text: 'the', limit: 2, offset: 0 }, context);
    expect(result.content).toContain('the');
    expect(result.meta?.hasMore).toBe(true);
    expect(result.content).toContain('offset=2');
  });

  it('finds normal text through ASS tags, line breaks, and punctuation', async () => {
    const { context } = createContext();
    const doc = structuredClone(context.getDocument());
    const cue = doc.events[0]!;
    doc.events[0] = {
      ...cue,
      rawText: '{\\an8\\pos(205,175)\\fad(300,250)}清\\N风\\N洞',
    };
    context.getDocument = () => doc;
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'query_subtitles')!;

    const byPhrase = await tool.execute({ search_text: '清风洞' }, context);
    expect(byPhrase.content).toContain(cue.id);
    const byWords = await tool.execute({ search_text: '洞 风' }, context);
    expect(byWords.content).toContain(cue.id);
    expect(byPhrase.content).toContain('↳ text: 清 风 洞');

    const missing = await tool.execute({ search_text: 'Qingfeng' }, context);
    expect(missing.content).toContain('No lines matched');
  });

  it('applies a batch update through the dispatcher', async () => {
    const { context, edits, getDocument } = createContext();
    const id = getDocument().events[0]!.id;
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'batch_edit_subtitles')!;
    const result = await tool.execute(
      {
        reason: 'Fix punctuation',
        ops: [{ op: 'update', id, line: { text: 'The last train leaves at midnight.' } }],
      },
      context,
    );
    expect(result.isError).toBeFalsy();
    expect(edits).toHaveBeenCalledOnce();
    expect(getDocument().events[0]?.rawText).toBe('The last train leaves at midnight.');
  });

  it('blocks a destructive batch until approval', async () => {
    const { context, edits, getDocument } = createContext(false);
    const ids = getDocument().events.slice(0, 4).map((event) => event.id);
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'batch_edit_subtitles')!;
    const result = await tool.execute(
      { reason: 'Delete four', ops: ids.map((id) => ({ op: 'delete', id })) },
      context,
    );
    expect(result.requiresApproval).toBe(true);
    expect(edits).not.toHaveBeenCalled();
  });

  it('shifts timing deterministically', async () => {
    const { context, getDocument } = createContext();
    const ids = [getDocument().events[0]!.id];
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'shift_timing')!;
    const before = getDocument().events[0]!;
    await tool.execute({ target: { ids }, delta_ms: -100 }, context);
    expect(getDocument().events[0]?.startMs).toBe(before.startMs - 100);
    expect(getDocument().events[0]?.endMs).toBe(before.endMs - 100);
  });

  it('normalizes CSS hex colors when creating ASS styles', async () => {
    const { context, getDocument } = createContext();
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'manage_ass_styles')!;
    const result = await tool.execute(
      {
        action: 'upsert',
        style: {
          name: 'Title Red',
          fontName: 'KaiTi',
          primaryColor: '#C8553D',
          outlineColor: '#FFFFFF',
          bold: true,
          alignment: 8,
          outline: 0,
          shadow: 0,
        },
      },
      context,
    );
    expect(result.isError).toBeFalsy();
    const style = getDocument().styles['Title Red'];
    expect(style?.primaryColor).toBe('&H003D55C8');
    expect(style?.outlineColor).toBe('&H00FFFFFF');
    expect(style?.bold).toBe(true);
  });

  it('lists installed and catalog font families for style selection', async () => {
    const { context } = createContext();
    const searchFonts = vi.fn(async () => ({
      installed: [{ family: 'KaiTi', styles: ['Regular'] }],
      catalog: [{ family: 'Noto Serif SC', category: 'Serif' }],
      installedTotal: 1,
      catalogTotal: 12,
    }));
    context.searchFonts = searchFonts;
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'list_fonts')!;
    const result = await tool.execute({ query: 'Kai', source: 'all', limit: 10 }, context);
    expect(searchFonts).toHaveBeenCalledWith({ query: 'Kai', source: 'all', limit: 10 });
    expect(result.content).toContain('Installed system fonts matching "Kai"');
    expect(result.content).toContain('KaiTi');
    expect(result.content).toContain('Noto Serif SC [Serif]');
    expect(result.content).toContain('showing 1 of 12');
    expect(getToolsForMode('srt', false).map((tool) => tool.name)).not.toContain('list_fonts');
  });

  it('builds valid typesetting tags', async () => {
    const { context, getDocument } = createContext();
    const id = getDocument().events[0]!.id;
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'apply_ass_typesetting')!;
    const result = await tool.execute(
      { line_id: id, pos: [960, 200], fade: [150, 150], rotation_z: -4, colors: { primary: '#FFF4D6' } },
      context,
    );
    expect(result.isError).toBeFalsy();
    const text = getDocument().events[0]!.rawText;
    expect(text.startsWith('{\\pos(960,200)\\frz-4\\fad(150,150)\\c')).toBe(true);
    expect(text).toContain('}');
  });

  it('adds effects and layer overrides to an existing line', async () => {
    const { context, edits, getDocument } = createContext();
    const id = getDocument().events[0]!.id;
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'apply_ass_typesetting')!;
    const result = await tool.execute(
      {
        line_id: id,
        blur: 3,
        border: 4,
        shadow: 2,
        scale: [110, 90],
        opacity: 60,
        layer: 2,
      },
      context,
    );
    expect(result.isError).toBeFalsy();
    const text = getDocument().events[0]!.rawText;
    expect(text).toContain('\\blur3');
    expect(text).toContain('\\bord4');
    expect(text).toContain('\\shad2');
    expect(text).toContain('\\fscx110\\fscy90');
    expect(text).toContain('\\alpha&H66&');
    const update = edits.mock.calls[0]?.[0].find((edit) => edit.type === 'update');
    expect(update?.type === 'update' ? update.patch.layer : undefined).toBe(2);
  });

  it('keeps the newest override tags after existing leading tags', async () => {
    const { context, getDocument } = createContext();
    const id = getDocument().events[0]!.id;
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'apply_ass_typesetting')!;
    await tool.execute({ line_id: id, pos: [100, 200] }, context);
    await tool.execute(
      {
        line_id: id,
        pos: [300, 400],
        alignment: 8,
        font_name: 'Noto Serif SC',
        font_size: 64,
        bold: true,
        italic: false,
        underline: true,
        strike_out: false,
        spacing: 1.5,
      },
      context,
    );
    const text = getDocument().events[0]!.rawText;
    const earlier = text.indexOf('\\pos(300,400)');
    const older = text.lastIndexOf('\\pos(100,200)');
    expect(earlier).toBeGreaterThan(older);
    expect(text).toContain('\\an8\\fnNoto Serif SC\\fs64\\b1\\i0\\u1\\s0\\fsp1.5');
  });

  it('updates per-line margins and effect through batch_edit_subtitles', async () => {
    const { context, getDocument } = createContext();
    const id = getDocument().events[0]!.id;
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'batch_edit_subtitles')!;
    const result = await tool.execute(
      {
        reason: 'Adjust margins and effect for this cue',
        ops: [
          {
            op: 'update',
            id,
            marginL: 30,
            line: { marginR: 40, marginV: 50, effect: 'Banner;20' },
          },
        ],
      },
      context,
    );
    expect(result.isError).toBeFalsy();
    const event = getDocument().events[0]!;
    expect(event.marginL).toBe(30);
    expect(event.marginR).toBe(40);
    expect(event.marginV).toBe(50);
    expect(event.effect).toBe('Banner;20');
  });

  it('inspects embedded streams without changing the document', async () => {
    const { context, edits } = createContext();
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'inspect_media_streams')!;
    const result = await tool.execute({}, context);
    expect(result.content).toContain('#2 · SUBTITLE · ass');
    expect(result.content).toContain('Sign.otf');
    expect(result.meta).toMatchObject({ subtitles: 1, attachments: 1 });
    expect(edits).not.toHaveBeenCalled();
  });

  it('loads an embedded subtitle through the checkpointed dispatcher', async () => {
    const { context } = createContext();
    const calls: number[] = [];
    context.loadEmbeddedSubtitle = async (streamIndex) => {
      calls.push(streamIndex);
      return { lineCount: 12, format: 'ass' };
    };
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'load_embedded_subtitle')!;
    const result = await tool.execute({ stream_index: 2 }, context);
    expect(calls).toEqual([2]);
    expect(result.content).toContain('12 lines');
    expect(result.content).toContain('checkpointed');
  });

  it('opens a reviewable video export without writing files', async () => {
    const { context } = createContext();
    let preset: unknown = null;
    context.openVideoExport = async (value) => {
      preset = value;
    };
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'open_video_export')!;
    const result = await tool.execute(
      { replace_subtitle_index: 2, font_families: ['Noto Sans JP'] },
      context,
    );
    expect(preset).toMatchObject({
      replaceSubtitleIndex: 2,
      fontFamilies: ['Noto Sans JP'],
    });
    expect(result.content).toContain('chosen by the user');
  });

  it('draws a new positioned ASS vector shape', async () => {
    const { context, edits } = createContext();
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'draw_ass_shape')!;
    const result = await tool.execute(
      {
        shape: 'rectangle',
        bounds: [100, 120, 240, 80],
        start_ms: 1000,
        end_ms: 4000,
        fill: '#FACC15',
        outline: 2,
        blur: 1,
        layer: 4,
      },
      context,
    );
    expect(result.isError).toBeFalsy();
    const insert = edits.mock.calls[0]?.[0].find((edit) => edit.type === 'insert');
    expect(insert?.type).toBe('insert');
    if (insert?.type !== 'insert') return;
    expect(insert.event.category).toBe('sign');
    expect(insert.event.layer).toBe(4);
    expect(insert.event.rawText).toContain('\\p1');
    expect(insert.event.rawText).toContain('m 100 120 l 340 120 340 200 100 200 c');
    expect(insert.event.rawText.endsWith('{\\p0}')).toBe(true);
  });

  it('returns a contact sheet image', async () => {
    const { context } = createContext();
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'inspect_video_range')!;
    const result = await tool.execute(
      { start_ms: 0, end_ms: 30_000, max_frames: 9, strategy: 'scene_changes', render_subtitles: false },
      context,
    );
    expect(result.images?.[0]?.mimeType).toBe('image/jpeg');
    expect(result.content).toContain('Contact sheet');
  });

  it('caps inspected frames and accepts a larger requested resolution', async () => {
    const { context } = createContext();
    const calls: unknown[] = [];
    context.mediaEngine = {
      ...context.mediaEngine!,
      extractFrames: async (request) => {
        calls.push(request);
        return [
          {
            timestampMs: request.timestampsMs[0]!,
            dataUrl: 'data:image/jpeg;base64,AAAA',
            width: request.width ?? 1920,
            height: request.height ?? 1080,
            label: '#1',
          },
        ];
      },
    };
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'inspect_frame')!;
    await tool.execute({ timestamp_ms: 1000, render_subtitles: false, show_coord_grid: false }, context);
    expect(calls[0]).toMatchObject({ width: 1280, height: 720 });
    await tool.execute(
      { timestamp_ms: 1000, render_subtitles: false, show_coord_grid: false, max_edge_px: 4096 },
      context,
    );
    expect(calls[1]).toMatchObject({ width: 1920, height: 1080 });
    const crop = await tool.execute(
      {
        timestamp_ms: 1000,
        render_subtitles: false,
        show_coord_grid: false,
        crop_norm: [0.25, 0.25, 0.5, 0.5],
      },
      context,
    );
    expect(calls[2]).toMatchObject({ width: 960, height: 540 });
    expect(crop.content).toContain('960×540');
  });

  it('reads compact audio activity and speech segments', async () => {
    const { context } = createContext();
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'get_audio_activity')!;
    const result = await tool.execute(
      { start_ms: 0, end_ms: 5000, resolution_ms: 100, max_bins: 50 },
      context,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('silence analysis');
    expect(result.content).toContain('Speech/audio segments (2');
    expect(result.content).toContain('Peaks 0.00–1.00');
  });

  it('snaps timings to speech and reports unchanged cues', async () => {
    const { context, edits } = createContext();
    const doc = context.getDocument();
    const cue = doc.events[1]!;
    const media = context.getMedia()!;
    context.getMedia = () => ({
      ...media,
      speechSegments: [{ startMs: 4700, endMs: 7200 }],
    });
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'snap_timing_to_speech')!;
    const result = await tool.execute({ target: { ids: [cue.id] } }, context);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('Snapped 1 cue');
    expect(edits).toHaveBeenCalledWith(
      [expect.objectContaining({ id: cue.id, patch: expect.objectContaining({ startMs: 4700, endMs: 7200 }) })],
      expect.stringContaining('Snap 1 cue'),
    );
  });

  it('fixes overlaps and cleans unused styles deterministically', async () => {
    const { context, edits } = createContext();
    const tools = AGENT_TOOLS;
    const doc = structuredClone(context.getDocument());
    doc.events[1] = { ...doc.events[1]!, endMs: 7500 };
    context.getDocument = () => doc;
    const overlaps = await tools.find((tool) => tool.name === 'fix_overlaps')!.execute(
      { small_overlap_ms: 250 },
      context,
    );
    expect(overlaps.isError).toBeFalsy();
    expect(overlaps.content).toContain('Resolved 1');
    expect(edits).toHaveBeenCalled();

    const styleDoc = structuredClone(context.getDocument());
    styleDoc.styles = {
      ...styleDoc.styles,
      Unused: { ...styleDoc.styles.Default!, name: 'Unused' },
    };
    context.getDocument = () => styleDoc;
    const clean = await tools.find((tool) => tool.name === 'clean_unused_styles')!.execute({}, context);
    expect(clean.isError).toBeFalsy();
    expect(clean.content).toContain('Removed 1 unused style: Unused');
  });

  it('exposes convert_to_ass only in SRT mode', async () => {
    const { context } = createContext(false, 'srt');
    context.convertSrtToAss = vi.fn(async () => ({ lineCount: 12 }));
    expect(getToolsForMode('srt', false).map((tool) => tool.name)).toContain('convert_to_ass');
    expect(getToolsForMode('ass', false).map((tool) => tool.name)).not.toContain('convert_to_ass');
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'convert_to_ass')!;
    const result = await tool.execute({}, context);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('Converted the document to ASS (12 lines)');
    expect(context.convertSrtToAss).toHaveBeenCalled();
  });

  it('prunes images from earlier turns while keeping text history', () => {
    const messages = [
      {
        role: 'user' as const,
        content: [{ type: 'text' as const, text: 'keep' }],
      },
      {
        role: 'tool' as const,
        content: [
          { type: 'text' as const, text: 'frame description' },
          { type: 'image' as const, dataUrl: 'data:image/jpeg;base64,AAAA', mimeType: 'image/jpeg' },
        ],
        toolCallId: 'c1',
        toolName: 'inspect_frame',
      },
    ];
    const pruned = pruneHistoryImages(messages);
    expect(pruned.removedImages).toBe(1);
    expect(pruned.messages[0]).toBe(messages[0]);
    expect(pruned.messages[1]!.content[0]).toEqual({ type: 'text', text: 'frame description' });
    expect(pruned.messages[1]!.content[1]).toMatchObject({ type: 'text' });
    expect(messages[1]!.content[1]).toMatchObject({ type: 'image' });
  });

  it('validates arguments before execution through the loop', async () => {
    const { context } = createContext();
    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'shift_timing')!;
    const parsed = tool.schema.safeParse({ target: {}, delta_ms: 'nope' });
    expect(parsed.success).toBe(false);
  });
});

describe('agent loop', () => {
  const config = createProviderConfig('custom', {
    baseUrl: 'https://provider.test/v1',
    modelId: 'vision-tools',
    capabilities: { vision: true, toolCalling: true, maxContextTokens: 128_000, maxImagesPerTurn: 4 },
  });

  it('executes a tool then completes', async () => {
    const http = new MockHttp([
      () => toolCallResponse('query_subtitles', { search_text: 'Akira', limit: 2 }),
      () => contentResponse('I found the lines.'),
    ]);
    const { context } = createContext();
    const events: string[] = [];
    const result = await runAgent({
      provider: config,
      apiKey: '',
      http,
      systemPrompt: 'You are a subtitle editor.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Find Akira lines.' }] }],
      tools: getToolsForMode('ass', false),
      toolContext: context,
      maxSteps: 4,
      onEvent: (event) => events.push(event.type),
    });
    expect(result.status).toBe('completed');
    expect(result.finalText).toBe('I found the lines.');
    expect(result.toolEvents[0]?.status).toBe('ok');
    expect(result.toolEvents).toHaveLength(1);
    expect(events).toContain('tool_started');
    expect(events).toContain('tool_finished');
    expect(result.usage.totalTokens).toBe(165);
    const secondBody = JSON.parse(String(http.requests[1]?.init.body));
    expect(JSON.stringify(secondBody.messages)).toContain('"role":"tool"');
  });

  it('reports successful request time and output speed in usage events', async () => {
    const events: AgentRunEvent[] = [];
    const result = await runAgent({
      provider: config,
      apiKey: '',
      http: new MockHttp([() => contentResponse('Fast enough.')]),
      systemPrompt: 'You are a subtitle editor.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Say done.' }] }],
      tools: getToolsForMode('ass', false),
      toolContext: createContext().context,
      maxSteps: 4,
      onEvent: (event) => events.push(event),
    });
    expect(result.status).toBe('completed');
    const usageEvent = events.find(
      (event): event is Extract<AgentRunEvent, { type: 'usage' }> => event.type === 'usage',
    );
    expect(usageEvent?.requestMs).toBeGreaterThanOrEqual(1);
    expect(usageEvent?.usage.outputTokens).toBe(5);
    expect(usageEvent?.tokensPerSecond).toBeCloseTo(5 / (usageEvent!.requestMs / 1000));
  });

  it('uses a 150-step default guard, caps at 300, and can be disabled', async () => {
    const { context } = createContext();
    const guards: Array<number | null> = [];
    const base = {
      provider: config,
      apiKey: '',
      systemPrompt: 'You are a subtitle editor.',
      messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Say done.' }] }],
      tools: getToolsForMode('ass', false),
      toolContext: context,
      onEvent: (event: { type: string; maxSteps?: number | null }) => {
        if (event.type === 'run_started') guards.push(event.maxSteps ?? null);
      },
    };

    const defaults = await runAgent({
      ...base,
      http: new MockHttp([() => contentResponse('Done.')]),
    });
    expect(defaults.status).toBe('completed');

    const capped = await runAgent({
      ...base,
      maxSteps: 500,
      http: new MockHttp([() => contentResponse('Done.')]),
    });
    expect(capped.status).toBe('completed');

    const disabled = await runAgent({
      ...base,
      maxSteps: null,
      http: new MockHttp([
        () => toolCallResponse('query_subtitles', { search_text: 'the', limit: 1 }),
        () => toolCallResponse('query_subtitles', { search_text: 'the', limit: 1 }),
        () => contentResponse('Done.'),
      ]),
    });
    expect(disabled.status).toBe('completed');
    expect(disabled.steps).toBe(3);
    expect(guards).toEqual([150, 300, null]);
  });

  it('returns needs_approval without applying a destructive batch', async () => {
    const { context, getDocument } = createContext();
    const ids = getDocument().events.slice(0, 4).map((event) => event.id);
    const http = new MockHttp([
      () => toolCallResponse('batch_edit_subtitles', { reason: 'Delete four', ops: ids.map((id) => ({ op: 'delete', id })) }),
    ]);
    const result = await runAgent({
      provider: config,
      apiKey: '',
      http,
      systemPrompt: 'You are a subtitle editor.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Delete those.' }] }],
      tools: getToolsForMode('ass', false),
      toolContext: context,
      maxSteps: 2,
    });
    expect(result.status).toBe('needs_approval');
    expect(getDocument().events).toHaveLength(13);
  });

  it('applies a destructive batch when the run is pre-approved', async () => {
    const { context, getDocument } = createContext();
    const ids = getDocument().events.slice(0, 4).map((event) => event.id);
    const http = new MockHttp([
      () =>
        toolCallResponse('batch_edit_subtitles', {
          reason: 'Delete four',
          ops: ids.map((id) => ({ op: 'delete', id })),
        }),
      () => contentResponse('Deleted.'),
    ]);
    const result = await runAgent({
      provider: config,
      apiKey: '',
      http,
      systemPrompt: 'You are a subtitle editor.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Delete those.' }] }],
      tools: getToolsForMode('ass', false),
      toolContext: context,
      allowDestructive: true,
      maxSteps: 3,
    });
    expect(result.status).toBe('completed');
    expect(getDocument().events).toHaveLength(9);
  });

  it('exposes returned images and metadata on tool events', async () => {
    const http = new MockHttp([
      () =>
        toolCallResponse('inspect_video_range', {
          start_ms: 0,
          end_ms: 30_000,
          max_frames: 9,
          strategy: 'scene_changes',
          render_subtitles: false,
        }),
      () => contentResponse('The sign is at the top.'),
    ]);
    const { context } = createContext();
    const finished: AgentToolEvent[] = [];
    const result = await runAgent({
      provider: config,
      apiKey: '',
      http,
      systemPrompt: 'You are a subtitle editor.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect the opening.' }] }],
      tools: getToolsForMode('ass', false),
      toolContext: context,
      maxSteps: 3,
      onEvent: (event) => {
        if (event.type === 'tool_finished') finished.push(event.tool);
      },
    });

    expect(result.status).toBe('completed');
    expect(finished[0]?.imagePreviews?.[0]?.dataUrl).toMatch(/^data:image\//);
    expect(finished[0]?.meta?.frameTimestamps).toBeInstanceOf(Array);
  });

  it('stops a run when the signal is already aborted', async () => {
    const { context } = createContext();
    const controller = new AbortController();
    controller.abort();
    const result = await runAgent({
      provider: config,
      apiKey: '',
      http: new MockHttp([]),
      systemPrompt: 'x',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
      toolContext: context,
      signal: controller.signal,
    });
    expect(result.status).toBe('aborted');
  });

  it('surfaces provider errors as run errors', async () => {
    const http = new MockHttp([]);
    http.request = async () => jsonResponse({ error: { message: 'bad key' } }, 401);
    const { context } = createContext();
    const result = await runAgent({
      provider: config,
      apiKey: 'bad',
      http,
      systemPrompt: 'x',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
      toolContext: context,
    });
    expect(result.status).toBe('error');
    expect(result.finalText).toContain('Authentication failed');
  });

  it('emits retry events while waiting, then finishes after a transient 429', async () => {
    const http = new MockHttp([
      () => jsonResponse({ error: { message: 'too many requests' } }, 429, { 'retry-after': '0' }),
      () => contentResponse('Recovered after a retry.'),
    ]);
    const { context } = createContext();
    const events: AgentRunEvent[] = [];
    const result = await runAgent({
      provider: config,
      apiKey: 'key',
      http,
      systemPrompt: 'x',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
      toolContext: context,
      onEvent: (event) => events.push(event),
    });
    expect(result.status).toBe('completed');
    expect(result.finalText).toBe('Recovered after a retry.');
    expect(http.requests).toHaveLength(2);
    const retry = events.find(
      (event): event is Extract<AgentRunEvent, { type: 'retry' }> => event.type === 'retry',
    );
    expect(retry).toMatchObject({
      attempt: 1,
      maxAttempts: 4,
      delayMs: 0,
    });
    expect(retry?.message).toMatch(/Rate limited/i);
  });
});

describe('frame inspection and sanitizer feedback', () => {
  it('passes partial-frame crops and PlayRes to the media engine', async () => {
    const { context } = createContext();
    const extractFrames = vi.fn(async (request: Parameters<NonNullable<AgentToolContext['mediaEngine']>['extractFrames']>[0]) =>
      request.timestampsMs.map((timestampMs) => ({
        timestampMs,
        dataUrl: 'data:image/jpeg;base64,AAAA',
        width: 960,
        height: 270,
        label: '#1',
      })),
    );
    const sampleColor = vi.fn(async (_file: unknown, timestampMs: number) => ({
      timestampMs,
      colorHex: '#123456',
      width: 1920,
      height: 1080,
    }));
    const tool = getToolsForMode('ass', false).find((candidate) => candidate.name === 'inspect_frame')!;
    const input = tool.schema.parse({
      timestamp_ms: 1333,
      crop_norm: [0.25, 0.5, 0.5, 0.25],
      show_coord_grid: true,
      sample_color_at: [480.4, 540.6],
    });
    const result = await tool.execute(input, {
      ...context,
      mediaEngine: { ...context.mediaEngine!, extractFrames, sampleColor },
    });
    expect(extractFrames).toHaveBeenCalledWith(
      expect.objectContaining({
        timestampsMs: [1333],
        cropNorm: [0.25, 0.5, 0.5, 0.25],
        showCoordinateGrid: true,
        playResX: 1920,
        playResY: 1080,
        renderSubtitles: false,
      }),
    );
    expect(sampleColor).toHaveBeenCalledWith(expect.anything(), 1333, 480, 541);
    expect(result.content).toContain('Partial crop');
    expect(result.content).toContain('#123456');
    expect(result.meta).toMatchObject({
      width: 960,
      height: 270,
      cropNorm: [0.25, 0.5, 0.5, 0.25],
      sampledColor: '#123456',
    });
  });

  it('rejects crop rectangles that leave the frame or have zero size', () => {
    const tool = getToolsForMode('ass', false).find((candidate) => candidate.name === 'inspect_frame')!;
    expect(() => tool.schema.parse({ timestamp_ms: 0, crop_norm: [0.8, 0, 0.5, 0.5] })).toThrow();
    expect(() => tool.schema.parse({ timestamp_ms: 0, crop_norm: [0, 0.8, 0.5, 0.5] })).toThrow();
    expect(() => tool.schema.parse({ timestamp_ms: 0, crop_norm: [0, 0, 0, 0.5] })).toThrow();
    expect(() => tool.schema.parse({ timestamp_ms: 0, crop_norm: [-0.1, 0, 0.5, 0.5] })).toThrow();
  });

  it('reports sanitizer repairs back to the model after a batch edit', async () => {
    const { context, getDocument } = createContext();
    const target = getDocument().events[0]!;
    const tool = getToolsForMode('ass', false).find(
      (candidate) => candidate.name === 'batch_edit_subtitles',
    )!;
    const input = tool.schema.parse({
      reason: 'Fix the title line',
      ops: [
        {
          op: 'update',
          id: target.id,
          line: { text: '{an8}{pos(205,175)}{fad(300,250)}清{N}风' },
        },
      ],
    });
    const result = await tool.execute(input, context);
    expect(getDocument().events[0]?.rawText).toBe(
      '{\\an8}{\\pos(205,175)}{\\fad(300,250)}清\\N风',
    );
    expect(result.content).toContain('Sanitizer:');
    expect(result.content).toContain('malformed ASS override');
    expect(result.content).not.toContain('{an8}{pos');
  });

  it('accepts update fields placed beside line and rejects empty no-op updates', async () => {
    const { context, getDocument } = createContext();
    const target = getDocument().events[0]!;
    const tool = getToolsForMode('ass', false).find(
      (candidate) => candidate.name === 'batch_edit_subtitles',
    )!;
    const flatInput = tool.schema.parse({
      reason: 'Use a flattened update shape',
      ops: [{ op: 'update', id: target.id, text: 'Flattened update text', startMs: 1000 }],
    });
    await tool.execute(flatInput, context);
    expect(getDocument().events[0]?.rawText).toBe('Flattened update text');
    expect(getDocument().events[0]?.startMs).toBe(1000);

    const aliasInput = tool.schema.parse({
      reason: 'Use the rawText alias',
      ops: [{ op: 'update', id: target.id, line: { rawText: 'Alias update text' } }],
    });
    await tool.execute(aliasInput, context);
    expect(getDocument().events[0]?.rawText).toBe('Alias update text');

    expect(() =>
      tool.schema.parse({
        reason: 'Use an unknown key',
        ops: [{ op: 'update', id: target.id, line: { unknownField: 'x' } }],
      }),
    ).toThrow();

    const emptyInput = tool.schema.parse({
      reason: 'Try an empty update',
      ops: [{ op: 'update', id: target.id }],
    });
    await expect(tool.execute(emptyInput, context)).rejects.toThrow(/has no fields to change/);

    const sameInput = tool.schema.parse({
      reason: 'Try an unchanged update',
      ops: [{ op: 'update', id: target.id, line: { text: 'Alias update text' } }],
    });
    await expect(tool.execute(sameInput, context)).rejects.toThrow(/does not change any value/);
    expect(getDocument().events[0]?.rawText).toBe('Alias update text');
  });
});

describe('compaction and frame planning', () => {
  it('keeps recent messages and strips old images', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: [{ type: 'text', text: 'system' }] },
      { role: 'user', content: [{ type: 'text', text: 'long request '.repeat(200) }] },
      { role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
      {
        role: 'tool',
        toolCallId: 'call',
        toolName: 'inspect',
        content: [
          { type: 'text', text: 'tool payload '.repeat(200) },
          { type: 'image', dataUrl: 'data:image/png;base64,AAAA', mimeType: 'image/png' },
        ],
      },
      { role: 'user', content: [{ type: 'text', text: 'latest' }] },
    ];
    const result = compactMessages(messages, { maxTokens: 200, keepRecentMessages: 2, keepRecentImages: 0 });
    expect(result.compacted).toBe(true);
    expect(result.afterTokens).toBeLessThan(result.beforeTokens);
    expect(result.removedImages).toBeGreaterThanOrEqual(1);
    expect(estimateMessageTokens(result.messages)).toBeLessThan(result.beforeTokens);
  });

  it('plans uniform and scene-aware timestamps', () => {
    expect(planFrameTimestamps({ startMs: 0, endMs: 9000, maxFrames: 3, strategy: 'uniform' })).toEqual([
      1500, 4500, 7500,
    ]);
    const scenes = planFrameTimestamps({
      startMs: 0,
      endMs: 9000,
      maxFrames: 3,
      strategy: 'scene_changes',
      sceneBoundariesMs: [3000, 6000],
    });
    expect(scenes).toHaveLength(3);
    expect(scenes).toEqual([...scenes].sort((a, b) => a - b));
  });
});
