import type { FileRef, ReadTextResult, SaveResult, RecentProject } from '@subtitle-agent/platform-ports';
import { newId } from '@subtitle-agent/core-domain';
import type { FileSystemPort, SaveTextOptions } from '@subtitle-agent/platform-ports';

export class WebFileRegistry {
  private readonly files = new Map<string, File>();

  add(file: File): FileRef {
    const ref = newId();
    this.files.set(ref, file);
    return {
      ref,
      name: file.name,
      path: null,
      size: file.size,
      mimeType: file.type || guessMime(file.name),
      lastModified: file.lastModified,
    };
  }

  get(ref: string): File {
    const file = this.files.get(ref);
    if (!file) throw new Error('The selected file is no longer available. Choose it again.');
    return file;
  }

  remove(ref: string): void {
    this.files.delete(ref);
  }
}

export function guessMime(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    mkv: 'video/x-matroska',
    mp4: 'video/mp4',
    webm: 'video/webm',
    avi: 'video/x-msvideo',
    mov: 'video/quicktime',
    ass: 'text/x-ssa',
    ssa: 'text/x-ssa',
    srt: 'application/x-subrip',
    txt: 'text/plain',
    md: 'text/markdown',
    epub: 'application/epub+zip',
    pdf: 'application/pdf',
    json: 'application/json',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    ttf: 'font/ttf',
    otf: 'font/otf',
    woff2: 'font/woff2',
  };
  return map[ext] ?? 'application/octet-stream';
}

function pickViaInput(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve([]);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    window.addEventListener(
      'focus',
      () => {
        setTimeout(() => {
          if (!input.files || input.files.length === 0) finish([]);
        }, 350);
      },
      { once: true },
    );
    input.click();
  });
}

const RECENT_KEY = 'subtitle-agent:recent-projects';

function readRecent(): RecentProject[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentProject[];
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

function writeRecent(projects: RecentProject[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(projects.slice(0, 8)));
  } catch {
    // storage may be full or blocked; non-fatal
  }
}

const UTF8 = new TextDecoder('utf-8', { fatal: false });

function decodeBest(bytes: Uint8Array): { text: string; encoding: string; hadBom: boolean } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.slice(3)), encoding: 'UTF-8 (BOM)', hadBom: true };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.slice(2)), encoding: 'UTF-16LE', hadBom: true };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.slice(2)), encoding: 'UTF-16BE', hadBom: true };
  }
  const utf8 = UTF8.decode(bytes);
  const replacement = (utf8.match(/\uFFFD/g) ?? []).length;
  if (replacement === 0) return { text: utf8, encoding: 'UTF-8', hadBom: false };
  for (const encoding of ['shift_jis', 'gbk', 'windows-1252']) {
    try {
      const decoded = new TextDecoder(encoding).decode(bytes);
      const bad = (decoded.match(/\uFFFD/g) ?? []).length;
      if (bad < replacement) return { text: decoded, encoding: encoding.toUpperCase(), hadBom: false };
    } catch {
      // unsupported decoder
    }
  }
  return { text: utf8, encoding: 'UTF-8 (lossy)', hadBom: false };
}

async function saveWithPicker(
  suggestedName: string,
  extensions: string[],
  write: (handle: FileSystemFileHandle) => Promise<void>,
): Promise<SaveResult> {
  const picker = (
    window as unknown as {
      showSaveFilePicker?: (options: {
        suggestedName: string;
        types: Array<{ description: string; accept: Record<string, string[]> }>;
      }) => Promise<FileSystemFileHandle>;
    }
  ).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName,
        types: [
          {
            description: 'Subtitle Agent files',
            accept: { 'application/octet-stream': extensions.map((ext) => `.${ext}`) },
          },
        ],
      });
      await write(handle);
      return { saved: true, path: null, name: handle.name };
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') {
        return { saved: false, path: null, name: suggestedName };
      }
      throw error;
    }
  }
  const handle = {
    name: suggestedName,
    createWritable: async () => ({
      write: async (data: BlobPart) => {
        const blob = new Blob([data]);
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = suggestedName;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 2_000);
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  await write(handle);
  return { saved: true, path: null, name: suggestedName };
}

export class WebFileSystem implements FileSystemPort {
  constructor(private readonly registry: WebFileRegistry) {}

  async pickVideo(): Promise<FileRef | null> {
    const [file] = await pickViaInput('video/*,.mkv,.mp4,.webm,.mov,.avi', false);
    return file ? this.registry.add(file) : null;
  }

  async pickSubtitles(): Promise<FileRef | null> {
    const [file] = await pickViaInput('.srt,.ass,.ssa,text/plain', false);
    return file ? this.registry.add(file) : null;
  }

  async pickFonts(): Promise<FileRef[]> {
    const files = await pickViaInput('.ttf,.otf,.ttc,.woff,.woff2,font/*', true);
    return files.map((file) => this.registry.add(file));
  }

  async pickSourceDocuments(): Promise<FileRef[]> {
    const files = await pickViaInput('.txt,.md,.markdown,.epub,.pdf,text/plain', true);
    return files.map((file) => this.registry.add(file));
  }

  async openRecent(_project: RecentProject): Promise<FileRef | null> {
    return this.pickVideo();
  }

  async fromPath(_path: string): Promise<FileRef | null> {
    return null;
  }

  async readText(file: FileRef): Promise<ReadTextResult> {
    const bytes = new Uint8Array(await this.registry.get(file.ref).arrayBuffer());
    const decoded = decodeBest(bytes);
    const warnings: string[] = [];
    if (decoded.encoding.includes('lossy')) {
      warnings.push('Some characters could not be decoded cleanly; review the import report.');
    }
    if (bytes.length > 8_000_000) warnings.push('Large text file; editing may be slower.');
    return { text: decoded.text, encoding: decoded.encoding, hadBom: decoded.hadBom, warnings };
  }

  async readBytes(file: FileRef): Promise<Uint8Array> {
    return new Uint8Array(await this.registry.get(file.ref).arrayBuffer());
  }

  async saveText(options: SaveTextOptions): Promise<SaveResult> {
    return saveWithPicker(options.suggestedName, options.extensions, async (handle) => {
      const writable = await handle.createWritable();
      await writable.write(options.text);
      await writable.close();
    });
  }

  async saveProject(name: string, json: string): Promise<SaveResult> {
    return this.saveText({
      suggestedName: name.endsWith('.subagent.json') ? name : `${name}.subagent.json`,
      extensions: ['subagent.json', 'json'],
      text: json,
    });
  }

  async loadProject(): Promise<{ file: FileRef; json: string } | null> {
    const [file] = await pickViaInput('.json,.subagent.json,application/json', false);
    if (!file) return null;
    const ref = this.registry.add(file);
    const text = await file.text();
    return { file: ref, json: text };
  }

  async findSiblingSubtitle(_video: FileRef): Promise<FileRef | null> {
    return null;
  }

  async listRecentProjects(): Promise<RecentProject[]> {
    return readRecent();
  }

  async rememberProject(project: RecentProject): Promise<void> {
    const projects = readRecent().filter((candidate) => candidate.id !== project.id);
    projects.unshift(project);
    writeRecent(projects);
  }

  async forgetProject(id: string): Promise<void> {
    writeRecent(readRecent().filter((project) => project.id !== id));
  }

  pathOf(_file: FileRef): string | null {
    return null;
  }

  async acceptDroppedFile(input: unknown): Promise<FileRef | null> {
    if (typeof File === 'undefined' || !(input instanceof File)) return null;
    return this.registry.add(input);
  }
}

export function decodeTextBytes(bytes: Uint8Array): {
  text: string;
  encoding: string;
  hadBom: boolean;
} {
  return decodeBest(bytes);
}

export function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}
