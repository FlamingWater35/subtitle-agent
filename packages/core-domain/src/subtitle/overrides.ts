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
    const hadNul = rawContent.includes('\u0000');
    const content = rawContent.replace(/\u0000/g, '\\').trim();
    if (hadNul) repaired += 1;
    if (!content || content.startsWith('\\')) {
      return hadNul ? `{${content}}` : block;
    }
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

export interface AssOverrideTag {
  /** The tag including its leading backslash, e.g. `\pos(10,20)`. */
  raw: string;
  /** Canonical key used to decide whether a newer tag replaces this one. */
  key: string;
}

/**
 * libass honors only the first `\pos`, `\move`, `\fad`, and `\fade` it sees.
 * Tags that alias or modify the same property share a canonical key so a
 * structured edit can remove every conflicting older spelling.
 */
const OVERRIDE_COMMANDS = [
  'alpha',
  'iclip',
  'fade',
  'fscx',
  'fscy',
  'xbord',
  'ybord',
  'xshad',
  'yshad',
  'clip',
  'blur',
  'bord',
  'shad',
  'move',
  'fsp',
  'pos',
  'fad',
  'frz',
  'frx',
  'fry',
  'fax',
  'fay',
  'fs',
  'fn',
  'fr',
  'be',
  'fe',
  'an',
  'org',
  'kf',
  'ko',
  '1c',
  '2c',
  '3c',
  '4c',
  '1a',
  '2a',
  '3a',
  '4a',
  'p',
  'b',
  'i',
  'u',
  's',
  'a',
  't',
  'c',
  'k',
  'K',
  'q',
].sort((left, right) => right.length - left.length);

function canonicalOverrideKey(raw: string): string {
  const word = /^\\([A-Za-z0-9]+)/.exec(raw)?.[1];
  if (!word) return '';
  const command =
    OVERRIDE_COMMANDS.find((candidate) => word.startsWith(candidate)) ??
    word.replace(/\d+$/, '');
  const key = command.toLowerCase();
  if (key === 'move') return 'pos';
  if (key === 'fade') return 'fad';
  if (key === '1c') return 'c';
  if (key === 'alpha' || /^[1-4]a$/.test(key)) return 'alpha';
  if (key === 'fr') return 'frz';
  if (key === 'xbord' || key === 'ybord') return 'bord';
  if (key === 'xshad' || key === 'yshad') return 'shad';
  if (key === 'a') return 'an';
  return key;
}

/**
 * Splits an override block payload into top-level tags. Backslashes inside
 * parentheses (for example inside `\t(...)`) belong to the enclosing tag.
 */
export function parseAssOverrideTags(content: string): AssOverrideTag[] {
  const trimmed = content.trim();
  if (!trimmed.startsWith('\\')) return [];
  const tags: AssOverrideTag[] = [];
  let current = '';
  let depth = 0;
  const push = () => {
    const raw = current.trim();
    if (raw.startsWith('\\')) tags.push({ raw, key: canonicalOverrideKey(raw) });
    current = '';
  };
  for (const character of trimmed) {
    if (character === '\\' && depth === 0) {
      push();
      current = '\\';
      continue;
    }
    if (character === '(') depth += 1;
    else if (character === ')') depth = Math.max(0, depth - 1);
    current += character;
  }
  push();
  return tags;
}

/**
 * Merges structured override tags into the line's leading override block.
 * Conflicting older tags are removed and all leading override blocks are
 * consolidated into one, so the newest structured edit is the value libass
 * actually uses. Visible text and non-override leading comments are unchanged.
 */
export function mergeAssOverrideTags(rawText: string, overrideTags: string): string {
  const content = overrideTags.trim();
  // If a caller supplies the same property twice (for example structured pos
  // plus raw_override_tags pos), keep the last value, which is the newest.
  const newTags: AssOverrideTag[] = [];
  for (const tag of parseAssOverrideTags(content)) {
    const duplicate = tag.key ? newTags.findIndex((candidate) => candidate.key === tag.key) : -1;
    if (duplicate >= 0) newTags.splice(duplicate, 1);
    newTags.push(tag);
  }
  const newKeys = new Set(newTags.map((tag) => tag.key).filter(Boolean));
  const leading = /^(?:\{[^{}]*\})+/.exec(rawText)?.[0];
  if (!leading) {
    return content ? `{${content}}${rawText}` : rawText;
  }
  const preserved: string[] = [];
  const kept: AssOverrideTag[] = [];
  for (const match of leading.matchAll(/\{([^{}]*)\}/g)) {
    const block = match[1] ?? '';
    if (!block.trimStart().startsWith('\\')) {
      preserved.push(`{${block}}`);
      continue;
    }
    for (const tag of parseAssOverrideTags(block)) {
      if (tag.key && newKeys.has(tag.key)) continue;
      const duplicate = tag.key ? kept.findIndex((candidate) => candidate.key === tag.key) : -1;
      if (duplicate >= 0) {
        // libass uses the first \pos/\fad, but applies other tags in order.
        if (tag.key === 'pos' || tag.key === 'fad') continue;
        kept.splice(duplicate, 1);
      }
      kept.push(tag);
    }
  }
  const merged = [...kept, ...newTags];
  const overrideBlock = merged.length > 0 ? `{${merged.map((tag) => tag.raw).join('')}}` : '';
  return `${preserved.join('')}${overrideBlock}${rawText.slice(leading.length)}`;
}
