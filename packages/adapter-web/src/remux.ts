/**
 * The single-thread ESM core works without COOP/COEP. ESM is required because
 * @ffmpeg/ffmpeg starts its own worker with `type: "module"`.
 */
export const DEFAULT_FFMPEG_CORE_BASE_URL =
  'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';

export interface FfmpegRuntime {
  loaded: boolean;
  load(config: { coreURL?: string; wasmURL?: string }): Promise<unknown>;
  writeFile(path: string, data: Uint8Array): Promise<unknown>;
  exec(args: string[], timeoutMs?: number): Promise<number>;
  readFile(path: string): Promise<Uint8Array | string>;
  deleteFile(path: string): Promise<unknown>;
  on(event: 'log', callback: (event: { message: string }) => void): void;
  off?(event: 'log', callback: (event: { message: string }) => void): void;
  terminate?(): void;
}

export type FfmpegFetchFile = (file: File | Blob) => Promise<Uint8Array>;

export interface WebRemuxOptions {
  /** Directory containing ffmpeg-core.js and ffmpeg-core.wasm. */
  coreBaseUrl?: string;
  /** Test seam; production lazy-loads @ffmpeg/ffmpeg on first use. */
  loadRuntime?: (coreBaseUrl: string) => Promise<{
    runtime: FfmpegRuntime;
    fetchFile: FfmpegFetchFile;
  }>;
}

export class WebRemuxError extends Error {
  override readonly name = 'WebRemuxError';
}

const UNSUPPORTED_EXTENSIONS = new Set([
  'mkv',
  'avi',
  'wmv',
  'flv',
  'ts',
  'm2ts',
  'mts',
  'vob',
  'rmvb',
  'rm',
  'divx',
]);

function extensionOf(name: string): string {
  return name.toLowerCase().split('.').pop() ?? '';
}

/**
 * Containers WebViews reliably demux. Codec-level failures (10-bit HEVC in MP4)
 * are caught by the probe fallback instead of this heuristic.
 */
export function isLikelyWebPlayable(name: string, mimeType = ''): boolean {
  const extension = extensionOf(name);
  if (UNSUPPORTED_EXTENSIONS.has(extension)) return false;
  if (mimeType === 'video/x-matroska' || mimeType === 'video/x-msvideo') return false;
  return true;
}

export function copyRemuxArgs(input: string, output: string): string[] {
  return [
    '-i',
    input,
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    output,
  ];
}

export function transcodeArgs(input: string, output: string): string[] {
  return [
    '-i',
    input,
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    output,
  ];
}

function envCoreBaseUrl(): string {
  const configured = import.meta.env?.VITE_FFMPEG_CORE_BASE_URL as string | undefined;
  return (configured || DEFAULT_FFMPEG_CORE_BASE_URL).replace(/\/+$/, '');
}

async function defaultRuntime(coreBaseUrl: string) {
  const [{ FFmpeg: FFmpegClass }, { toBlobURL, fetchFile }] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/util'),
  ]);
  const runtime = new FFmpegClass() as unknown as FfmpegRuntime;
  const [coreURL, wasmURL] = await Promise.all([
    toBlobURL(`${coreBaseUrl}/ffmpeg-core.js`, 'text/javascript'),
    toBlobURL(`${coreBaseUrl}/ffmpeg-core.wasm`, 'application/wasm'),
  ]);
  await runtime.load({ coreURL, wasmURL });
  return { runtime, fetchFile: fetchFile as FfmpegFetchFile };
}

export class WebRemuxer {
  private readonly coreBaseUrl: string;
  private readonly loader: NonNullable<WebRemuxOptions['loadRuntime']>;
  private runtime: Promise<{ runtime: FfmpegRuntime; fetchFile: FfmpegFetchFile }> | null = null;
  private readonly cache = new Map<string, Promise<File>>();
  private sequence = 0;

  constructor(private readonly options: WebRemuxOptions = {}) {
    this.coreBaseUrl = (options.coreBaseUrl || envCoreBaseUrl()).replace(/\/+$/, '');
    this.loader = options.loadRuntime ?? defaultRuntime;
  }

  private load() {
    this.runtime ??= this.loader(this.coreBaseUrl).catch((error) => {
      this.runtime = null;
      throw error;
    });
    return this.runtime;
  }

  async remux(
    file: File,
    cacheKey = file.name,
    options: { forceTranscode?: boolean } = {},
  ): Promise<File> {
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    const pending = this.run(file, cacheKey, options.forceTranscode === true).catch((error) => {
      this.cache.delete(cacheKey);
      throw error;
    });
    this.cache.set(cacheKey, pending);
    return pending;
  }

  private async run(file: File, cacheKey: string, forceTranscode: boolean): Promise<File> {
    const { runtime, fetchFile } = await this.load();
    const id = `${++this.sequence}-${cacheKey.replace(/[^a-z0-9]+/gi, '-').slice(0, 24)}`;
    const input = `input-${id}.${extensionOf(file.name) || 'bin'}`;
    const output = `output-${id}.mp4`;
    const logs: string[] = [];
    const onLog = (event: { message: string }) => {
      logs.push(event.message);
      if (logs.length > 30) logs.shift();
    };
    runtime.on('log', onLog);
    try {
      await runtime.writeFile(input, await fetchFile(file));
      let code = forceTranscode
        ? 1
        : await runtime.exec(copyRemuxArgs(input, output), 10 * 60_000);
      if (code !== 0) {
        await runtime.deleteFile(output).catch(() => undefined);
        code = await runtime.exec(transcodeArgs(input, output), 30 * 60_000);
      }
      if (code !== 0) {
        throw new Error(
          `ffmpeg.wasm exited with code ${code}. ${logs.slice(-4).join(' ')}`.trim(),
        );
      }
      const data = await runtime.readFile(output);
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      const base = file.name.replace(/\.[^.]+$/, '') || 'media';
      return new File([bytes as BlobPart], `${base}.mp4`, {
        type: 'video/mp4',
        lastModified: Date.now(),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new WebRemuxError(
        `Could not prepare ${file.name} in the browser. ${detail} Try a shorter clip or the desktop app.`,
        { cause: error },
      );
    } finally {
      runtime.off?.('log', onLog);
      await runtime.deleteFile(input).catch(() => undefined);
      await runtime.deleteFile(output).catch(() => undefined);
    }
  }

  /** Frees the worker and wasm heap; the next remux loads a fresh runtime. */
  dispose(): void {
    const current = this.runtime;
    this.runtime = null;
    this.cache.clear();
    void current?.then(({ runtime }) => runtime.terminate?.()).catch(() => undefined);
  }
}
