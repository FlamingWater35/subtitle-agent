import { invoke } from '@tauri-apps/api/core';
import type {
  ContactSheetRequest,
  ContactSheetResult,
  FileRef,
  FrameExtractionRequest,
  FrameImage,
  FrameProbeResult,
  MediaEnginePort,
  MediaEngineStatus,
  MediaEngineUpdateCheck,
  PlaybackSource,
  SceneAnalysis,
} from '@subtitle-agent/platform-ports';
import type { MediaMetadata } from '@subtitle-agent/core-domain';

export class TauriMediaEngine implements MediaEnginePort {
  async probe(file: FileRef): Promise<MediaMetadata> {
    return invoke<MediaMetadata>('media_probe', { ref: file.ref });
  }

  async createPlaybackSource(file: FileRef): Promise<PlaybackSource> {
    const asset = await invoke<{
      url: string;
      mimeType: string;
      remuxed: boolean;
      cached: boolean;
    }>('media_prepare_playback', { ref: file.ref });
    return {
      url: asset.url,
      tokenized: true,
      mimeType: asset.mimeType,
      release: async () => undefined,
    };
  }

  async mediaEngineStatus(): Promise<MediaEngineStatus> {
    return invoke<MediaEngineStatus>('media_engine_status');
  }

  async checkMediaEngineUpdate(manifestSource: string): Promise<MediaEngineUpdateCheck> {
    return invoke<MediaEngineUpdateCheck>('media_engine_check_update', { manifestSource });
  }

  async installMediaEngineUpdate(manifestSource: string): Promise<MediaEngineStatus> {
    return invoke<MediaEngineStatus>('media_engine_install_update', { manifestSource });
  }

  async extractFrames(request: FrameExtractionRequest): Promise<FrameImage[]> {
    return invoke<FrameImage[]>('extract_frames', {
      request: {
        ref: request.file.ref,
        timestampsMs: request.timestampsMs,
        width: request.width,
        height: request.height,
        cropNorm: request.cropNorm,
        showCoordinateGrid: request.showCoordinateGrid ?? false,
        renderSubtitles: request.renderSubtitles ?? false,
        assText: request.assText ?? null,
      },
    });
  }

  async createContactSheet(request: ContactSheetRequest): Promise<ContactSheetResult> {
    return invoke<ContactSheetResult>('create_contact_sheet', {
      request: {
        ref: request.file.ref,
        startMs: request.startMs,
        endMs: request.endMs,
        maxFrames: request.maxFrames,
        strategy: request.strategy,
        sceneBoundariesMs: request.sceneBoundariesMs ?? [],
        columns: request.columns,
        renderSubtitles: request.renderSubtitles ?? false,
        assText: request.assText ?? null,
      },
    });
  }

  async analyzeScenes(file: FileRef): Promise<SceneAnalysis> {
    return invoke<SceneAnalysis>('analyze_scenes', { ref: file.ref });
  }

  async extractWaveform(file: FileRef, samplesPerSecond = 12): Promise<number[]> {
    return invoke<number[]>('extract_waveform', { ref: file.ref, samplesPerSecond });
  }

  async burnInFrame(request: FrameExtractionRequest): Promise<FrameImage | null> {
    return invoke<FrameImage | null>('burn_in_frame', {
      request: {
        ref: request.file.ref,
        timestampsMs: request.timestampsMs,
        assText: request.assText ?? null,
      },
    });
  }

  async sampleColor(
    file: FileRef,
    timestampMs: number,
    x: number,
    y: number,
  ): Promise<FrameProbeResult> {
    return invoke<FrameProbeResult>('sample_color', {
      ref: file.ref,
      timestampMs,
      x,
      y,
    });
  }
}