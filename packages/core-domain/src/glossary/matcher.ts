import type { GlossaryEntry } from '../subtitle/ast.js';

export interface GlossaryMatch {
  entry: GlossaryEntry;
  start: number;
  end: number;
  text: string;
}

interface TrieNode {
  children: Map<string, TrieNode>;
  terminals: { entry: GlossaryEntry; pattern: string }[];
}

function createNode(): TrieNode {
  return { children: new Map(), terminals: [] };
}

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US');
}

function isWordChar(char: string | undefined): boolean {
  return Boolean(char && /[\p{L}\p{N}_]/u.test(char));
}

function isLatinTerm(term: string): boolean {
  return /^[\p{Script=Latin}\p{N}\s'’\-_.]+$/u.test(term);
}

/**
 * Aho-Corasick-style trie for glossary terms. It is deliberately not regex-based:
 * user terms may contain dots, slashes, and CJK, and every line of a batch is scanned.
 * Longest match wins and matches never overlap, so "Kurosawa" does not double-count
 * "Kuro" when both are entries.
 */
export class GlossaryMatcher {
  private root: TrieNode = createNode();
  private entryCount = 0;

  constructor(entries: readonly GlossaryEntry[] = []) {
    this.rebuild(entries);
  }

  get size(): number {
    return this.entryCount;
  }

  rebuild(entries: readonly GlossaryEntry[]): void {
    this.root = createNode();
    this.entryCount = entries.length;
    for (const entry of entries) {
      const patterns = [entry.sourceTerm, ...entry.aliases]
        .map((term) => term.trim())
        .filter((term) => term.length > 0);
      for (const pattern of patterns) {
        const normalized = normalize(pattern);
        if (!normalized) continue;
        let node = this.root;
        for (const char of Array.from(normalized)) {
          let child = node.children.get(char);
          if (!child) {
            child = createNode();
            node.children.set(char, child);
          }
          node = child;
        }
        node.terminals.push({ entry, pattern: normalized });
      }
    }
  }

  find(text: string, options: { limit?: number } = {}): GlossaryMatch[] {
    const normalizedChars = Array.from(normalize(text));
    const originalChars = Array.from(text);
    const matches: GlossaryMatch[] = [];
    const limit = options.limit ?? 200;
    let i = 0;

    while (i < normalizedChars.length && matches.length < limit) {
      let node = this.root;
      let best: { end: number; entry: GlossaryEntry; pattern: string } | null = null;
      let j = i;
      while (j < normalizedChars.length) {
        const child = node.children.get(normalizedChars[j]!);
        if (!child) break;
        node = child;
        j += 1;
        if (node.terminals.length > 0) {
          for (const terminal of node.terminals) {
            if (!best || terminal.pattern.length > best.pattern.length) {
              best = { end: j, entry: terminal.entry, pattern: terminal.pattern };
            }
          }
        }
      }
      if (!best) {
        i += 1;
        continue;
      }

      const previous = originalChars[i - 1];
      const next = originalChars[best.end];
      const latin = isLatinTerm(best.pattern);
      const boundaryOk =
        !latin ||
        ((!isWordChar(previous) || !isWordChar(best.pattern[0])) &&
          (!isWordChar(next) || !isWordChar(best.pattern.at(-1))));
      if (!boundaryOk) {
        i += 1;
        continue;
      }

      const originalSlice = originalChars.slice(i, best.end).join('');
      matches.push({
        entry: best.entry,
        start: i,
        end: best.end,
        text: originalSlice,
      });
      i = best.end;
    }
    return matches;
  }

  hasMatch(text: string): boolean {
    return this.find(text, { limit: 1 }).length > 0;
  }
}

export interface RelevantGlossary {
  entry: GlossaryEntry;
  count: number;
  firstLineIndex: number;
}

/**
 * Injects only the glossary rows relevant to the current batch instead of dumping a
 * 500-term table into every turn. Ties break toward locked entries and longer terms.
 */
export function selectRelevantGlossary(
  lines: readonly string[],
  entries: readonly GlossaryEntry[],
  maxTerms = 40,
): RelevantGlossary[] {
  const matcher = new GlossaryMatcher(entries);
  const map = new Map<string, RelevantGlossary>();
  lines.forEach((line, lineIndex) => {
    for (const match of matcher.find(line)) {
      const current = map.get(match.entry.id);
      if (current) {
        current.count += 1;
      } else {
        map.set(match.entry.id, {
          entry: match.entry,
          count: 1,
          firstLineIndex: lineIndex,
        });
      }
    }
  });
  return [...map.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        Number(b.entry.lockedByUser) - Number(a.entry.lockedByUser) ||
        b.entry.sourceTerm.length - a.entry.sourceTerm.length,
    )
    .slice(0, Math.max(0, maxTerms));
}

export function renderGlossaryContext(relevant: readonly RelevantGlossary[]): string {
  if (relevant.length === 0) return '';
  return relevant
    .map(({ entry }) => {
      const aliases = entry.aliases.length > 0 ? ` [aliases: ${entry.aliases.join(', ')}]` : '';
      const notes = entry.notes ? ` — ${entry.notes}` : '';
      const lock = entry.lockedByUser ? ' (locked)' : '';
      return `${entry.sourceTerm} → ${entry.targetTerm}${aliases} (${entry.category})${lock}${notes}`;
    })
    .join('\n');
}