import type { SubtitleMode } from './subtitle/ast.js';

export interface ModeCapabilities {
  mode: SubtitleMode;
  label: string;
  canUseStyles: boolean;
  canUseLayers: boolean;
  canUsePosition: boolean;
  canUseEffects: boolean;
  canUseKaraoke: boolean;
  canTypesetSigns: boolean;
  canImportAssStyle: boolean;
  gridColumns: string[];
  availableTools: readonly string[];
  disabledTools: readonly string[];
  upgradeHint: string;
}

const ASS_ONLY_TOOLS = [
  'manage_ass_styles',
  'list_fonts',
  'apply_ass_typesetting',
  'draw_ass_shape',
  'clean_unused_styles',
] as const;
const SRT_ONLY_TOOLS = ['convert_to_ass'] as const;
const ALL_TOOLS = [
  'get_project_overview',
  'inspect_video_range',
  'inspect_frame',
  'query_subtitles',
  'batch_edit_subtitles',
  'shift_timing',
  'get_audio_activity',
  'snap_timing_to_speech',
  'fix_overlaps',
  'glossary_lookup',
  'glossary_upsert',
  'search_source_material',
  'inspect_media_streams',
  'load_embedded_subtitle',
  'open_video_export',
  'create_checkpoint',
] as const;

export function getModeCapabilities(mode: SubtitleMode): ModeCapabilities {
  if (mode === 'ass') {
    return {
      mode,
      label: 'ASS',
      canUseStyles: true,
      canUseLayers: true,
      canUsePosition: true,
      canUseEffects: true,
      canUseKaraoke: true,
      canTypesetSigns: true,
      canImportAssStyle: true,
      gridColumns: ['#', 'Layer', 'Start', 'End', 'Style', 'Actor', 'Text'],
      availableTools: [...ALL_TOOLS, ...ASS_ONLY_TOOLS],
      disabledTools: [...SRT_ONLY_TOOLS],
      upgradeHint: '',
    };
  }
  return {
    mode,
    label: 'SRT',
    canUseStyles: false,
    canUseLayers: false,
    canUsePosition: false,
    canUseEffects: false,
    canUseKaraoke: false,
    canTypesetSigns: false,
    canImportAssStyle: false,
    gridColumns: ['#', 'Start', 'End', 'Text'],
    availableTools: [...ALL_TOOLS, ...SRT_ONLY_TOOLS],
    disabledTools: [...ASS_ONLY_TOOLS],
    upgradeHint:
      'Convert to ASS to unlock styles, positioning, layers, sign typesetting, and animation.',
  };
}

export function isToolAvailable(mode: SubtitleMode, toolName: string): boolean {
  return getModeCapabilities(mode).availableTools.includes(toolName);
}

export function filterToolsForMode<T extends { name: string }>(
  mode: SubtitleMode,
  tools: readonly T[],
): T[] {
  const allowed = new Set(getModeCapabilities(mode).availableTools);
  return tools.filter((tool) => allowed.has(tool.name));
}

/** Columns that only make sense in an ASS workflow. */
export function hiddenColumnsForMode(mode: SubtitleMode): string[] {
  return mode === 'ass' ? [] : ['Layer', 'Style', 'Actor', 'MarginL', 'MarginR', 'MarginV', 'Effect'];
}
