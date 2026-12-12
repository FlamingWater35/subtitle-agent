import type {
  ContactSheetRequest,
  ContactSheetResult,
  FileRef,
  FrameExtractionRequest,
  FrameImage,
  FrameProbeResult,
  MediaEnginePort,
  PlaybackSource,
  SceneAnalysis,
} from '@subtitle-agent/platform-ports';
import type { MediaMetadata } from '@subtitle-agent/core-domain';
import { newId } from '@subtitle-agent/core-domain';
import { guessMime, type WebFileRegistry } from './filesystem.js';

const DEFAULT_FRAME_WIDTH = 1280;
const CONTACT_TILE_WIDTH = 426;
const CONTACT_TILE_HEIGHT = 240;

function waitForEvent(target: EventTarget, event: string, timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${event}.`));
    }, timeoutMs);
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('The browser could not decode this media file.'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener('error', onError);
    };
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

async function loadVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  video.load();
  await waitForEvent(video, 'loadedmetadata');
  return video;
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.82): string {
  return canvas.toDataURL('image/jpeg', quality);
}

function drawCoordinateGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  playResX: number,
  playResY: number,
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
  ctx.fillStyle = 'rgba(11, 13, 16, 0.7)';
  ctx.lineWidth = 1;
  ctx.font = '600 11px ui-monospace, monospace';
  ctx.textBaseline = 'top';
  for (let i = 1; i < 10; i += 1) {
    const x = Math.round((width * i) / 10);
    const y = Math.round((height * i) / 10);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
    const labelX = `${Math.round((playResX * i) / 10)}`;
    const labelY = `${Math.round((playResY * i) / 10)}`;
    const xText = labelX;
    const yText = labelY;
    const xWidth = ctx.measureText(xText).width;
    ctx.fillRect(x + 2, 4, xWidth + 6, 15);
    ctx.fillStyle = '#FACC15';
    ctx.fillText(xText, x + 5, 6);
    ctx.fillStyle = 'rgba(11, 13, 16, 0.7)';
    ctx.fillRect(4, y + 2, ctx.measureText(yText).width + 6, 15);
    ctx.fillStyle = '#FACC15';
    ctx.fillText(yText, 7, y + 4);
  }
  ctx.restore();
}

function drawTimestampBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
): void {
  ctx.save();
  ctx.font = '700 13px ui-monospace, "JetBrains Mono", monospace';
  const width = ctx.measureText(text).width;
  ctx.fillStyle = 'rgba(11, 13, 16, 0.82)';
  ctx.fillRect(x, y, width + 12, 22);
  ctx.fillStyle = '#FACC15';
  ctx.fillText(text, x + 6, y + 5);
  ctx.restore();
}

function frameTimestamps(request: ContactSheetRequest): number[] {
  const start = Math.max(0, request.startMs);
  const end = Math.max(start + 1, request.endMs);
  const max = request.maxFrames;
  if (request.strategy === 'uniform') {
    return Array.from({ length: max }, (_, index) =>
      Math.round(start + ((end - start) * (index + 0.5)) / max),
    );
  }
  const cuts = (request.sceneBoundariesMs ?? [])
    .filter((value) => value > start && value < end)
    .sort((a, b) => a - b);
  const boundaries = [start, ...cuts, end];
  const candidates: number[] = [];
  for (let index = 1; index < boundaries.length; index += 1) {
    const left = boundaries[index - 1]!;
    const right = boundaries[index]!;
    if (right - left >= 120) candidates.push(Math.round(left + (right - left) / 2));
  }
  const fill = Array.from({ length: max }, (_, index) =>
    Math.round(start + ((end - start) * (index + 0.5)) / max),
  );
  const merged = [...candidates, ...fill].sort((a, b) => a - b);
  const output: number[] = [];
  for (const value of merged) {
    if (output.length >= max) break;
    if (output.every((existing) => Math.abs(existing - value) > 120)) output.push(value);
  }
  return output.length > 0 ? output : fill;
}

function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const seconds = Math.floor(total / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const millis = total % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export class WebMediaEngine implements MediaEnginePort {
  constructor(private readonly registry: WebFileRegistry) {}

  private fileOf(file: FileRef): File {
    return this.registry.get(file.ref);
  }

  async probe(file: FileRef): Promise<MediaMetadata> {
    const objectUrl = URL.createObjectURL(this.fileOf(file));
    try {
      const video = await loadVideo(objectUrl);
      const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0;
      const metadata: MediaMetadata = {
        sourceUri: file.ref,
        playbackUrl: this.createUrlForProbe(file),
        fileName: file.name,
        container: file.name.split('.').pop()?.toLowerCase() ?? 'unknown',
        videoCodec: video.canPlayType(file.mimeType) ? 'browser-supported' : 'unknown',
        audioCodec: 'browser-dependent',
        width: video.videoWidth || 1920,
        height: video.videoHeight || 1080,
        fps: 0,
        durationMs,
        needsProxyRemux: false,
        embeddedFontNames: [],
        sceneBoundariesMs: [],
      };
      video.src = '';
      return metadata;
    } catch (error) {
      throw new Error(
        `The browser cannot open ${file.name}. MKV and some codecs need the desktop app.`,
        { cause: error },
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  private createUrlForProbe(file: FileRef): string {
    // The probe URL is informational only; playback uses createPlaybackSource.
    return `local-file://${file.ref}/${encodeURIComponent(file.name)}`;
  }

  async createPlaybackSource(file: FileRef): Promise<PlaybackSource> {
    const url = URL.createObjectURL(this.fileOf(file));
    return {
      url,
      tokenized: false,
      mimeType: file.mimeType || guessMime(file.name),
      release: async () => URL.revokeObjectURL(url),
    };
  }

  async extractFrames(request: FrameExtractionRequest): Promise<FrameImage[]> {
    if (request.timestampsMs.length === 0) return [];
    const objectUrl = URL.createObjectURL(this.fileOf(request.file));
    let video: HTMLVideoElement | null = null;
    try {
      video = await loadVideo(objectUrl);
      const output: FrameImage[] = [];
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      for (const timestampMs of request.timestampsMs) {
        const clamped = Math.max(0, Math.min(duration > 0 ? duration - 0.02 : timestampMs / 1000, timestampMs / 1000));
        video.currentTime = clamped;
        await waitForEvent(video, 'seeked');
        await new Promise<void>((resolve) => {
          const callback = (
            video as HTMLVideoElement & {
              requestVideoFrameCallback?: (cb: () => void) => number;
            }
          ).requestVideoFrameCallback;
          if (callback) callback(() => resolve());
          else requestAnimationFrame(() => resolve());
        });

        const crop = request.cropNorm;
        const sourceX = crop ? Math.round(video.videoWidth * crop[0]) : 0;
        const sourceY = crop ? Math.round(video.videoHeight * crop[1]) : 0;
        const sourceW = crop ? Math.round(video.videoWidth * crop[2]) : video.videoWidth;
        const sourceH = crop ? Math.round(video.videoHeight * crop[3]) : video.videoHeight;
        const targetWidth = Math.max(1, Math.min(request.width ?? DEFAULT_FRAME_WIDTH, sourceW));
        const targetHeight = Math.max(1, Math.round((sourceH / sourceW) * targetWidth));
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D is unavailable.');
        ctx.drawImage(video, sourceX, sourceY, sourceW, sourceH, 0, 0, targetWidth, targetHeight);
        if (request.showCoordinateGrid) {
          drawCoordinateGrid(ctx, targetWidth, targetHeight, 1920, 1080);
        }
        drawTimestampBadge(ctx, formatTimestamp(timestampMs), 8, targetHeight - 30);
        output.push({
          timestampMs,
          dataUrl: canvasToJpeg(canvas),
          width: targetWidth,
          height: targetHeight,
          label: `#${output.length + 1} ${formatTimestamp(timestampMs)}`,
        });
      }
      return output;
    } finally {
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      URL.revokeObjectURL(objectUrl);
    }
  }

  async createContactSheet(request: ContactSheetRequest): Promise<ContactSheetResult> {
    const timestamps = frameTimestamps(request);
    const frames = await this.extractFrames({
      file: request.file,
      timestampsMs: timestamps,
      width: CONTACT_TILE_WIDTH,
      height: CONTACT_TILE_HEIGHT,
      renderSubtitles: request.renderSubtitles,
      assText: request.assText,
    });
    const columns = request.columns ?? (request.maxFrames === 12 ? 4 : 3);
    const rows = Math.max(1, Math.ceil(frames.length / columns));
    const canvas = document.createElement('canvas');
    canvas.width = columns * CONTACT_TILE_WIDTH;
    canvas.height = rows * CONTACT_TILE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable.');
    ctx.fillStyle = '#0B0D10';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index]!;
      const image = await loadImage(frame.dataUrl);
      const x = (index % columns) * CONTACT_TILE_WIDTH;
      const y = Math.floor(index / columns) * CONTACT_TILE_HEIGHT;
      ctx.drawImage(image, x, y, CONTACT_TILE_WIDTH, CONTACT_TILE_HEIGHT);
      ctx.strokeStyle = '#272C36';
      ctx.strokeRect(x + 0.5, y + 0.5, CONTACT_TILE_WIDTH - 1, CONTACT_TILE_HEIGHT - 1);
    }
    return {
      dataUrl: canvasToJpeg(canvas, 0.84),
      width: canvas.width,
      height: canvas.height,
      frames,
      generatedAtMs: Date.now(),
    };
  }

  async analyzeScenes(file: FileRef, onProgress?: (fraction: number) => void): Promise<SceneAnalysis> {
    const objectUrl = URL.createObjectURL(this.fileOf(file));
    try {
      const video = await loadVideo(objectUrl);
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      if (duration <= 0) return { sceneBoundariesMs: [], speechSegments: [] };
      const interval = Math.max(0.4, duration / 400);
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return { sceneBoundariesMs: [], speechSegments: [] };
      const boundaries: number[] = [];
      let previous: Uint8ClampedArray | null = null;
      let index = 0;
      for (let time = 0; time < duration; time += interval) {
        video.currentTime = time;
        await waitForEvent(video, 'seeked');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        if (previous) {
          let diff = 0;
          for (let pixel = 0; pixel < pixels.length; pixel += 4) {
            diff +=
              Math.abs(pixels[pixel]! - previous[pixel]!) +
              Math.abs(pixels[pixel + 1]! - previous[pixel + 1]!) +
              Math.abs(pixels[pixel + 2]! - previous[pixel + 2]!);
          }
          const score = diff / (pixels.length / 4) / 765;
          if (score > 0.22) boundaries.push(Math.round(time * 1000));
        }
        previous = pixels;
        index += 1;
        if (index % 8 === 0) onProgress?.(Math.min(1, time / duration));
      }
      onProgress?.(1);
      return { sceneBoundariesMs: boundaries, speechSegments: [] };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  async extractWaveform(file: FileRef, samplesPerSecond = 12): Promise<number[]> {
    const buffer = await this.fileOf(file).arrayBuffer();
    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return [];
    const context = new AudioContextClass();
    try {
      const audio = await context.decodeAudioData(buffer.slice(0));
      const channel = audio.getChannelData(0);
      const sampleCount = Math.max(1, Math.round(audio.duration * samplesPerSecond));
      const windowSize = Math.max(1, Math.floor(channel.length / sampleCount));
      const peaks: number[] = [];
      let max = 0;
      for (let index = 0; index < sampleCount; index += 1) {
        let peak = 0;
        const start = index * windowSize;
        for (let offset = 0; offset < windowSize; offset += 4) {
          peak = Math.max(peak, Math.abs(channel[start + offset] ?? 0));
        }
        peaks.push(peak);
        max = Math.max(max, peak);
      }
      return max > 0 ? peaks.map((peak) => Math.min(1, peak / max)) : peaks;
    } catch {
      return [];
    } finally {
      await context.close();
    }
  }

  async burnInFrame(_request: FrameExtractionRequest): Promise<FrameImage | null> {
    return null;
  }

  async sampleColor(file: FileRef, timestampMs: number, x: number, y: number): Promise<FrameProbeResult> {
    const frames = await this.extractFrames({ file, timestampsMs: [timestampMs], width: 1280 });
    const frame = frames[0];
    if (!frame) throw new Error('Could not extract a frame for color sampling.');
    const image = await loadImage(frame.dataUrl);
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D is unavailable.');
    ctx.drawImage(image, 0, 0);
    const sampleX = Math.max(0, Math.min(canvas.width - 1, Math.round((x / 1920) * canvas.width)));
    const sampleY = Math.max(0, Math.min(canvas.height - 1, Math.round((y / 1080) * canvas.height)));
    const pixel = ctx.getImageData(sampleX, sampleY, 1, 1).data;
    const hex = `#${[pixel[0]!, pixel[1]!, pixel[2]!]
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()}`;
    return { timestampMs, colorHex: hex, width: image.width, height: image.height };
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode a generated frame.'));
    image.src = url;
  });
}

export function createMediaRefId(): string {
  return newId();
}