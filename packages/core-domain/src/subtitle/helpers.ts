import type { SubtitleDocument } from './ast.js';

export function acceptDocument(doc: SubtitleDocument): SubtitleDocument {
  return structuredClone(doc);
}
