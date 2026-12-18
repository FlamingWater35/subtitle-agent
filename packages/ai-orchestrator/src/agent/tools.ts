import { z } from 'zod';
import {
  type ApplyResult,
  type AssStyle,
  type EventChange,
  type GlossaryEntry,
  type MediaMetadata,
  type ParseIssue,
  type SubtitleDocument,
  type SubtitleMode,
  type SubtitleOperation,
  DEFAULT_STYLE_NAME,
  createDefaultStyle,
  createEvent,
  formatClock,
  assessBatchSafety,
  createCheckpoint,
  cssColorToAssColor,
  diffText,
  getModeCapabilities,
  mergeAssOverrideTags,
  resolveOverlaps,
  serializeAss,
  shapeToDrawing,
  snapEventsToSpeech,
  srtInlineToAss,
  subtitleMatchesSearch,
  subtitlePlainText,
  type SpeechSegment,
} from '@subtitle-agent/core-domain';
import type {
  ContactSheetResult,
  FileRef,
  FrameImage,
  MediaEnginePort,
  RagStorePort,
} from '@subtitle-agent/platform-ports';
import type { ImageContent, ToolSchema } from '../providers/types.js';
import { estimateTokens } from '../providers/types.js';
import {
  buildAudioActivity,
  formatAudioActivity,
  speechSegmentsFromPeaks,
} from './audio-activity.js';

export interface EditsResult {
  applied: boolean;
  changes: EventChange[];
  issues: ParseIssue[];
  requiresApproval: boolean;
  message: string;
}

export interface GlossaryWriteResult {
  entries: GlossaryEntry[];
  rejected: number;
  conflicts: Array<{ key: string; resolution: string }>;
}

export interface AgentToolContext {
  getDocument(): SubtitleDocument;
  getGlossary(): GlossaryEntry[];
  getMedia(): MediaMetadata | null;
  getMediaFile(): FileRef | null;
  mediaEngine: MediaEnginePort | null;
  rag: RagStorePort | null;
  sourceCount: number;
  mode: SubtitleMode;
  allowDestructive: boolean;
  signal?: AbortSignal;
  applyEdits(operations: SubtitleOperation[], reason: string): Promise<EditsResult>;
  searchFonts?(
    input: AgentFontSearchInput,
  ): Promise<AgentFontSearchResult>;
  upsertGlossary(entries: Array<{
    sourceTerm: string;
    targetTerm: string;
    aliases?: string[];
    category?: GlossaryEntry['category'];
    notes?: string;
    preferredStyle?: string;
  }>): Promise<GlossaryWriteResult>;
  createCheckpoint(label: string): Promise<{ id: string; label: string }>;
  loadEmbeddedSubtitle?(streamIndex: number): Promise<{ lineCount: number; format: string }>;
  convertSrtToAss?(): Promise<{ lineCount: number }>;
  openVideoExport?(preset: {
    replaceSubtitleIndex?: number | null;
    fontFamilies?: string[];
  }): Promise<void>;
  requestFrameApproval?(summary: string): Promise<boolean>;
}

export interface AgentFontSearchInput {
  query?: string;
  source: 'all' | 'system' | 'catalog';
  limit: number;
}

export interface AgentFontSearchResult {
  installed: Array<{ family: string; styles: string[] }>;
  catalog: Array<{ family: string; category: string }>;
  installedTotal: number;
  catalogTotal: number;
}

export interface ToolExecutionResult {
  content: string;
  images?: ImageContent[];
  isError?: boolean;
  requiresApproval?: boolean;
  meta?: Record<string, unknown>;
}

export interface AgentToolDefinition<T = unknown> {
  name: string;
  description: string;
  schema: z.ZodType<T>;
  mode: 'all' | 'ass' | 'srt';
  execute(input: T, ctx: AgentToolContext): Promise<ToolExecutionResult>;
}

const ms = z.number().int().min(0).max(24 * 60 * 60 * 1000);
const id = z.string().min(1);

const timelineFields = {
  startMs: ms,
  endMs: ms,
  text: z.string().min(1).max(20_000),
  style: z.string().optional(),
  layer: z.number().int().min(0).max(100).optional(),
  actor: z.string().max(200).optional(),
  marginL: z.number().int().min(0).max(5000).optional(),
  marginR: z.number().int().min(0).max(5000).optional(),
  marginV: z.number().int().min(0).max(5000).optional(),
  effect: z.string().max(200).optional(),
  category: z.enum(['dialogue', 'sign', 'karaoke', 'note']).optional(),
  isComment: z.boolean().optional(),
};

const batchEditSchema = z.object({
  reason: z.string().min(3).max(500).describe('Why this edit is being made.'),
  ops: z
    .array(
      z.discriminatedUnion('op', [
        z.object({
          op: z.literal('insert'),
          line: z.object(timelineFields).strict(),
        }).strict(),
        z.object({
          op: z.literal('update'),
          id,
          line: z
            .object({
              ...timelineFields,
              rawText: z
                .string()
                .min(1)
                .max(20_000)
                .optional()
                .describe('Alias for text; useful when updating the raw ASS string.'),
            })
            .partial()
            .strict()
            .optional(),
          // Compatibility aliases: some providers put updated fields next to
          // `line` instead of inside it. Merge them into the line patch so a
          // structurally reasonable edit is not silently dropped as a no-op.
          startMs: ms.optional(),
          endMs: ms.optional(),
          text: z.string().min(1).max(20_000).optional(),
          rawText: z.string().min(1).max(20_000).optional(),
          style: z.string().optional(),
          layer: z.number().int().min(0).max(100).optional(),
          actor: z.string().max(200).optional(),
          marginL: z.number().int().min(0).max(5000).optional(),
          marginR: z.number().int().min(0).max(5000).optional(),
          marginV: z.number().int().min(0).max(5000).optional(),
          effect: z.string().max(200).optional(),
          category: z.enum(['dialogue', 'sign', 'karaoke', 'note']).optional(),
          isComment: z.boolean().optional(),
        }).strict(),
        z.object({
          op: z.literal('delete'),
          id,
        }).strict(),
      ]),
    )
    .min(1)
    .max(100),
});

const shiftTimingSchema = z.object({
  target: z.object({
    ids: z.array(id).max(500).optional(),
    range_ms: z.tuple([ms, ms]).optional(),
  }),
  delta_ms: z.number().int().min(-60_000).max(60_000),
});

function lineLabel(event: { index: number; startMs: number; endMs: number; style: string; actor: string; rawText: string; id: string }): string {
  const raw = event.rawText.replace(/\s+/g, ' ').trim();
  const truncated = raw.length > 220;
  const text = truncated ? `${raw.slice(0, 220)}…` : raw;
  const plain = subtitlePlainText(event.rawText).replace(/\s+/g, ' ').trim();
  const markupLength = (event.rawText.match(/\{[^}]*\}|<[^>]*>|\\[Nnh]/g) ?? []).join('').length;
  // Long tag-heavy lines must not hide their dialogue behind an overridden preview.
  const displayNote =
    plain && plain !== raw && (truncated || markupLength > raw.length * 0.35)
      ? `\n  ↳ text: ${plain.slice(0, 240)}${plain.length > 240 ? '…' : ''}`
      : '';
  return `#${event.index + 1} [${event.id}] ${formatClock(event.startMs)}–${formatClock(event.endMs)} ${event.style}${event.actor ? ` (${event.actor})` : ''}: ${text}${displayNote}`;
}

function summarizeChanges(changes: EventChange[]): string {
  if (changes.length === 0) return 'No document changes.';
  const counts = changes.reduce(
    (acc, change) => {
      acc[change.kind] += 1;
      return acc;
    },
    { added: 0, removed: 0, modified: 0 },
  );
  const detail = changes
    .slice(0, 30)
    .map((change) => {
      const event = change.after ?? change.before!;
      if (change.kind === 'added') return `+ ${lineLabel(event)}`;
      if (change.kind === 'removed') return `- ${lineLabel(event)}`;
      const fields = change.changedFields.join(', ');
      return `~ ${lineLabel(event)} [${fields}]`;
    })
    .join('\n');
  return `${counts.added} added, ${counts.removed} removed, ${counts.modified} modified\n${detail}`;
}

function requireMedia(ctx: AgentToolContext): { engine: MediaEnginePort; file: FileRef } {
  if (!ctx.mediaEngine || !ctx.getMediaFile()) {
    throw new Error('No video is loaded. Ask the user to open a video before inspecting frames.');
  }
  return { engine: ctx.mediaEngine, file: ctx.getMediaFile()! };
}

const getProjectOverviewTool: AgentToolDefinition<Record<string, never>> = {
  name: 'get_project_overview',
  description:
    'Return the video resolution, FPS, duration, subtitle format, line count, style names, scene boundaries, and audio-activity status. Call this first.',
  mode: 'all',
  schema: z.object({}),
  async execute(_input, ctx) {
    const doc = ctx.getDocument();
    const media = ctx.getMedia();
    const caps = getModeCapabilities(ctx.mode);
    const scenes = media?.sceneBoundariesMs ?? [];
    const speech = media?.speechSegments ?? [];
    const scenePreview = scenes.slice(0, 24).map((value) => formatClock(value));
    const text = [
      `Format: ${doc.format.toUpperCase()}${caps.canTypesetSigns ? ' (typesetting enabled)' : ' (styles disabled)'}`,
      `PlayRes: ${doc.scriptInfo.playResX}×${doc.scriptInfo.playResY}`,
      media ? `Video: ${media.fileName} · ${media.width}×${media.height} · ${media.fps.toFixed(3)} fps · ${formatClock(media.durationMs)}` : 'Video: none loaded',
      media ? `Container/codec: ${media.container} / ${media.videoCodec} + ${media.audioCodec}` : '',
      `Lines: ${doc.events.length} (${doc.events.filter((event) => event.isComment).length} comments)`,
      `Styles: ${Object.keys(doc.styles).join(', ')}`,
      `Scene cuts: ${scenes.length}${scenePreview.length ? ` — ${scenePreview.join(', ')}${scenes.length > 24 ? ' …' : ''}` : ''}`,
      `Audio activity: ${speech.length > 0 ? `${speech.length} speech segment${speech.length === 1 ? '' : 's'} available via get_audio_activity` : 'none stored yet — get_audio_activity can derive a waveform fallback'}`,
      `Glossary terms: ${ctx.getGlossary().length} · Source chunks available: ${ctx.sourceCount}`,
    ]
      .filter(Boolean)
      .join('\n');
    return { content: text, meta: { lineCount: doc.events.length, sceneCount: scenes.length } };
  },
};

const querySubtitlesSchema = z.object({
  start_ms: ms.optional(),
  end_ms: ms.optional(),
  search_text: z.string().max(300).optional(),
  style: z.string().optional(),
  category: z.enum(['dialogue', 'sign', 'karaoke', 'note']).optional(),
  limit: z.number().int().min(1).max(50).default(50),
  offset: z.number().int().min(0).default(0),
});

const querySubtitlesTool: AgentToolDefinition<z.infer<typeof querySubtitlesSchema>> = {
  name: 'query_subtitles',
  description:
    'Read a page of subtitle lines. Filter by time range, text, style, or category. Text search matches both the raw line and its displayed text, ignoring ASS override tags, hard line breaks, HTML tags, entities, punctuation, case, and word order. Returns stable ids for editing. Max 50 lines per page; when more lines exist, the result reports the next offset to request.',
  mode: 'all',
  schema: querySubtitlesSchema,
  async execute(input, ctx) {
    const doc = ctx.getDocument();
    const search = input.search_text?.trim();
    const filtered = doc.events.filter((event) => {
      if (input.start_ms !== undefined && event.endMs < input.start_ms) return false;
      if (input.end_ms !== undefined && event.startMs > input.end_ms) return false;
      if (input.style && event.style !== input.style) return false;
      if (input.category && event.category !== input.category) return false;
      if (search && !subtitleMatchesSearch(event.rawText, search)) return false;
      return true;
    });
    const offset = input.offset ?? 0;
    const limit = input.limit ?? 50;
    const page = filtered.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const more =
      nextOffset < filtered.length
        ? ` More lines are available: call query_subtitles with offset=${nextOffset}.`
        : '';
    const content =
      page.length === 0
        ? `No lines matched. Total in document: ${doc.events.length}.`
        : [
            `${filtered.length} matching lines; showing ${offset + 1}–${nextOffset}.${more}`,
            ...page.map(lineLabel),
          ].join('\n');
    return {
      content,
      meta: {
        total: filtered.length,
        returned: page.length,
        hasMore: nextOffset < filtered.length,
      },
    };
  },
};

const batchEditTool: AgentToolDefinition<z.infer<typeof batchEditSchema>> = {
  name: 'batch_edit_subtitles',
  description:
    'Atomically insert, update, or delete subtitle lines. Prefer small purposeful batches (<= 30). Times are integer milliseconds. Text is lossless. In ASS mode, override tags must sit in a brace block and start with a backslash, for example {\\an8\\pos(205,175)\\fad(300,250)}清\\N风; {an8}, {pos(...)}, and {N} are NOT valid overrides or line breaks. Prefer apply_ass_typesetting for positioning and effects. Update shape: {"op":"update","id":"...","line":{"startMs":480,"endMs":1450,"text":"{\\\\an8\\\\pos(205,175)\\\\fad(300,250)}清\\\\N风"}} (text is the canonical key; rawText is accepted as an alias). Put every changed field inside "line"; include timing and text in the same op. The batch is sanitized and can be reverted as one undo step.',
  mode: 'all',
  schema: batchEditSchema,
  async execute(input, ctx) {
    const doc = ctx.getDocument();
    const operations: SubtitleOperation[] = [];
    for (const op of input.ops) {
      if (op.op === 'insert') {
        const event = createEvent({
          startMs: op.line.startMs,
          endMs: op.line.endMs,
          rawText: op.line.text,
          style: op.line.style ?? (doc.styles[DEFAULT_STYLE_NAME] ? DEFAULT_STYLE_NAME : Object.keys(doc.styles)[0]),
          layer: op.line.layer ?? 0,
          actor: op.line.actor ?? '',
          marginL: op.line.marginL ?? 0,
          marginR: op.line.marginR ?? 0,
          marginV: op.line.marginV ?? 0,
          effect: op.line.effect ?? '',
          category: op.line.category ?? 'dialogue',
          isComment: op.line.isComment ?? false,
          lastModifiedBy: 'agent',
        });
        operations.push({ type: 'insert', event });
      } else if (op.op === 'update') {
        const existing = doc.events.find((event) => event.id === op.id);
        if (!existing) throw new Error(`Line id "${op.id}" was not found. Query current ids first.`);
        const fields: {
          startMs?: number;
          endMs?: number;
          text?: string;
          rawText?: string;
          style?: string;
          layer?: number;
          actor?: string;
          marginL?: number;
          marginR?: number;
          marginV?: number;
          effect?: string;
          category?: 'dialogue' | 'sign' | 'karaoke' | 'note';
          isComment?: boolean;
        } = { ...(op.line ?? {}) };
        if (op.startMs !== undefined) fields.startMs = op.startMs;
        if (op.endMs !== undefined) fields.endMs = op.endMs;
        if (op.text !== undefined) fields.text = op.text;
        if (op.rawText !== undefined) fields.rawText = op.rawText;
        if (op.style !== undefined) fields.style = op.style;
        if (op.layer !== undefined) fields.layer = op.layer;
        if (op.actor !== undefined) fields.actor = op.actor;
        if (op.marginL !== undefined) fields.marginL = op.marginL;
        if (op.marginR !== undefined) fields.marginR = op.marginR;
        if (op.marginV !== undefined) fields.marginV = op.marginV;
        if (op.effect !== undefined) fields.effect = op.effect;
        if (op.category !== undefined) fields.category = op.category;
        if (op.isComment !== undefined) fields.isComment = op.isComment;
        const hasAnyField = Object.values(fields).some((value) => value !== undefined);
        if (!hasAnyField) {
          throw new Error(
            `Update for line #${existing.index + 1} (${op.id}) has no fields to change. Put the changes inside "line", for example {"op":"update","id":"${op.id}","line":{"startMs":480,"endMs":1450,"text":"..."}}. Include at least one of startMs, endMs, text, style, layer, actor, category, isComment.`,
          );
        }
        const patch: Partial<typeof existing> = { lastModifiedBy: 'agent' };
        if (fields.startMs !== undefined) patch.startMs = fields.startMs;
        if (fields.endMs !== undefined) patch.endMs = fields.endMs;
        const nextText = fields.text ?? fields.rawText;
        if (nextText !== undefined) {
          patch.rawText = ctx.mode === 'ass' ? nextText : srtInlineToAss(nextText);
        }
        if (fields.style !== undefined) patch.style = fields.style;
        if (fields.layer !== undefined) patch.layer = fields.layer;
        if (fields.actor !== undefined) patch.actor = fields.actor;
        if (fields.marginL !== undefined) patch.marginL = fields.marginL;
        if (fields.marginR !== undefined) patch.marginR = fields.marginR;
        if (fields.marginV !== undefined) patch.marginV = fields.marginV;
        if (fields.effect !== undefined) patch.effect = fields.effect;
        if (fields.category !== undefined) patch.category = fields.category;
        if (fields.isComment !== undefined) patch.isComment = fields.isComment;
        const changesAnything =
          (patch.startMs !== undefined && patch.startMs !== existing.startMs) ||
          (patch.endMs !== undefined && patch.endMs !== existing.endMs) ||
          (patch.rawText !== undefined && patch.rawText !== existing.rawText) ||
          (patch.style !== undefined && patch.style !== existing.style) ||
          (patch.layer !== undefined && patch.layer !== existing.layer) ||
          (patch.actor !== undefined && patch.actor !== existing.actor) ||
          (patch.marginL !== undefined && patch.marginL !== existing.marginL) ||
          (patch.marginR !== undefined && patch.marginR !== existing.marginR) ||
          (patch.marginV !== undefined && patch.marginV !== existing.marginV) ||
          (patch.effect !== undefined && patch.effect !== existing.effect) ||
          (patch.category !== undefined && patch.category !== existing.category) ||
          (patch.isComment !== undefined && patch.isComment !== existing.isComment);
        if (!changesAnything) {
          throw new Error(
            `Update for line #${existing.index + 1} (${op.id}) does not change any value. If you meant to edit text, include it inside "line": {"text":"..."}; do not send an empty update.`,
          );
        }
        operations.push({ type: 'update', id: op.id, patch });
      } else {
        if (!doc.events.some((event) => event.id === op.id)) {
          throw new Error(`Line id "${op.id}" was not found. Query current ids first.`);
        }
        operations.push({ type: 'delete', id: op.id });
      }
    }

    const safety = assessBatchSafety(doc, operations);
    if (safety.requiresApproval && !ctx.allowDestructive) {
      return {
        content: `${safety.reason} This needs explicit approval before it is applied. Ask the user to approve the deletion, then retry with approval enabled.`,
        requiresApproval: true,
        meta: { deletedCount: safety.deletedCount, deletedRatio: safety.deletedRatio },
      };
    }
    const result = await ctx.applyEdits(operations, input.reason);
    if (!result.applied) {
      return { content: result.message, isError: true, meta: { changes: result.changes.length } };
    }
    const warnings = result.issues
      .slice(0, 5)
      .map((issue) => `- ${issue.message}`)
      .join('\n');
    return {
      content: `${result.message}\n${summarizeChanges(result.changes)}${warnings ? `\nSanitizer:\n${warnings}` : ''}`,
      meta: { changes: result.changes.length, issues: result.issues.length },
    };
  },
};

const shiftTimingTool: AgentToolDefinition<z.infer<typeof shiftTimingSchema>> = {
  name: 'shift_timing',
  description:
    'Shift start and end times of selected lines or a time range by delta_ms. Deterministic; no other fields change.',
  mode: 'all',
  schema: shiftTimingSchema,
  async execute(input, ctx) {
    const doc = ctx.getDocument();
    const ids = new Set(input.target.ids ?? []);
    const range = input.target.range_ms;
    const targets = doc.events.filter((event) => {
      if (ids.size > 0) return ids.has(event.id);
      if (range) return event.startMs < range[1] && event.endMs > range[0];
      return false;
    });
    if (targets.length === 0) return { content: 'No lines matched the timing target.', isError: true };
    const operations: SubtitleOperation[] = targets.map((event) => ({
      type: 'update',
      id: event.id,
      patch: {
        startMs: Math.max(0, event.startMs + input.delta_ms),
        endMs: Math.max(0, event.endMs + input.delta_ms),
        lastModifiedBy: 'agent',
      },
    }));
    const result = await ctx.applyEdits(operations, `Shift ${targets.length} lines by ${input.delta_ms} ms`);
    return {
      content: result.applied
        ? `Shifted ${targets.length} lines by ${input.delta_ms} ms.\n${summarizeChanges(result.changes)}`
        : result.message,
      isError: !result.applied,
      meta: { count: targets.length },
    };
  },
};

async function resolveSpeechActivity(
  ctx: AgentToolContext,
): Promise<{ segments: SpeechSegment[]; source: 'analysis' | 'waveform' }> {
  const media = ctx.getMedia();
  if (!media) throw new Error('No video is loaded. Open a video with audio first.');
  const stored = media.speechSegments ?? [];
  if (stored.length > 0) {
    return {
      segments: stored,
      source: media.speechSource === 'waveform' ? 'waveform' : 'analysis',
    };
  }
  const { engine, file } = requireMedia(ctx);
  const peaks = await engine.extractWaveform(file, 20);
  if (peaks.length === 0) {
    throw new Error('No audio waveform is available. The video may have no audio track.');
  }
  return { segments: speechSegmentsFromPeaks(peaks, 20), source: 'waveform' };
}

const getAudioActivitySchema = z.object({
  start_ms: ms.optional(),
  end_ms: ms.optional(),
  resolution_ms: z.number().int().min(20).max(2_000).default(100),
  max_bins: z.number().int().min(10).max(400).default(200),
});

const getAudioActivityTool: AgentToolDefinition<z.infer<typeof getAudioActivitySchema>> = {
  name: 'get_audio_activity',
  description:
    'Read detected speech/audio activity and a compact waveform envelope for a time range. Use it to align cue starts and ends to speech edges. Returns speech segments, silence gaps, and at most max_bins peaks (0–1). This is audio activity, not a transcript. Read-only; range defaults to the whole video.',
  mode: 'all',
  schema: getAudioActivitySchema,
  async execute(input, ctx) {
    const media = ctx.getMedia();
    if (!media) throw new Error('No video is loaded. Open a video with audio first.');
    const duration = media.durationMs > 0 ? Math.round(media.durationMs) : 0;
    const startMs = Math.max(0, Math.round(input.start_ms ?? 0));
    const requestedEnd = Math.round(input.end_ms ?? (duration > 0 ? duration : startMs + 1));
    const endMs = duration > 0 ? Math.min(duration, requestedEnd) : requestedEnd;
    if (endMs <= startMs) {
      return {
        content: `The range must have end_ms greater than start_ms and lie within the video (${formatClock(duration)}).`,
        isError: true,
      };
    }
    const { engine, file } = requireMedia(ctx);
    const binMs = Math.max(
      Math.round(input.resolution_ms),
      Math.ceil((endMs - startMs) / Math.max(1, input.max_bins)),
    );
    const samplesPerSecond = Math.min(120, Math.max(20, Math.ceil(1000 / Math.min(binMs, 100))));
    const peaks = await engine.extractWaveform(file, samplesPerSecond);
    if (peaks.length === 0) {
      return {
        content:
          'No audio waveform is available. The video may have no audio track, or this host could not decode it.',
        isError: true,
      };
    }
    // Waveform-derived segments are deliberately passed as empty so the builder
    // recomputes them from the requested range and labels the source correctly.
    const activitySegments =
      media.speechSource === 'waveform' ? [] : (media.speechSegments ?? []);
    const activity = buildAudioActivity(peaks, samplesPerSecond, activitySegments, {
      startMs,
      endMs,
      resolutionMs: input.resolution_ms,
      maxBins: input.max_bins,
    });
    return {
      content: formatAudioActivity(activity),
      meta: {
        startMs: activity.startMs,
        endMs: activity.endMs,
        binMs: activity.binMs,
        speechSegments: activity.speechSegments.length,
        source: activity.source,
      },
    };
  },
};

const snapSpeechSchema = z.object({
  target: z
    .object({
      ids: z.array(id).max(500).optional(),
      range_ms: z.tuple([ms, ms]).optional(),
    })
    .optional(),
  mode: z.enum(['both', 'start', 'end']).default('both'),
  max_shift_ms: z.number().int().min(0).max(2_000).default(400),
  min_duration_ms: z.number().int().min(100).max(5_000).default(350),
});

const snapTimingToSpeechTool: AgentToolDefinition<z.infer<typeof snapSpeechSchema>> = {
  name: 'snap_timing_to_speech',
  description:
    'Deterministically align cue start and/or end times to detected speech edges. Targets given ids, a time range, or all lines when target is omitted. Only moves a boundary when the activity edge is within max_shift_ms; never drops cues. This is the agent equivalent of the local Snap to speech quick action.',
  mode: 'all',
  schema: snapSpeechSchema,
  async execute(input, ctx) {
    const doc = ctx.getDocument();
    const ids = new Set(input.target?.ids ?? []);
    const range = input.target?.range_ms;
    const targets = doc.events.filter((event) => {
      if (ids.size > 0) return ids.has(event.id);
      if (range) return event.startMs < range[1] && event.endMs > range[0];
      return true;
    });
    if (targets.length === 0) return { content: 'No lines matched the speech-snap target.', isError: true };
    let activity: { segments: SpeechSegment[]; source: 'analysis' | 'waveform' };
    try {
      activity = await resolveSpeechActivity(ctx);
    } catch (error) {
      return {
        content: error instanceof Error ? error.message : String(error),
        isError: true,
      };
    }
    const result = snapEventsToSpeech(targets, activity.segments, {
      mode: input.mode,
      maxShiftMs: input.max_shift_ms,
      minDurationMs: input.min_duration_ms,
      lastModifiedBy: 'agent',
    });
    const sourceNote =
      activity.source === 'analysis'
        ? 'silence analysis'
        : 'waveform fallback (no stored silence analysis)';
    if (result.operations.length === 0) {
      return {
        content: `No cue boundaries changed. ${result.skipped} cue${result.skipped === 1 ? '' : 's'} were already aligned, shorter than ${input.min_duration_ms} ms, or had no activity edge within ${input.max_shift_ms} ms. Source: ${sourceNote}.`,
        meta: { changed: 0, skipped: result.skipped, source: activity.source },
      };
    }
    const applied = await ctx.applyEdits(
      result.operations,
      `Snap ${result.changed} cue${result.changed === 1 ? '' : 's'} to speech`,
    );
    return {
      content: applied.applied
        ? `Snapped ${result.changed} cue${result.changed === 1 ? '' : 's'} to speech; ${result.skipped} left unchanged. Source: ${sourceNote}.\n${summarizeChanges(applied.changes)}`
        : applied.message,
      isError: !applied.applied,
      meta: { changed: result.changed, skipped: result.skipped, source: activity.source },
    };
  },
};

const fixOverlapsSchema = z.object({
  small_overlap_ms: z.number().int().min(0).max(2_000).default(250),
});

const fixOverlapsTool: AgentToolDefinition<z.infer<typeof fixOverlapsSchema>> = {
  name: 'fix_overlaps',
  description:
    'Deterministically resolve overlapping dialogue cue boundaries. Overlaps up to small_overlap_ms trim the earlier cue; larger overlaps shift the later cue, always leaving a 10 ms gap. Layered signs, vector drawings and karaoke keep their timing and positions. This is the agent equivalent of the local Fix overlaps quick action.',
  mode: 'all',
  schema: fixOverlapsSchema,
  async execute(input, ctx) {
    const before = ctx.getDocument();
    const result = resolveOverlaps(before, input.small_overlap_ms);
    if (result.fixed === 0) {
      return { content: 'No overlaps found. Every cue boundary is already clean.', meta: { fixed: 0 } };
    }
    const previous = new Map(before.events.map((event) => [event.id, event]));
    const operations: SubtitleOperation[] = [];
    for (const event of result.document.events) {
      const old = previous.get(event.id);
      if (!old) continue;
      if (old.startMs === event.startMs && old.endMs === event.endMs) continue;
      operations.push({
        type: 'update',
        id: event.id,
        patch: { startMs: event.startMs, endMs: event.endMs, lastModifiedBy: 'agent' },
      });
    }
    const applied = await ctx.applyEdits(
      operations,
      `Resolve ${result.fixed} overlap${result.fixed === 1 ? '' : 's'}`,
    );
    return {
      content: applied.applied
        ? `Resolved ${result.fixed} overlapping cue boundar${result.fixed === 1 ? 'y' : 'ies'}.\n${summarizeChanges(applied.changes)}`
        : applied.message,
      isError: !applied.applied,
      meta: { fixed: result.fixed },
    };
  },
};

const cleanUnusedStylesTool: AgentToolDefinition<Record<string, never>> = {
  name: 'clean_unused_styles',
  description:
    'Deterministically remove ASS styles not referenced by any subtitle line, except Default. This is the agent equivalent of the local Clean styles quick action. ASS mode only.',
  mode: 'ass',
  schema: z.object({}),
  async execute(_input, ctx) {
    const doc = ctx.getDocument();
    const used = new Set(doc.events.map((event) => event.style));
    const unused = Object.keys(doc.styles).filter(
      (name) => name !== DEFAULT_STYLE_NAME && !used.has(name),
    );
    if (unused.length === 0) {
      return { content: 'No unused styles. Every style is referenced by at least one line.' };
    }
    const applied = await ctx.applyEdits(
      unused.map((name) => ({ type: 'deleteStyle' as const, name })),
      `Remove ${unused.length} unused style${unused.length === 1 ? '' : 's'}`,
    );
    return {
      content: applied.applied
        ? `Removed ${unused.length} unused style${unused.length === 1 ? '' : 's'}: ${unused.join(', ')}.`
        : applied.message,
      isError: !applied.applied,
      meta: { removed: unused.length },
    };
  },
};

const convertToAssTool: AgentToolDefinition<Record<string, never>> = {
  name: 'convert_to_ass',
  description:
    'Upgrade the current SRT document to lossless ASS deterministically, matching PlayRes to the loaded video and adding the pre-conversion checkpoint. This is the agent equivalent of the local Convert to ASS action. After conversion, ASS-only tools become available on the next agent run.',
  mode: 'srt',
  schema: z.object({}),
  async execute(_input, ctx) {
    if (ctx.getDocument().format !== 'srt') {
      return { content: 'The document is already in ASS format.', isError: true };
    }
    if (!ctx.convertSrtToAss) {
      return { content: 'SRT-to-ASS conversion is unavailable in this host.', isError: true };
    }
    const result = await ctx.convertSrtToAss();
    return {
      content: `Converted the document to ASS (${result.lineCount} lines) with a pre-conversion checkpoint. Styles and typesetting tools become available on the next agent run.`,
      meta: { lineCount: result.lineCount },
    };
  },
};

const glossaryLookupSchema = z.object({ terms: z.array(z.string().min(1)).min(1).max(30) });

const glossaryLookupTool: AgentToolDefinition<z.infer<typeof glossaryLookupSchema>> = {
  name: 'glossary_lookup',
  description:
    'Look up established character names, honorifics, recurring terms, and sign conventions. Use before translating or renaming anything.',
  mode: 'all',
  schema: glossaryLookupSchema,
  async execute(input, ctx) {
    const glossary = ctx.getGlossary();
    const doc = ctx.getDocument();
    const lines: string[] = [];
    for (const term of input.terms) {
      const needle = term.toLowerCase();
      const hits = glossary.filter(
        (entry) =>
          entry.sourceTerm.toLowerCase().includes(needle) ||
          entry.targetTerm.toLowerCase().includes(needle) ||
          entry.aliases.some((alias) => alias.toLowerCase().includes(needle)),
      );
      if (hits.length === 0) {
        const occurrences = doc.events.filter((event) =>
          event.rawText.toLowerCase().includes(needle),
        ).length;
        lines.push(`${term}: no glossary entry; ${occurrences} occurrence(s) in the script.`);
      } else {
        for (const entry of hits) {
          lines.push(
            `${term}: ${entry.sourceTerm} → ${entry.targetTerm} (${entry.category}${entry.lockedByUser ? ', locked' : ''})${entry.aliases.length ? ` aliases: ${entry.aliases.join(', ')}` : ''}${entry.notes ? ` — ${entry.notes}` : ''}`,
          );
        }
      }
    }
    return { content: lines.join('\n') };
  },
};

const glossaryUpsertSchema = z.object({
  entries: z
    .array(
      z.object({
        source_term: z.string().min(1).max(120),
        target_term: z.string().min(1).max(200),
        category: z
          .enum(['character', 'location', 'honorific', 'term', 'sign_convention'])
          .optional(),
        aliases: z.array(z.string().max(120)).max(12).optional(),
        notes: z.string().max(500).optional(),
        preferred_style: z.string().max(80).optional(),
      }),
    )
    .min(1)
    .max(25),
});

const glossaryUpsertTool: AgentToolDefinition<z.infer<typeof glossaryUpsertSchema>> = {
  name: 'glossary_upsert',
  description:
    'Add or update glossary terms. User-locked entries cannot be overwritten; the existing locked value is returned.',
  mode: 'all',
  schema: glossaryUpsertSchema,
  async execute(input, ctx) {
    const result = await ctx.upsertGlossary(
      input.entries.map((entry) => ({
        sourceTerm: entry.source_term,
        targetTerm: entry.target_term,
        aliases: entry.aliases,
        category: entry.category,
        notes: entry.notes,
        preferredStyle: entry.preferred_style,
      })),
    );
    const conflicts = result.conflicts
      .map((conflict) => `${conflict.key}: ${conflict.resolution}`)
      .join('\n');
    return {
      content: `${result.entries.length} glossary terms stored.${result.rejected ? ` ${result.rejected} rejected.` : ''}${conflicts ? `\n${conflicts}` : ''}`,
      meta: { total: result.entries.length, rejected: result.rejected },
    };
  },
};

const inspectVideoRangeSchema = z.object({
  start_ms: ms,
  end_ms: ms,
  max_frames: z.union([z.literal(4), z.literal(6), z.literal(9), z.literal(12)]).default(9),
  strategy: z.enum(['uniform', 'scene_changes']).default('scene_changes'),
  render_subtitles: z.boolean().default(false),
});

const inspectVideoRangeTool: AgentToolDefinition<z.infer<typeof inspectVideoRangeSchema>> = {
  name: 'inspect_video_range',
  description:
    'Return one timestamped contact-sheet image for a time range. Use this to scan signs, speaker changes, and scene context cheaply. Tiles are labeled with timestamps.',
  mode: 'all',
  schema: inspectVideoRangeSchema,
  async execute(input, ctx) {
    const { engine, file } = requireMedia(ctx);
    if (input.end_ms <= input.start_ms) throw new Error('end_ms must be greater than start_ms.');
    const doc = ctx.getDocument();
    const sheet: ContactSheetResult = await engine.createContactSheet({
      file,
      startMs: input.start_ms,
      endMs: input.end_ms,
      maxFrames: input.max_frames,
      strategy: input.strategy,
      sceneBoundariesMs: ctx.getMedia()?.sceneBoundariesMs ?? [],
      columns: input.max_frames === 12 ? 4 : 3,
      renderSubtitles: input.render_subtitles && ctx.mode === 'ass',
      assText: ctx.mode === 'ass' ? serializeAss(doc) : undefined,
    });
    const frameTable = sheet.frames
      .map((frame, index) => `#${index + 1} ${formatClock(frame.timestampMs)}`)
      .join(' · ');
    const image: ImageContent = {
      type: 'image',
      dataUrl: sheet.dataUrl,
      mimeType: 'image/jpeg',
      alt: `Contact sheet ${formatClock(input.start_ms)}–${formatClock(input.end_ms)}`,
    };
    return {
      content: `Contact sheet ${formatClock(input.start_ms)}–${formatClock(input.end_ms)} (${sheet.width}×${sheet.height}). Tiles: ${frameTable}`,
      images: [image],
      meta: { frameTimestamps: sheet.frames.map((frame) => frame.timestampMs) },
    };
  },
};

const inspectFrameSchema = z.object({
  timestamp_ms: ms,
  render_subtitles: z.boolean().default(false),
  show_coord_grid: z.boolean().default(false),
  crop_norm: z
    .tuple([
      z.number().min(0).max(1),
      z.number().min(0).max(1),
      z.number().gt(0).max(1),
      z.number().gt(0).max(1),
    ])
    .refine(([x, , width]) => x + width <= 1.000_001, {
      message: 'crop_norm x + width must be <= 1.',
    })
    .refine(([, y, , height]) => y + height <= 1.000_001, {
      message: 'crop_norm y + height must be <= 1.',
    })
    .optional(),
  sample_color_at: z.tuple([z.number().min(0), z.number().min(0)]).optional(),
  max_edge_px: z
    .number()
    .int()
    .min(256)
    .max(8_192)
    .optional()
    .describe(
      'Longest-edge cap in pixels. Defaults to 1280 to save tokens; request a larger value (up to the source resolution, max 8192) only when small text or fine detail needs it. Never upscales.',
    ),
});

const inspectFrameTool: AgentToolDefinition<z.infer<typeof inspectFrameSchema>> = {
  name: 'inspect_frame',
  description:
    'Return one JPEG frame at an exact timestamp. The longest edge is capped at 1280 px by default to save vision tokens; pass max_edge_px (up to 8192, never above source resolution) when small text genuinely needs more detail. Optional crop_norm is [x, y, width, height] in 0–1 source coordinates for partial-frame inspection and preserves native detail inside small regions (for example [0.5, 0, 0.5, 0.5] is the top-right quadrant). Enable show_coord_grid to overlay a 10% grid in source/PlayRes coordinates. sample_color_at samples the color of one source pixel [x, y] in the full frame.',
  mode: 'all',
  schema: inspectFrameSchema,
  async execute(input, ctx) {
    const { engine, file } = requireMedia(ctx);
    const doc = ctx.getDocument();
    const cropNorm = input.crop_norm as [number, number, number, number] | undefined;
    const maxEdgePx = input.max_edge_px ?? 1280;
    const media = ctx.getMedia();
    const cropWidth = media ? media.width * (cropNorm?.[2] ?? 1) : 0;
    const cropHeight = media ? media.height * (cropNorm?.[3] ?? 1) : 0;
    let width: number | undefined;
    let height: number | undefined;
    if (cropWidth > 0 && cropHeight > 0) {
      const scale = Math.min(1, maxEdgePx / Math.max(cropWidth, cropHeight));
      width = Math.max(1, Math.round(cropWidth * scale));
      height = Math.max(1, Math.round(cropHeight * scale));
    }
    const frames: FrameImage[] = await engine.extractFrames({
      file,
      timestampsMs: [input.timestamp_ms],
      cropNorm,
      width,
      height,
      showCoordinateGrid: input.show_coord_grid,
      playResX: doc.scriptInfo.playResX,
      playResY: doc.scriptInfo.playResY,
      renderSubtitles: input.render_subtitles && ctx.mode === 'ass',
      assText: ctx.mode === 'ass' ? serializeAss(doc) : undefined,
    });
    const frame = frames[0];
    if (!frame) return { content: 'No frame could be extracted at that timestamp.', isError: true };
    let colorText = '';
    let sampledColor: string | undefined;
    if (input.sample_color_at) {
      const sample = await engine.sampleColor(
        file,
        input.timestamp_ms,
        Math.round(input.sample_color_at[0]),
        Math.round(input.sample_color_at[1]),
      );
      sampledColor = sample.colorHex;
      colorText = `\nSampled color at source pixel (${input.sample_color_at.join(', ')}): ${sample.colorHex}`;
    }
    const cropText = cropNorm
      ? ` Partial crop [x, y, width, height] = [${cropNorm.join(', ')}] of the source frame; only this region is shown.`
      : '';
    return {
      content: `Frame at ${formatClock(frame.timestampMs)} (${frame.width}×${frame.height})${cropText}${input.show_coord_grid ? ' with a 10% source coordinate grid' : ''}.${colorText}`,
      images: [
        {
          type: 'image',
          dataUrl: frame.dataUrl,
          mimeType: 'image/jpeg',
          alt: `Frame at ${formatClock(frame.timestampMs)}`,
        },
      ],
      meta: {
        timestampMs: frame.timestampMs,
        width: frame.width,
        height: frame.height,
        cropNorm: cropNorm ?? null,
        maxEdgePx,
        requestedWidth: width ?? null,
        requestedHeight: height ?? null,
        ...(sampledColor ? { sampledColor } : {}),
      },
    };
  },
};

const searchSourceSchema = z.object({
  query: z.string().min(2).max(500),
  top_k: z.number().int().min(1).max(8).default(5),
  chapter_hint: z.string().max(200).optional(),
});

const searchSourceTool: AgentToolDefinition<z.infer<typeof searchSourceSchema>> = {
  name: 'search_source_material',
  description:
    'Hybrid keyword/semantic search over the user-provided novel or reference text. Use it for lore, spellings, relationships, and exact proper nouns.',
  mode: 'all',
  schema: searchSourceSchema,
  async execute(input, ctx) {
    if (!ctx.rag || ctx.sourceCount === 0) {
      return { content: 'No source material is attached to this project.', isError: true };
    }
    const hits = await ctx.rag.search(input.query, null, {
      topK: input.top_k,
      chapterHint: input.chapter_hint,
    });
    if (hits.length === 0) return { content: `No source chunks matched "${input.query}".` };
    const content = hits
      .map(
        (hit, index) =>
          `[${index + 1}] ${hit.chunk.sourceName} · ${hit.chunk.chapterTitle} (score ${hit.score.toFixed(3)})\n${hit.chunk.text.slice(0, 1_200)}`,
      )
      .join('\n\n');
    return { content, meta: { topScore: hits[0]?.score ?? 0, returned: hits.length } };
  },
};

const assStyleInputSchema = z
  .object({
    name: z.string().min(1).max(80),
    fontName: z.string().max(200).optional(),
    fontSize: z.number().min(1).max(400).optional(),
    primaryColor: z.string().max(30).optional(),
    secondaryColor: z.string().max(30).optional(),
    outlineColor: z.string().max(30).optional(),
    backColor: z.string().max(30).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strikeOut: z.boolean().optional(),
    scaleX: z.number().min(1).max(1000).optional(),
    scaleY: z.number().min(1).max(1000).optional(),
    spacing: z.number().min(-100).max(300).optional(),
    angle: z.number().min(-360).max(360).optional(),
    borderStyle: z.union([z.literal(1), z.literal(3)]).optional(),
    outline: z.number().min(0).max(50).optional(),
    shadow: z.number().min(0).max(50).optional(),
    alignment: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7), z.literal(8), z.literal(9)]).optional(),
    marginL: z.number().min(0).max(2000).optional(),
    marginR: z.number().min(0).max(2000).optional(),
    marginV: z.number().min(0).max(2000).optional(),
    encoding: z.number().min(0).max(255).optional(),
  })
  .strict();

const manageStylesSchema = z.object({
  action: z.enum(['list', 'upsert', 'delete']),
  style: assStyleInputSchema.optional(),
  name: z.string().min(1).max(80).optional(),
});

const manageAssStylesTool: AgentToolDefinition<z.infer<typeof manageStylesSchema>> = {
  name: 'manage_ass_styles',
  description:
    'List, create/update, or delete ASS styles. Use styles to keep sign and dialogue typography consistent. ASS mode only.',
  mode: 'ass',
  schema: manageStylesSchema,
  async execute(input, ctx) {
    const doc = ctx.getDocument();
    if (input.action === 'list') {
      const lines = Object.values(doc.styles).map(
        (style) =>
          `${style.name}: font="${style.fontName}" size=${style.fontSize} primary=${style.primaryColor} secondary=${style.secondaryColor} outlineColor=${style.outlineColor} back=${style.backColor} bold=${style.bold} italic=${style.italic} underline=${style.underline} strikeOut=${style.strikeOut} scale=${style.scaleX}/${style.scaleY} spacing=${style.spacing} angle=${style.angle} borderStyle=${style.borderStyle} outlineWidth=${style.outline} shadow=${style.shadow} alignment=${style.alignment} margins=${style.marginL}/${style.marginR}/${style.marginV} encoding=${style.encoding}`,
      );
      return { content: lines.join('\n') };
    }
    if (input.action === 'delete') {
      const name = input.name ?? input.style?.name;
      if (!name) throw new Error('Specify name for delete.');
      if (Object.keys(doc.styles).length <= 1) throw new Error('The document needs at least one style.');
      if (doc.events.some((event) => event.style === name)) {
        throw new Error(`Style "${name}" is still used by subtitle lines. Reassign them first.`);
      }
      const result = await ctx.applyEdits([{ type: 'deleteStyle', name }], `Delete ASS style ${name}`);
      return { content: result.applied ? `Deleted style ${name}.` : result.message, isError: !result.applied };
    }
    if (!input.style) throw new Error('Provide style for upsert.');
    const existing = doc.styles[input.style.name];
    const merged: AssStyle = {
      ...createDefaultStyle(input.style.name),
      ...(existing ?? {}),
      ...Object.fromEntries(
        Object.entries(input.style).filter(([, value]) => value !== undefined),
      ),
      name: input.style.name,
    };
    // Models (and users) may pass CSS hex colors. ASS stores AABBGGRR, so normalize
    // every color field before it reaches the serializer.
    merged.primaryColor = normalizeColor(merged.primaryColor);
    merged.secondaryColor = normalizeColor(merged.secondaryColor);
    merged.outlineColor = normalizeColor(merged.outlineColor);
    merged.backColor = normalizeColor(merged.backColor);
    const result = await ctx.applyEdits(
      [{ type: 'upsertStyle', style: merged }],
      `Upsert ASS style ${input.style.name}`,
    );
    return {
      content: result.applied
        ? `${existing ? 'Updated' : 'Created'} style ${input.style.name}.`
        : result.message,
      isError: !result.applied,
    };
  },
};

const listFontsSchema = z.object({
  query: z.string().trim().min(1).max(80).optional(),
  source: z.enum(['all', 'system', 'catalog']).default('all'),
  limit: z.number().int().min(1).max(80).default(40),
});

const listFontsTool: AgentToolDefinition<z.infer<typeof listFontsSchema>> = {
  name: 'list_fonts',
  description:
    'Find font families for ASS styles. Returns matching installed OS fonts and downloadable Google Fonts catalog families. Pass a short query such as "serif", "Kai", "Noto", or "handwriting"; use a returned family name as fontName in manage_ass_styles. ASS mode only.',
  mode: 'ass',
  schema: listFontsSchema,
  async execute(input, ctx) {
    if (!ctx.searchFonts) {
      return {
        content: 'Font discovery is unavailable in this host. Use a known family name in manage_ass_styles.',
        isError: true,
      };
    }
    const result = await ctx.searchFonts({
      query: input.query,
      source: input.source,
      limit: input.limit,
    });
    const sections: string[] = [];
    const queryLabel = input.query ? ` matching "${input.query}"` : '';
    if (input.source !== 'catalog') {
      const families = result.installed.map((font) => font.family);
      sections.push(
        families.length > 0
          ? `Installed system fonts${queryLabel} (showing ${families.length} of ${result.installedTotal}): ${families.join('; ')}`
          : `No installed system fonts${queryLabel} were found.`,
      );
    }
    if (input.source !== 'system') {
      const families = result.catalog.map((font) => `${font.family} [${font.category}]`);
      sections.push(
        families.length > 0
          ? `Google Fonts catalog${queryLabel} (showing ${families.length} of ${result.catalogTotal}): ${families.join('; ')}`
          : `No Google Fonts catalog families${queryLabel} were found.`,
      );
    }
    sections.push(
      'Use a family name exactly as shown as fontName in manage_ass_styles. Catalog families download on first render; installed families are available immediately. Inspect a rendered frame after changing a font.',
    );
    return {
      content: sections.join('\n'),
      meta: {
        installed: result.installed.length,
        installedTotal: result.installedTotal,
        catalog: result.catalog.length,
        catalogTotal: result.catalogTotal,
      },
    };
  },
};

const applyTypesettingSchema = z.object({
  line_id: id,
  style: z.string().optional(),
  pos: z.tuple([z.number(), z.number()]).optional(),
  move: z
    .tuple([z.number(), z.number(), z.number(), z.number(), z.number().optional(), z.number().optional()])
    .optional(),
  rotation_z: z.number().min(-360).max(360).optional(),
  colors: z
    .object({
      primary: z.string().optional(),
      outline: z.string().optional(),
      back: z.string().optional(),
    })
    .optional(),
  fade: z.tuple([z.number().min(0).max(10_000), z.number().min(0).max(10_000)]).optional(),
  blur: z.number().min(0).max(100).optional(),
  border: z.number().min(0).max(50).optional(),
  shadow: z.number().min(0).max(50).optional(),
  scale: z.tuple([z.number().min(1).max(1000), z.number().min(1).max(1000)]).optional(),
  opacity: z.number().min(0).max(100).optional(),
  layer: z.number().int().min(0).max(100).optional(),
  alignment: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7), z.literal(8), z.literal(9)]).optional(),
  font_name: z.string().min(1).max(200).optional(),
  font_size: z.number().min(1).max(400).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike_out: z.boolean().optional(),
  spacing: z.number().min(-100).max(300).optional(),
  raw_override_tags: z.string().max(2_000).optional(),
});

function normalizeColor(value: string): string {
  if (/^&H/i.test(value)) return value.toUpperCase();
  return cssColorToAssColor(value, 0);
}

const applyTypesettingTool: AgentToolDefinition<z.infer<typeof applyTypesettingSchema>> = {
  name: 'apply_ass_typesetting',
  description:
    'Apply structured ASS typesetting to one line: position, move, rotation, alignment, colors, fades, blur, border, shadow, scale, opacity, layer, style, inline font family/size, bold, italic, underline, strikeout, and spacing. Builds valid override tags without string concatenation; repeated calls replace conflicting tags in the single leading override block, so the newest values stay active. ASS mode only.',
  mode: 'ass',
  schema: applyTypesettingSchema,
  async execute(input, ctx) {
    const doc = ctx.getDocument();
    const event = doc.events.find((candidate) => candidate.id === input.line_id);
    if (!event) throw new Error(`Line id "${input.line_id}" was not found.`);
    const tags: string[] = [];
    if (input.pos) tags.push(`\\pos(${Math.round(input.pos[0])},${Math.round(input.pos[1])})`);
    if (input.move) {
      const [x1, y1, x2, y2, t1, t2] = input.move;
      const timing = t1 !== undefined ? `${Math.round(t1)},${Math.round(t2 ?? t1)}` : '';
      tags.push(`\\move(${Math.round(x1)},${Math.round(y1)},${Math.round(x2)},${Math.round(y2)}${timing ? `,${timing}` : ''})`);
    }
    if (input.rotation_z !== undefined) tags.push(`\\frz${input.rotation_z}`);
    if (input.fade) tags.push(`\\fad(${Math.round(input.fade[0])},${Math.round(input.fade[1])})`);
    if (input.colors?.primary) tags.push(`\\c${normalizeColor(input.colors.primary)}`);
    if (input.colors?.outline) tags.push(`\\3c${normalizeColor(input.colors.outline)}`);
    if (input.colors?.back) tags.push(`\\4c${normalizeColor(input.colors.back)}`);
    if (input.blur !== undefined) tags.push(`\\blur${input.blur}`);
    if (input.border !== undefined) tags.push(`\\bord${input.border}`);
    if (input.shadow !== undefined) tags.push(`\\shad${input.shadow}`);
    if (input.scale) tags.push(`\\fscx${input.scale[0]}\\fscy${input.scale[1]}`);
    if (input.opacity !== undefined) {
      const alpha = Math.round(((100 - input.opacity) / 100) * 255)
        .toString(16)
        .padStart(2, '0')
        .toUpperCase();
      tags.push(`\\alpha&H${alpha}&`);
    }
    if (input.alignment !== undefined) tags.push(`\\an${input.alignment}`);
    if (input.font_name) {
      const family = input.font_name.replace(/[{}\r\n]/g, '').trim();
      if (family) tags.push(`\\fn${family}`);
    }
    if (input.font_size !== undefined) tags.push(`\\fs${Math.round(input.font_size)}`);
    if (input.bold !== undefined) tags.push(`\\b${input.bold ? 1 : 0}`);
    if (input.italic !== undefined) tags.push(`\\i${input.italic ? 1 : 0}`);
    if (input.underline !== undefined) tags.push(`\\u${input.underline ? 1 : 0}`);
    if (input.strike_out !== undefined) tags.push(`\\s${input.strike_out ? 1 : 0}`);
    if (input.spacing !== undefined) tags.push(`\\fsp${input.spacing}`);
    if (input.raw_override_tags) {
      const raw = input.raw_override_tags.replace(/^\{+|\}+$/g, '').trim();
      if (raw) tags.push(raw.startsWith('\\') ? raw : `\\${raw}`);
    }
    if (tags.length === 0 && !input.style && input.layer === undefined) {
      throw new Error('Provide at least one typesetting field.');
    }
    // libass honors the FIRST \pos/\move/\fad in a line, so appending another
    // override block would silently keep the old value. Merge conflicting tags
    // into the leading block instead, replacing the older spellings.
    const nextText = tags.length > 0 ? mergeAssOverrideTags(event.rawText, tags.join('')) : event.rawText;
    const patch: Partial<typeof event> = {
      rawText: nextText,
      lastModifiedBy: 'agent',
      category: event.category === 'dialogue' ? 'sign' : event.category,
      ...(input.style ? { style: input.style } : {}),
      ...(input.layer !== undefined ? { layer: input.layer } : {}),
    };
    const result = await ctx.applyEdits(
      [{ type: 'update', id: event.id, patch }],
      `Typeset line ${event.index + 1}`,
    );
    if (!result.applied) return { content: result.message, isError: true };
    return {
      content: `Typeset line #${event.index + 1}. New text: ${patch.rawText?.slice(0, 400)}. Inspect the composited frame to verify placement.`,
      meta: { tags, lineId: event.id },
    };
  },
};

const shapeSchema = z
  .object({
    shape: z.enum(['rectangle', 'ellipse', 'line', 'polygon', 'arrow']),
    bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    points: z.array(z.tuple([z.number(), z.number()])).min(2).max(200).optional(),
    start_ms: z.number().min(0).max(86_400_000),
    end_ms: z.number().min(0).max(86_400_000),
    style: z.string().max(80).optional(),
    layer: z.number().int().min(0).max(100).optional(),
    position: z.tuple([z.number(), z.number()]).optional(),
    fill: z.string().max(30).optional(),
    outline_color: z.string().max(30).optional(),
    outline: z.number().min(0).max(50).optional(),
    shadow: z.number().min(0).max(50).optional(),
    blur: z.number().min(0).max(100).optional(),
    opacity: z.number().min(0).max(100).optional(),
    fade: z.tuple([z.number().min(0).max(10_000), z.number().min(0).max(10_000)]).optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.end_ms <= input.start_ms) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'end_ms must be greater than start_ms.' });
    }
    if (['rectangle', 'ellipse', 'arrow'].includes(input.shape) && !input.bounds) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${input.shape} requires bounds.` });
    }
    if (['line', 'polygon'].includes(input.shape) && (!input.points || input.points.length < 2)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${input.shape} requires points.` });
    }
  });

const drawShapeTool: AgentToolDefinition<z.infer<typeof shapeSchema>> = {
  name: 'draw_ass_shape',
  description:
    'Draw a positioned ASS vector shape (rectangle, ellipse, line, polygon, arrow) as a new sign event. Set fill/outline colors, border, shadow, blur, opacity, fade, layer, and timing. ASS mode only.',
  mode: 'ass',
  schema: shapeSchema,
  async execute(input, ctx) {
    const doc = ctx.getDocument();
    const drawing = shapeToDrawing({
      kind: input.shape,
      bounds: input.bounds,
      points: input.points,
    });
    const style =
      input.style && doc.styles[input.style]
        ? input.style
        : doc.styles.Sign
          ? 'Sign'
          : DEFAULT_STYLE_NAME;
    const tags = ['\\an7', input.position ? `\\pos(${Math.round(input.position[0])},${Math.round(input.position[1])})` : '\\pos(0,0)', '\\p1'];
    tags.push(`\\c${normalizeColor(input.fill ?? '#FFFFFF')}`);
    tags.push(`\\3c${normalizeColor(input.outline_color ?? '#000000')}`);
    if (input.outline !== undefined) tags.push(`\\bord${input.outline}`);
    if (input.shadow !== undefined) tags.push(`\\shad${input.shadow}`);
    if (input.blur !== undefined) tags.push(`\\blur${input.blur}`);
    if (input.opacity !== undefined && input.opacity < 100) {
      const alpha = Math.round(((100 - input.opacity) / 100) * 255)
        .toString(16)
        .padStart(2, '0')
        .toUpperCase();
      tags.push(`\\alpha&H${alpha}&`);
    }
    if (input.fade) tags.push(`\\fad(${Math.round(input.fade[0])},${Math.round(input.fade[1])})`);
    const event = createEvent({
      startMs: Math.round(input.start_ms),
      endMs: Math.round(input.end_ms),
      style,
      layer: input.layer ?? 0,
      category: 'sign',
      rawText: `{${tags.join('')}}${drawing}{\\p0}`,
      lastModifiedBy: 'agent',
    });
    const result = await ctx.applyEdits(
      [{ type: 'insert', event }],
      `Draw ${input.shape} sign`,
    );
    if (!result.applied) return { content: result.message, isError: true };
    return {
      content: `Added ${input.shape} sign at ${event.startMs}–${event.endMs} ms (line id ${event.id}). Inspect a frame to verify placement and contrast.`,
      meta: { lineId: event.id, drawing },
    };
  },
};

const inspectMediaStreamsTool: AgentToolDefinition<Record<string, never>> = {
  name: 'inspect_media_streams',
  description:
    'List embedded video, audio, subtitle, and attachment streams in the loaded file. Use before replacing a subtitle track or deciding which fonts are already attached. Read-only.',
  mode: 'all',
  schema: z.object({}),
  async execute(_input, ctx) {
    const { engine, file } = requireMedia(ctx);
    if (!engine.inspectStreams) {
      throw new Error('This host cannot inspect embedded streams. Use the desktop app.');
    }
    const streams = await engine.inspectStreams(file);
    const lines = streams.streams.map((stream) => {
      const bits = [`#${stream.index}`, stream.kind.toUpperCase(), stream.codec || 'unknown'];
      if (stream.language) bits.push(stream.language);
      if (stream.title) bits.push(stream.title);
      if (stream.fileName) bits.push(stream.fileName);
      if (stream.default) bits.push('default');
      if (stream.forced) bits.push('forced');
      return bits.join(' · ');
    });
    return {
      content: [
        `Container: ${streams.container || 'unknown'} · ${formatClock(streams.durationMs)}`,
        ...(lines.length > 0 ? lines : ['No streams reported.']),
      ].join('\n'),
      meta: {
        subtitles: streams.streams.filter((stream) => stream.kind === 'subtitle').length,
        attachments: streams.streams.filter((stream) => stream.kind === 'attachment').length,
      },
    };
  },
};

const loadEmbeddedSubtitleSchema = z.object({
  stream_index: z.number().int().min(0).describe('Absolute ffprobe stream index from inspect_media_streams.'),
});

const loadEmbeddedSubtitleTool: AgentToolDefinition<
  z.infer<typeof loadEmbeddedSubtitleSchema>
> = {
  name: 'load_embedded_subtitle',
  description:
    'Replace the current document with a text subtitle track embedded in the video. Creates a checkpoint first. Image-based PGS/DVD tracks are rejected. Use inspect_media_streams to find the index.',
  mode: 'all',
  schema: loadEmbeddedSubtitleSchema,
  async execute(input, ctx) {
    if (!ctx.loadEmbeddedSubtitle) {
      throw new Error('Embedded subtitle loading is unavailable in this host.');
    }
    const result = await ctx.loadEmbeddedSubtitle(input.stream_index);
    return {
      content: `Loaded embedded stream #${input.stream_index}: ${result.lineCount} lines (${result.format.toUpperCase()}). The previous document is checkpointed and can be restored from History.`,
      meta: result,
    };
  },
};

const openVideoExportSchema = z.object({
  replace_subtitle_index: z.number().int().min(0).nullable().optional(),
  font_families: z.array(z.string().min(1).max(120)).max(20).optional(),
});

const openVideoExportTool: AgentToolDefinition<z.infer<typeof openVideoExportSchema>> = {
  name: 'open_video_export',
  description:
    'Open the video export dialog with the current document, optional replacement track, and font families to attach. The user reviews the plan and chooses the output path; this never writes a file on its own.',
  mode: 'all',
  schema: openVideoExportSchema,
  async execute(input, ctx) {
    requireMedia(ctx);
    if (!ctx.openVideoExport) {
      throw new Error('Video export is unavailable in this host.');
    }
    await ctx.openVideoExport({
      replaceSubtitleIndex: input.replace_subtitle_index,
      fontFamilies: input.font_families,
    });
    return {
      content:
        'Opened the MKV softsub export plan for review. The output path is chosen by the user.',
    };
  },
};

const checkpointSchema = z.object({ label: z.string().min(1).max(120) });
const createCheckpointTool: AgentToolDefinition<z.infer<typeof checkpointSchema>> = {
  name: 'create_checkpoint',
  description:
    'Snapshot the document and glossary before a risky refactor. A checkpoint is also created automatically before every run.',
  mode: 'all',
  schema: checkpointSchema,
  async execute(input, ctx) {
    const checkpoint = await ctx.createCheckpoint(input.label);
    return { content: `Checkpoint "${checkpoint.label}" created (${checkpoint.id}).` };
  },
};

export const AGENT_TOOLS: AgentToolDefinition<any>[] = [
  getProjectOverviewTool,
  inspectVideoRangeTool,
  inspectFrameTool,
  querySubtitlesTool,
  batchEditTool,
  shiftTimingTool,
  getAudioActivityTool,
  snapTimingToSpeechTool,
  fixOverlapsTool,
  glossaryLookupTool,
  glossaryUpsertTool,
  searchSourceTool,
  manageAssStylesTool,
  listFontsTool,
  applyTypesettingTool,
  drawShapeTool,
  inspectMediaStreamsTool,
  loadEmbeddedSubtitleTool,
  openVideoExportTool,
  createCheckpointTool,
  cleanUnusedStylesTool,
  convertToAssTool,
];

export function getToolsForMode(mode: SubtitleMode, hasSources: boolean): AgentToolDefinition<any>[] {
  return AGENT_TOOLS.filter((tool) => {
    if (tool.mode === 'ass' && mode !== 'ass') return false;
    if (tool.mode === 'srt' && mode !== 'srt') return false;
    if (tool.name === 'search_source_material' && !hasSources) return false;
    return true;
  });
}

export function toToolSchema(tool: AgentToolDefinition<any>): ToolSchema {
  const jsonSchema = z.toJSONSchema(tool.schema, {
    target: 'draft-2020-12',
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  delete jsonSchema.$schema;
  return {
    name: tool.name,
    description: tool.description,
    parameters: jsonSchema,
  };
}

export function getToolSchemas(mode: SubtitleMode, hasSources: boolean): ToolSchema[] {
  return getToolsForMode(mode, hasSources).map(toToolSchema);
}

export function findTool(name: string, mode: SubtitleMode, hasSources: boolean): AgentToolDefinition<any> | null {
  return getToolsForMode(mode, hasSources).find((tool) => tool.name === name) ?? null;
}

export function formatToolPreview(name: string, args: unknown): string {
  const text = JSON.stringify(args ?? {});
  const clipped = text.length > 180 ? `${text.slice(0, 180)}…` : text;
  return `${name} ${clipped}${estimateTokens(text) > 200 ? ' (large payload)' : ''}`;
}

export { diffText };
export { createCheckpoint };
