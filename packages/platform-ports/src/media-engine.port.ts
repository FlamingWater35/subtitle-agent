import type { MediaMetadata } from '@subtitle-agent/core-domain';
import type { FileRef } from './filesystem.port.js';

export interface PlaybackSource {
  url: string;
  /** True when the URL is a loopback server requiring the session token in its path. */
  tokenized: boolean;
  mimeType: string;
  release(): Promise<void>;
}

export interface FrameExtractionRequest {
  file: FileRef;
  timestampsMs: number[];
  width?: number;
  height?: number;
  /** 0–1 crop rectangle in source coordinates. */
  cropNorm?: [x: number, y: number, w: number, h: number];
  showCoordinateGrid?: boolean;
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

/**
 * Media is intentionally coarse-grained: the UI asks for a playback URL, frames, or
 * a composite sheet, and each adapter chooses the best native implementation.
 */
export interface MediaEnginePort {
  probe(file: FileRef): Promise<MediaMetadata>;
  createPlaybackSource(file: FileRef): Promise<PlaybackSource>;
  extractFrames(request: FrameExtractionRequest): Promise<FrameImage[]>;
  createContactSheet(request: ContactSheetRequest): Promise<ContactSheetResult>;
  analyzeScenes(file: FileRef, onProgress?: (fraction: number) => void): Promise<SceneAnalysis>;
  extractWaveform(file: FileRef, samplesPerSecond?: number): Promise<number[]>;
  /** Desktop only; web returns null and the UI labels verification as approximate. */
  burnInFrame(request: FrameExtractionRequest): Promise<FrameImage | null>;
  sampleColor(file: FileRef, timestampMs: number, x: number, y: number): Promise<FrameProbeResult>;
}