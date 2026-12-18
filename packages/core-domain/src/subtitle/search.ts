const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#39|apos|amp|lt|gt|quot|nbsp);/gi, (match, name: string) => {
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

function normalizeText(value: string): string {
  return value
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Display text for a subtitle line: strips ASS override blocks, converts line-break
 * escapes and SRT HTML tags to spaces, decodes basic entities, and normalizes width.
 * Used by search and compact previews so tagged lines behave like normal subtitles.
 */
export function subtitlePlainText(rawText: string): string {
  const withoutMarkup = rawText
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\[Nnh]/g, ' ')
    .replace(/<[^>]*>/g, ' ');
  return normalizeText(decodeEntities(withoutMarkup));
}

function searchTerms(query: string): string[] {
  return normalizeText(query)
    .toLowerCase()
    .split(/[\s\p{P}\p{S}]+/u)
    .map((term) => term.replace(/\s+/g, ''))
    .filter(Boolean);
}

/**
 * Matches a query against both the raw line and its displayed text. Override tags,
 * hard line breaks, inline HTML, entities, full-width characters, punctuation and
 * word order do not hide otherwise normal subtitle text.
 */
export function subtitleMatchesSearch(rawText: string, query: string): boolean {
  const needle = normalizeText(query).toLowerCase();
  if (!needle) return true;
  if (normalizeText(rawText).toLowerCase().includes(needle)) return true;
  const plain = subtitlePlainText(rawText).toLowerCase();
  if (!plain) return false;
  const compactPlain = plain.replace(/\s+/g, '');
  const compactNeedle = needle.replace(/\s+/g, '');
  if (compactPlain.includes(compactNeedle)) return true;
  const terms = searchTerms(query);
  return terms.length > 0 && terms.every((term) => compactPlain.includes(term));
}
