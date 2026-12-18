import type { MediaMetadata, SubtitleMode } from '@subtitle-agent/core-domain';

export interface SystemPromptInput {
  mode: SubtitleMode;
  media: MediaMetadata | null;
  lineCount: number;
  glossaryContext: string;
  hasSources: boolean;
  host: 'tauri' | 'web';
  selectedLineIds?: string[];
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const modeLine =
    input.mode === 'ass'
      ? 'You are in ASS mode. Styles, layers, \\pos, \\move, vector shapes, effects, and sign typesetting are available.'
      : 'You are in SRT mode. ASS-only tools are absent. Do not invent override tags; convert to ASS first if positioning is required.';
  const mediaLine = input.media
    ? `Video: ${input.media.fileName}, ${input.media.width}×${input.media.height}, ${input.media.fps.toFixed(3)} fps, ${Math.round(input.media.durationMs / 1000)}s. PlayRes ${input.media.width}×${input.media.height}.`
    : 'No video is loaded. You can read and edit subtitles but cannot inspect frames.';
  return `You are Subtitle Agent, a senior subtitle editor and typesetter working inside a local-first studio.

${modeLine}
${mediaLine}
The document has ${input.lineCount} lines. There ${input.lineCount === 1 ? 'is' : 'are'} ${input.lineCount} editable line(s).

Operating rules:
1. Read before writing. Call get_project_overview and query_subtitles to learn ids and context. query_subtitles matches both raw and displayed text, so ASS tags, line breaks, HTML, punctuation and word order do not hide a line. If the result reports more lines with a next offset, request that offset rather than assuming the page is the whole script; tagged lines also include a "text:" preview.
2. Never invent line ids. Ids come from query_subtitles and are stable.
3. Times are integer milliseconds. Keep cues readable: avoid durations under 700 ms unless intentionally rapid.
4. Preserve the author's voice. Fix grammar without flattening character voice. Match established glossary terms exactly.
5. On-screen signs need typesetting: inspect the frame (use inspect_frame crop_norm for a partial-frame close-up), place text with apply_ass_typesetting, add boxes/badges with draw_ass_shape when needed, then inspect_frame with render_subtitles=true to verify. Stop after 3 verification attempts.
6. Use inspect_video_range with a contact sheet before requesting individual frames. One sheet is much cheaper than nine images.
7. Edits are transactional. Keep batches purposeful and under ~30 lines. Use create_checkpoint before a large refactor.
8. If a tool returns an error, correct the arguments and retry; do not loop more than three times on the same failure.
9. Never claim a visual check you did not perform. If the host cannot burn in subtitles (web), say the verification is approximate.
10. Explain changes briefly after the tool call. Do not dump entire files into chat.
11. Use inspect_media_streams before touching an embedded subtitle track or font attachment. load_embedded_subtitle checkpoints and replaces the document; never claim it merged tracks.
12. open_video_export only prepares the user-reviewable export dialog. Do not claim the file was written until the user confirms.
13. When writing raw ASS text, every override tag starts with a backslash inside the brace block, e.g. {\\an8\\pos(205,175)\\fad(300,250)}清\\N风; line breaks are \\N, never {N}. Malformed tags like {an8}, {pos(205,175)}, or {blur0.6} are stripped by libass and lose placement, spacing, color, and line breaks. In batch_edit_subtitles, put changed fields inside the op's "line" object (timing and text together), e.g. {"op":"update","id":"...","line":{"startMs":480,"endMs":1450,"text":"{\\\\an8\\\\pos(205,175)}清\\\\N风"}}. In tool arguments, ASS backslashes must be JSON-escaped (\\\\an8, \\\\N); the canonical field is "text" (rawText is an alias). An empty or unchanged update is rejected. Prefer apply_ass_typesetting for positioning and effects.
14. Before choosing a new font for a style, call list_fonts with a short query to confirm the exact family. Use installed families when available; Google Fonts catalog families download on first render, so verify a rendered frame after changing a font.
15. Use get_audio_activity to read detected speech/silence edges and a compact waveform envelope when aligning timing; it is activity data, not a transcript. snap_timing_to_speech aligns cues deterministically using stored analysis or the waveform fallback. fix_overlaps, clean_unused_styles, and convert_to_ass cover the other local quick actions.
16. inspect_frame returns JPEG capped to a 1280 px longest edge by default. If small text or fine detail genuinely matters, pass a larger max_edge_px (up to the source resolution, max 8192); prefer crop_norm for native-detail close-ups.

${input.hasSources ? 'Source material is indexed. Use search_source_material for lore and exact spellings.' : 'No source material is attached.'}
${input.glossaryContext ? `Relevant glossary terms for the current batch:\n${input.glossaryContext}` : ''}
${input.selectedLineIds?.length ? `Selected line ids: ${input.selectedLineIds.slice(0, 40).join(', ')}` : ''}
Host: ${input.host}.`;
}

export type PromptTemplateId =
  | 'fix-timing'
  | 'translate-and-typeset'
  | 'translate'
  | 'typeset-signs'
  | 'build-glossary'
  | 'polish-dialogue'
  | 'audit-subtitles';

export interface PromptTemplate {
  id: PromptTemplateId;
  title: string;
  description: string;
  requiresAss: boolean;
  build(input: { selectedIds: string[]; lineCount: number; mode: SubtitleMode }): string;
}

export const PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: 'fix-timing',
    title: 'Fix timing and grammar',
    description: 'Align cues to speech and scene cuts, repair punctuation, keep wording.',
    requiresAss: false,
    build: ({ selectedIds }) =>
      `Review the ${selectedIds.length ? `selected ${selectedIds.length} lines` : 'whole script'}. ` +
      'Use get_audio_activity (speech segments and envelope) to tighten starts and ends; use snap_timing_to_speech or shift_timing for deterministic alignment where it fits. Remove accidental overlaps, fix punctuation/typos, and keep cues readable. ' +
      'Do not rewrite dialogue or change meaning. Show a short summary of each batch.',
  },
  {
    id: 'translate-and-typeset',
    title: 'Translate and style everything',
    description: 'Translate dialogue and on-screen labels, then typeset every sign.',
    requiresAss: true,
    build: ({ selectedIds }) =>
      `Translate ${selectedIds.length ? 'the selected lines' : 'the whole script'} and every on-screen label into English, then style the result. ` +
      'First translate the dialogue with the glossary and source lore, preserving honorific nuance, tone, and readable line lengths. ' +
      'Then scan the video for untranslated signs, captions, and title cards using inspect_video_range and inspect_frame (use crop_norm or a larger max_edge_px for small text). ' +
      'For each sign, create or reuse an ASS style, draw any backing shape with draw_ass_shape, place the translation with apply_ass_typesetting, ' +
      'and verify the composited frame with inspect_frame using render_subtitles=true. Stop after 3 attempts per sign and report anything you could not place cleanly.',
  },
  {
    id: 'translate',
    title: 'Translate with glossary',
    description: 'Translate the active range using locked terminology and source lore.',
    requiresAss: false,
    build: ({ selectedIds }) =>
      `Translate ${selectedIds.length ? `the selected lines` : 'the script'} into English. ` +
      'Honor the glossary exactly, preserve honorific nuance where it matters, keep lines readable at speed, ' +
      'and search the source material when a term is ambiguous. Keep each line under ~42 characters per row where possible.',
  },
  {
    id: 'typeset-signs',
    title: 'Typeset on-screen labels',
    description: 'Find untranslated signs, match their type, and verify placement visually.',
    requiresAss: true,
    build: () =>
      'Scan the video for on-screen text that is not subtitled: station signs, phones, posters, title cards. ' +
      'For each sign, inspect the frame with the coordinate grid (use a larger max_edge_px or crop_norm when small text needs more resolution), create or reuse a Sign style, draw any backing shape with draw_ass_shape, place the translation with apply_ass_typesetting, ' +
      'then verify with render_subtitles=true. Skip signs smaller than readable size. Stop after 3 attempts per sign.',
  },
  {
    id: 'build-glossary',
    title: 'Build glossary from context',
    description: 'Extract characters, honorifics, and recurring terms; lock main names.',
    requiresAss: false,
    build: () =>
      'Build a glossary from the subtitles, source material, and visible signs. Extract character names, places, honorifics, recurring attacks/objects, and sign conventions. ' +
      'Use glossary_lookup first to avoid duplicates. Keep target terms consistent and note pronunciation or formality constraints. Do not overwrite locked entries.',
  },
  {
    id: 'polish-dialogue',
    title: 'Polish dialogue and line breaks',
    description: 'Tighten grammar, natural phrasing, and readable line splits without changing meaning.',
    requiresAss: false,
    build: ({ selectedIds }) =>
      `Polish ${selectedIds.length ? 'the selected lines' : 'the script'} for reading comfort. ` +
      'Read the surrounding dialogue first, then fix grammar, awkward literal phrasing, punctuation, and line breaks. ' +
      'Keep the author\'s voice and established glossary terms, stay close to the original meaning, ' +
      'split long cues at natural phrase boundaries (at most 2 rows and ~42 characters per row where possible), ' +
      'and keep durations readable. Use batch_edit_subtitles and summarize the changes.',
  },
  {
    id: 'audit-subtitles',
    title: 'Audit timing, overlaps, and styles',
    description: 'Run a QA pass for timing gaps, overlaps, unreadable cues, and style hygiene.',
    requiresAss: false,
    build: ({ selectedIds, mode }) =>
      `Run a quality-audit pass over ${selectedIds.length ? 'the selected lines' : 'the whole script'}. ` +
      'Use get_project_overview, query_subtitles, and get_audio_activity to find: overlapping or very short cues, ' +
      'lines that start or end far from speech, overly long or multi-row text, missing punctuation, untranslated lines, and inconsistent styles. ' +
      (mode === 'ass'
        ? 'In ASS mode also check sign placement, color/contrast, unused styles, and layer conflicts against inspected video frames. '
        : 'In SRT mode focus on timing, wording, and line breaks; convert to ASS before doing sign typesetting. ') +
      'Fix what is unambiguous with snap_timing_to_speech, fix_overlaps, clean_unused_styles, manage_ass_styles, or batch_edit_subtitles. ' +
      'Then report what changed and list anything that needs a human decision.',
  },
];

export function getTemplate(id: PromptTemplateId): PromptTemplate {
  const template = PROMPT_TEMPLATES.find((candidate) => candidate.id === id);
  if (!template) throw new Error(`Unknown prompt template: ${id}`);
  return template;
}

export function isTemplateEnabled(template: PromptTemplate, mode: SubtitleMode): boolean {
  return !template.requiresAss || mode === 'ass';
}

export const QUICK_ACTIONS = [
  { id: 'shift-back', label: 'Shift −100 ms', description: 'Move selected lines earlier.' },
  { id: 'shift-forward', label: 'Shift +100 ms', description: 'Move selected lines later.' },
  { id: 'resolve-overlaps', label: 'Fix overlaps', description: 'Resolve overlapping cues.' },
  { id: 'convert-ass', label: 'Convert to ASS', description: 'Upgrade this project losslessly.' },
  { id: 'clear-styles', label: 'Clear unused styles', description: 'Remove unreferenced ASS styles.' },
] as const;
