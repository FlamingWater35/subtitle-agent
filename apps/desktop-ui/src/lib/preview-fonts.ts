import type { SubtitleDocument } from '@subtitle-agent/core-domain';

/**
 * libass-in-WASM only has the fonts we hand it. Latin display fonts such as Arial
 * have no CJK glyphs, so a CJK document needs one real CJK font available as the
 * renderer default. The static subset OTFs live in public/fonts; system families
 * here are a secondary path when a bundled file cannot be read.
 */
export const CJK_FALLBACK_FAMILIES = [
  'Microsoft YaHei',
  'PingFang SC',
  'Noto Sans CJK SC',
  'SimHei',
  'Yu Gothic',
  'Malgun Gothic',
] as const;

const CJK_GLYPH = /[\u2e80-\u2fdf\u3000-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
const HANGUL_GLYPH = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;

export type CjkFallbackKind = 'cjk' | 'korean';

/** Which bundled default font a document needs, or null for Latin-only text. */
export function cjkFallbackKind(document: SubtitleDocument): CjkFallbackKind | null {
  let needsCjk = false;
  for (const event of document.events) {
    if (event.isComment) continue;
    const text = event.rawText.replace(/\{[^{}]*\}/g, '');
    if (HANGUL_GLYPH.test(text)) return 'korean';
    if (CJK_GLYPH.test(text)) needsCjk = true;
  }
  return needsCjk ? 'cjk' : null;
}

/** True when any visible subtitle text needs a CJK-capable fallback font. */
export function needsCjkFallback(document: SubtitleDocument): boolean {
  return cjkFallbackKind(document) !== null;
}
