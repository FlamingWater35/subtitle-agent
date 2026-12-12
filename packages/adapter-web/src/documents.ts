import type {
  DocumentReaderPort,
  ExtractedDocument,
  ExtractedSection,
  FileRef,
} from '@subtitle-agent/platform-ports';
import JSZip from 'jszip';
import { decodeTextBytes, type WebFileRegistry } from './filesystem.js';

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function markdownSections(text: string): ExtractedSection[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const sections: ExtractedSection[] = [];
  let title = 'Front matter';
  let buffer: string[] = [];
  let index = 0;
  const flush = () => {
    const body = buffer.join('\n').trim();
    if (body) {
      sections.push({ title: title || `Section ${sections.length + 1}`, text: body, index: index++ });
    }
    buffer = [];
  };
  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      title = heading[2]!.trim();
    } else {
      buffer.push(line);
    }
  }
  flush();
  if (sections.length === 0) sections.push({ title: 'Document', text, index: 0 });
  return sections;
}

function plainTextSections(text: string): ExtractedSection[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  const headingPattern = /^(?:(chapter|prologue|epilogue|part)\b[^\n]{0,80}|第[一二三四五六七八九十百千0-9]+[章节回幕][^\n]{0,40})$/gim;
  const matches = [...normalized.matchAll(headingPattern)];
  if (matches.length === 0) {
    return [{ title: 'Document', text: normalized.trim(), index: 0 }];
  }
  const sections: ExtractedSection[] = [];
  const firstStart = matches[0]?.index ?? 0;
  if (firstStart > 0) {
    const preface = normalized.slice(0, firstStart).trim();
    if (preface) sections.push({ title: 'Front matter', text: preface, index: 0 });
  }
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index]!;
    const start = match.index ?? 0;
    const end = matches[index + 1]?.index ?? normalized.length;
    const body = normalized.slice(start, end).trim();
    if (body) {
      sections.push({
        title: match[1] ? match[0].trim() : match[0].trim(),
        text: body,
        index: sections.length,
      });
    }
  }
  return sections.length > 0 ? sections : [{ title: 'Document', text: normalized, index: 0 }];
}

function resolveZipPath(base: string, href: string): string {
  const stack = base.split('/').filter(Boolean);
  for (const part of href.split('/')) {
    if (part === '..') stack.pop();
    else if (part !== '.' && part !== '') stack.push(part);
  }
  return stack.join('/');
}

async function readEpub(
  file: FileRef,
  bytes: Uint8Array,
): Promise<{ title: string; sections: ExtractedSection[]; warnings: string[] }> {
  const warnings: string[] = [];
  const zip = await JSZip.loadAsync(bytes);
  const container = await zip.file('META-INF/container.xml')?.async('string');
  let opfPath = '';
  if (container) {
    const match = /full-path="([^"]+)"/i.exec(container);
    opfPath = match?.[1] ?? '';
  }
  if (!opfPath) {
    const candidate = Object.keys(zip.files).find((name) => name.endsWith('.opf'));
    if (candidate) opfPath = candidate;
  }
  if (!opfPath) throw new Error('This EPUB has no package document (OPF).');
  const opfText = await zip.file(opfPath)?.async('string');
  if (!opfText) throw new Error('Could not read the EPUB package document.');
  const parser = new DOMParser();
  const opf = parser.parseFromString(opfText, 'application/xml');
  const title = opf.querySelector('metadata title')?.textContent?.trim() || file.name;
  const manifest = new Map<string, { href: string; type: string }>();
  for (const item of Array.from(opf.querySelectorAll('manifest item'))) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      manifest.set(id, { href, type: item.getAttribute('media-type') ?? '' });
    }
  }
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const sections: ExtractedSection[] = [];
  const spine = Array.from(opf.querySelectorAll('spine itemref'));
  for (const itemref of spine) {
    const idref = itemref.getAttribute('idref');
    const item = idref ? manifest.get(idref) : undefined;
    if (!item) continue;
    if (!/xhtml|html|xml/i.test(item.type) && !/\.x?html?$/i.test(item.href)) continue;
    const path = resolveZipPath(base, item.href);
    const content = await zip.file(path)?.async('string');
    if (!content) {
      warnings.push(`Missing EPUB spine item ${path}.`);
      continue;
    }
    const html = parser.parseFromString(content, 'text/html');
    const heading =
      html.querySelector('h1, h2, h3, title')?.textContent?.trim() || `Section ${sections.length + 1}`;
    const body = stripHtml(html.body?.innerHTML ?? content);
    if (body) sections.push({ title: heading, text: body, index: sections.length });
  }
  if (sections.length === 0) {
    warnings.push('No readable XHTML sections were found in the EPUB.');
  }
  return { title, sections, warnings };
}

async function readPdf(
  bytes: Uint8Array,
): Promise<{ title: string; sections: ExtractedSection[]; warnings: string[] }> {
  const pdfjs = await import('pdfjs-dist');
  try {
    const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  } catch {
    // Worker URL is Vite-specific; pdfjs can still fall back in some hosts.
  }
  const document = await pdfjs.getDocument({
    data: bytes,
    useSystemFonts: true,
  }).promise;
  const sections: ExtractedSection[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (text) sections.push({ title: `Page ${pageNumber}`, text, index: sections.length });
  }
  const info = await document.getMetadata().catch(() => null);
  const title =
    info && 'info' in info && info.info && typeof info.info === 'object' && 'Title' in info.info
      ? String((info.info as { Title?: unknown }).Title ?? '')
      : 'PDF document';
  return { title: title || 'PDF document', sections, warnings: [] };
}

export class WebDocumentReader implements DocumentReaderPort {
  constructor(private readonly registry: WebFileRegistry) {}

  async extract(file: FileRef): Promise<ExtractedDocument> {
    const name = file.name.toLowerCase();
    const nativeFile = this.registry.get(file.ref);
    if (name.endsWith('.epub')) {
      const bytes = new Uint8Array(await nativeFile.arrayBuffer());
      const result = await readEpub(file, bytes);
      return {
        file,
        format: 'epub',
        text: result.sections.map((section) => section.text).join('\n\n'),
        sections: result.sections,
        warnings: result.warnings,
      };
    }
    if (name.endsWith('.pdf')) {
      const bytes = new Uint8Array(await nativeFile.arrayBuffer());
      const result = await readPdf(bytes);
      return {
        file,
        format: 'pdf',
        text: result.sections.map((section) => section.text).join('\n\n'),
        sections: result.sections,
        warnings: result.warnings,
      };
    }
    const bytes = new Uint8Array(await nativeFile.arrayBuffer());
    const decoded = decodeTextBytes(bytes);
    const warnings: string[] = [];
    if (decoded.hadBom) warnings.push(`Detected ${decoded.encoding}.`);
    if (/\.(md|markdown)$/.test(name)) {
      return {
        file,
        format: 'md',
        text: decoded.text,
        sections: markdownSections(decoded.text),
        warnings,
      };
    }
    const sections = plainTextSections(decoded.text);
    return { file, format: 'txt', text: decoded.text, sections, warnings };
  }
}

export { markdownSections, plainTextSections, stripHtml };