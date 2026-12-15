/**
 * ASS override blocks are `{\tag...}`; the leading backslash is what tells
 * libass to parse an override instead of discarding the block. Language models
 * occasionally wrap each tag in its own brace pair without the backslash
 * (`{an8}{pos(10,20)}{fad(200,200)}清{N}风`). libass silently drops those
 * blocks and `{N}` is not a line break, so the text collapses into one
 * unpositioned line. These helpers repair that specific, common malformed
 * shape without rewriting valid ASS text.
 */

const NUMBER = '-?\\d+(?:\\.\\d+)?';
const COLOR = '&H[0-9a-fA-F]{1,8}&?';
const ALPHA = '&H[0-9a-fA-F]{1,2}&?';

const MALFORMED_TAG_START = new RegExp(
  '^(?:' +
    [
      'an[1-9]',
      'pos\\s*\\(',
      'move\\s*\\(',
      'fad\\s*\\(',
      'fade\\s*\\(',
      't\\s*\\(',
      'clip\\s*\\(',
      'iclip\\s*\\(',
      'org\\s*\\(',
      `fsp${NUMBER}`,
      `fs${NUMBER}`,
      `fscx${NUMBER}`,
      `fscy${NUMBER}`,
      `frz${NUMBER}`,
      `frx${NUMBER}`,
      `fry${NUMBER}`,
      `fax${NUMBER}`,
      `fay${NUMBER}`,
      `fr${NUMBER}`,
      `bord${NUMBER}`,
      `xbord${NUMBER}`,
      `ybord${NUMBER}`,
      `shad${NUMBER}`,
      `xshad${NUMBER}`,
      `yshad${NUMBER}`,
      `blur${NUMBER}`,
      `be${NUMBER}`,
      `fe${NUMBER}`,
      `[1-4]?c${COLOR}`,
      `[1-4]?a(?:lpha)?${ALPHA}`,
      'p[0-9]+',
      `k[fo]?${NUMBER}`,
      `K${NUMBER}`,
      'b[0-9]+',
      '[iu][01]',
      's[01]',
      'q[0-9]',
    ].join('|') +
    ')',
);

const OVERRIDE_BLOCK = /\{([^{}]*)\}/g;

export interface OverrideRepairResult {
  text: string;
  repaired: number;
}

/** Repairs backslash-less override blocks and brace-wrapped line breaks in ASS text. */
export function repairMalformedAssOverrides(input: string): OverrideRepairResult {
  let repaired = 0;
  const text = input.replace(OVERRIDE_BLOCK, (block, rawContent: string) => {
    const content = rawContent.trim();
    if (!content || content.startsWith('\\')) return block;
    if (content === 'N' || content === 'n' || content === 'h') {
      repaired += 1;
      return `\\${content}`;
    }
    if (MALFORMED_TAG_START.test(content)) {
      repaired += 1;
      return `{\\${content}}`;
    }
    return block;
  });
  return { text, repaired };
}
