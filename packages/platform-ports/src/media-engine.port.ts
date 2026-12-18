import type { MediaMetadata } from '@subtitle-agent/core-domain';
import type { FileRef } from './filesystem.port.js';

export interface PlaybackSource {
  url: string;
  /** True when the URL is a loopback server requiring the session token in its path. */
  tokenized: boolean;
  mimeType: string;
  release(): Promise<void>;
}

export interface PlaybackSourceOptions {
  width?: number;
  height?: number;
  fps?: number;
}

export interface FrameExtractionRequest {
  file: FileRef;
  timestampsMs: number[];
  width?: number;
  height?: number;
  /** 0–1 crop rectangle [x, y, width, height] in source coordinates. */
  cropNorm?: [x: number, y: number, w: number, h: number];
  showCoordinateGrid?: boolean;
  /** PlayRes used to label the coordinate grid. Defaults to the video dimensions. */
  playResX?: number;
  playResY?: number;
  renderSubtitles?: boolean;
  assText?: string;
  fontsDir?: string | null;
}

export interface FrameImage {
  timestampMs: number;
  dataUrl: string;
  width: number;
  height: number;
  label: string;
}

export interface ContactSheetRequest {
  file: FileRef;
  startMs: number;
  endMs: number;
  maxFrames: 4 | 6 | 9 | 12;
  strategy: 'uniform' | 'scene_changes';
  sceneBoundariesMs?: number[];
  columns?: 2 | 3 | 4;
  renderSubtitles?: boolean;
  assText?: string;
}

export interface ContactSheetResult {
  dataUrl: string;
  width: number;
  height: number;
  frames: FrameImage[];
  generatedAtMs: number;
}

export interface FrameProbeResult {
  timestampMs: number;
  colorHex: string;
  width: number;
  height: number;
}

export interface SceneAnalysis {
  sceneBoundariesMs: number[];
  speechSegments: Array<{ startMs: number; endMs: number }>;
}

export interface MediaEngineStatus {
  available: boolean;
  version: string;
  ffmpegPath: string;
  ffprobePath: string;
  source: 'managed' | 'bundled' | 'env' | 'system' | string;
  managed: boolean;
  platform: string;
  installedAt: string | null;
}

export interface MediaEngineUpdateCheck {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  notes: string | null;
  platform: string;
  downloadBytes: number;
}

export type MediaStreamKind = 'video' | 'audio' | 'subtitle' | 'attachment' | 'data';

export interface MediaStreamInfo {
  /** Absolute stream index in the container, as reported by ffprobe. */
  index: number;
  kind: MediaStreamKind;
  codec: string;
  language: string | null;
  title: string | null;
  default: boolean;
  forced: boolean;
  width: number | null;
  height: number | null;
  channels: number | null;
  /** Attachment filename, when the stream is a font or other file. */
  fileName: string | null;
  mimeType: string | null;
}

export interface MediaStreams {
  container: string;
  durationMs: number;
  streams: MediaStreamInfo[];
}

export interface EmbeddedSubtitle {
  stream: MediaStreamInfo;
  text: string;
  format: 'ass' | 'ssa' | 'srt' | 'vtt' | 'unknown';
  encoding: string;
  warnings: string[];
}

export interface EmbeddedFontPayload {
  name: string;
  bytes: Uint8Array;
}

export interface FontAttachment {
  /** Original attachment/file name, e.g. `FOT-Rodin Pro M.otf`. */
  name: string;
  /** Desktop path or web FileRef supplied by the user. */
  file?: FileRef | null;
  /** Native font path from the system resolver or a picked file. */
  path?: string | null;
  /** Raw bytes from a downloaded Google Font. */
  bytes?: Uint8Array;
  source: 'embedded' | 'file' | 'google';
}

export interface VideoExportRequest {
  file: FileRef;
  subtitleText: string;
  subtitleFormat: 'ass' | 'srt';
  title: string;
  /** The export is always a stream-copied Matroska softsub file. */
  suggestedName: string;
  /** Replace this embedded subtitle stream instead of keeping it and adding another. */
  replaceSubtitleIndex?: number | null;
  keepExistingSubtitles: boolean;
  keepExistingAttachments: boolean;
  /** When set, only these embedded subtitle streams are retained. */
  subtitleStreamIndices?: number[] | null;
  /** When set, only these embedded attachment streams are retained. */
  attachmentStreamIndices?: number[] | null;
  /** ISO 639-2 language tag written on the new subtitle track, e.g. `eng`. */
  subtitleLanguage?: string | null;
  fonts: FontAttachment[];
  audioStreamIndex?: number | null;
}

export interface VideoExportResult {
  saved: boolean;
  name: string;
  path: string | null;
  bytes: number;
  warnings: string[];
}

/**
 * Media is intentionally coarse-grained: the UI asks for a playback URL, frames, or
 * a composite sheet, and each adapter chooses the best native implementation.
 */
export interface MediaEnginePort {
  probe(file: FileRef): Promise<MediaMetadata>;
  createPlaybackSource(file: FileRef, options?: PlaybackSourceOptions): Promise<PlaybackSource>;
  extractFrames(request: FrameExtractionRequest): Promise<FrameImage[]>;
  createContactSheet(request: ContactSheetRequest): Promise<ContactSheetResult>;
  analyzeScenes(file: FileRef, onProgress?: (fraction: number) => void): Promise<SceneAnalysis>;
  extractWaveform(file: FileRef, samplesPerSecond?: number): Promise<number[]>;
  /** Desktop only; web returns null and the UI labels verification as approximate. */
  burnInFrame(request: FrameExtractionRequest): Promise<FrameImage | null>;
  sampleColor(file: FileRef, timestampMs: number, x: number, y: number): Promise<FrameProbeResult>;
  /** Desktop only; lets Settings inspect and update the bundled media engine. */
  mediaEngineStatus?(): Promise<MediaEngineStatus>;
  checkMediaEngineUpdate?(manifestSource: string): Promise<MediaEngineUpdateCheck>;
  installMediaEngineUpdate?(manifestSource: string): Promise<MediaEngineStatus>;
  /** Lists embedded tracks and attachments. Desktop uses ffprobe; web returns browser metadata. */
  inspectStreams?(file: FileRef): Promise<MediaStreams>;
  /** Extracts one embedded text subtitle track, converting text codecs to ASS/SRT/VTT. */
  extractSubtitleTrack?(file: FileRef, streamIndex: number): Promise<EmbeddedSubtitle>;
  /** Extracts font attachments so libass can preview a subtitle track losslessly. */
  extractFontAttachments?(file: FileRef): Promise<EmbeddedFontPayload[]>;
  /** Muxes the edited document and font attachments into a new video file. Desktop only. */
  exportVideo?(request: VideoExportRequest): Promise<VideoExportResult>;
}
