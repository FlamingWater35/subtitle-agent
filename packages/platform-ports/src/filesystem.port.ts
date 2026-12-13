/** Opaque reference to a file selected by the user. The adapter owns the native handle. */
export interface FileRef {
  /** Opaque token/ID. Must never be a raw API key or secret. */
  ref: string;
  name: string;
  /** Native path when available; never assumed on web. */
  path: string | null;
  size: number;
  mimeType: string;
  lastModified: number;
}

export interface RecentProject {
  id: string;
  name: string;
  path: string | null;
  lastOpenedAt: number;
  format: 'srt' | 'ass';
  durationMs: number;
  lineCount: number;
}

export interface ReadTextResult {
  text: string;
  encoding: string;
  hadBom: boolean;
  warnings: string[];
}

export interface SaveResult {
  saved: boolean;
  path: string | null;
  name: string;
}

export interface SaveTextOptions {
  suggestedName: string;
  extensions: string[];
  text: string;
}

export interface FileSystemPort {
  pickVideo(): Promise<FileRef | null>;
  pickSubtitles(): Promise<FileRef | null>;
  /** Font files that can be attached to an exported Matroska container. */
  pickFonts(): Promise<FileRef[]>;
  pickSourceDocuments(): Promise<FileRef[]>;
  openRecent(project: RecentProject): Promise<FileRef | null>;
  /** Creates a project file reference from an already-open native path (desktop only). */
  fromPath(path: string): Promise<FileRef | null>;
  readText(file: FileRef): Promise<ReadTextResult>;
  readBytes(file: FileRef): Promise<Uint8Array>;
  saveText(options: SaveTextOptions): Promise<SaveResult>;
  saveProject(name: string, json: string): Promise<SaveResult>;
  loadProject(): Promise<{ file: FileRef; json: string } | null>;
  findSiblingSubtitle(video: FileRef): Promise<FileRef | null>;
  listRecentProjects(): Promise<RecentProject[]>;
  rememberProject(project: RecentProject): Promise<void>;
  forgetProject(id: string): Promise<void>;
  /** Native path for a file ref, or null in the browser. */
  pathOf(file: FileRef): string | null;
  /**
   * Browser-only convenience for a dropped `File`. Desktop hosts use pickers or the
   * Tauri drag/drop event instead, so the method is optional at the boundary.
   */
  acceptDroppedFile?(file: unknown): Promise<FileRef | null>;
}
