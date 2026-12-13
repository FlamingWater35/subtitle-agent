import { invoke } from '@tauri-apps/api/core';
import type {
  FileRef,
  FileSystemPort,
  ReadTextResult,
  RecentProject,
  SaveResult,
  SaveTextOptions,
} from '@subtitle-agent/platform-ports';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

interface TauriFileRef {
  ref: string;
  name: string;
  path: string | null;
  size: number;
  mimeType: string;
  lastModified: number;
}

function toFileRef(dto: TauriFileRef | null): FileRef | null {
  if (!dto) return null;
  return {
    ref: dto.ref,
    name: dto.name,
    path: dto.path,
    size: dto.size,
    mimeType: dto.mimeType,
    lastModified: dto.lastModified,
  };
}

export class TauriFileSystem implements FileSystemPort {
  async pickVideo(): Promise<FileRef | null> {
    return toFileRef(await invoke<TauriFileRef | null>('pick_file', { kind: 'video' }));
  }

  async pickSubtitles(): Promise<FileRef | null> {
    return toFileRef(await invoke<TauriFileRef | null>('pick_file', { kind: 'subtitle' }));
  }

  async pickFonts(): Promise<FileRef[]> {
    const result = await invoke<TauriFileRef[]>('pick_files', { kind: 'font' });
    return result.map((dto) => toFileRef(dto)!).filter(Boolean);
  }

  async pickSourceDocuments(): Promise<FileRef[]> {
    const result = await invoke<TauriFileRef[]>('pick_files', { kind: 'source' });
    return result.map((dto) => toFileRef(dto)!).filter(Boolean);
  }

  async openRecent(project: RecentProject): Promise<FileRef | null> {
    if (!project.path) return null;
    return this.fromPath(project.path);
  }

  async fromPath(path: string): Promise<FileRef | null> {
    return toFileRef(await invoke<TauriFileRef | null>('file_from_path', { path }));
  }

  async readText(file: FileRef): Promise<ReadTextResult> {
    return invoke<ReadTextResult>('read_text', { ref: file.ref });
  }

  async readBytes(file: FileRef): Promise<Uint8Array> {
    const data = await invoke<number[]>('read_bytes', { ref: file.ref });
    return new Uint8Array(data);
  }

  async saveText(options: SaveTextOptions): Promise<SaveResult> {
    return invoke<SaveResult>('save_text', {
      suggestedName: options.suggestedName,
      extensions: options.extensions,
      text: options.text,
    });
  }

  async saveProject(name: string, json: string): Promise<SaveResult> {
    return invoke<SaveResult>('save_project', { name, json });
  }

  async loadProject(): Promise<{ file: FileRef; json: string } | null> {
    const result = await invoke<{ file: TauriFileRef; json: string } | null>('load_project');
    if (!result) return null;
    return { file: toFileRef(result.file)!, json: result.json };
  }

  async findSiblingSubtitle(video: FileRef): Promise<FileRef | null> {
    return toFileRef(await invoke<TauriFileRef | null>('find_sibling_subtitle', { ref: video.ref }));
  }

  async listRecentProjects(): Promise<RecentProject[]> {
    return invoke<RecentProject[]>('recent_projects_list');
  }

  async rememberProject(project: RecentProject): Promise<void> {
    await invoke('recent_projects_remember', { project });
  }

  async forgetProject(id: string): Promise<void> {
    await invoke('recent_projects_forget', { id });
  }

  pathOf(file: FileRef): string | null {
    return file.path;
  }
}
