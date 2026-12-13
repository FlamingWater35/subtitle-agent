import type { MediaStreamInfo } from '@subtitle-agent/platform-ports';
import type { SubtitleDocument } from '@subtitle-agent/core-domain';

const FONT_EXTENSIONS = /\.(ttf|otf|ttc|woff2?)$/i;

/** Fonts that are actually referenced by the current document, in stable order. */
export function usedFontFamilies(document: SubtitleDocument): string[] {
  const styles = new Set(document.events.map((event) => event.style));
  const families: string[] = [];
  const seen = new Set<string>();
  const push = (family: string | undefined) => {
    const value = family?.trim();
    if (!value || seen.has(value.toLowerCase())) return;
    seen.add(value.toLowerCase());
    families.push(value);
  };
  for (const style of styles) push(document.styles[style]?.fontName);
  const inline = /\\fn([^\\}]+)/gi;
  for (const event of document.events) {
    for (const match of event.rawText.matchAll(inline)) {
      push(match[1]?.trim().replace(/^[+(]|[)]$/g, ''));
    }
  }
  return families;
}

export function isFontAttachment(stream: MediaStreamInfo): boolean {
  return stream.kind === 'attachment' && FONT_EXTENSIONS.test(stream.fileName ?? '');
}

export function attachmentLabel(stream: MediaStreamInfo): string {
  return stream.fileName ?? stream.title ?? `Attachment ${stream.index}`;
}

export function subtitleLabel(stream: MediaStreamInfo): string {
  const bits = [stream.codec.toUpperCase() || 'Subtitle'];
  if (stream.language) bits.push(stream.language);
  if (stream.title) bits.push(stream.title);
  if (stream.default) bits.push('default');
  if (stream.forced) bits.push('forced');
  return bits.join(' · ');
}

export function audioLabel(stream: MediaStreamInfo): string {
  const bits = [stream.codec.toUpperCase() || 'Audio'];
  if (stream.channels) bits.push(`${stream.channels} ch`);
  if (stream.language) bits.push(stream.language);
  if (stream.title) bits.push(stream.title);
  if (stream.default) bits.push('default');
  return bits.join(' · ');
}

export function fontFileExtension(bytes?: Uint8Array): 'ttf' | 'otf' | 'woff2' {
  if (bytes && bytes.length >= 4) {
    const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    if (magic === 'OTTO') return 'otf';
    if (magic === 'wOF2') return 'woff2';
  }
  return 'ttf';
}

export function fontAttachmentName(family: string, bytes?: Uint8Array): string {
  const safe = family.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim() || 'font';
  return `${safe}.${fontFileExtension(bytes)}`;
}
