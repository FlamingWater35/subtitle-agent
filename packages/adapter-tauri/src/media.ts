import { invoke } from '@tauri-apps/api/core';
import type {
  ContactSheetRequest,
  ContactSheetResult,
  FileRef,
  FrameExtractionRequest,
  FrameImage,
  FrameProbeResult,
  EmbeddedSubtitle,
  EmbeddedFontPayload,
  MediaStreams,
  MediaEnginePort,
  MediaEngineStatus,
  MediaEngineUpdateCheck,
  PlaybackSource,
  PlaybackSourceOptions,
  SceneAnalysis,
  VideoExportRequest,
  VideoExportResult,
} from '@subtitle-agent/platform-ports';
import type { MediaMetadata } from '@subtitle-agent/core-domain';
import { detectPlaybackCapabilities } from './media-capabilities.js';

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export class TauriMediaEngine implements MediaEnginePort {
  async probe(file: FileRef): Promise<MediaMetadata> {
    return invoke<MediaMetadata>('media_probe', { ref: file.ref });
  }

  async createPlaybackSource(file: FileRef, options?: PlaybackSourceOptions): Promise<PlaybackSource> {
    const capabilities = await detectPlaybackCapabilities(options);
    const asset = await invoke<{
      url: string;
      mimeType: string;
      remuxed: boolean;
      cached: boolean;
    }>('media_prepare_playback', { ref: file.ref, capabilities });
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

  async inspectStreams(file: FileRef): Promise<MediaStreams> {
    return invoke<MediaStreams>('media_inspect_streams', { ref: file.ref });
  }

  async extractSubtitleTrack(file: FileRef, streamIndex: number): Promise<EmbeddedSubtitle> {
    return invoke<EmbeddedSubtitle>('media_extract_subtitle', {
      ref: file.ref,
      streamIndex,
    });
  }

  async extractFontAttachments(file: FileRef): Promise<EmbeddedFontPayload[]> {
    const fonts = await invoke<Array<{ name: string; bytes: number[] }>>('media_extract_fonts', {
      ref: file.ref,
    });
    return fonts.map((font) => ({ name: font.name, bytes: new Uint8Array(font.bytes) }));
  }

  async exportVideo(request: VideoExportRequest): Promise<VideoExportResult> {
    return invoke<VideoExportResult>('media_export_video', {
      ref: request.file.ref,
      request: {
        subtitleText: request.subtitleText,
        subtitleFormat: request.subtitleFormat,
        title: request.title,
        suggestedName: request.suggestedName,
        replaceSubtitleIndex: request.replaceSubtitleIndex ?? null,
        keepExistingSubtitles: request.keepExistingSubtitles,
        keepExistingAttachments: request.keepExistingAttachments,
        subtitleStreamIndices: request.subtitleStreamIndices ?? null,
        attachmentStreamIndices: request.attachmentStreamIndices ?? null,
        subtitleLanguage: request.subtitleLanguage ?? null,
        audioStreamIndex: request.audioStreamIndex ?? null,
        fonts: request.fonts.map((font) => ({
          name: font.name,
          path: font.file?.path ?? font.path ?? null,
          bytesBase64: font.bytes ? base64(font.bytes) : null,
        })),
      },
    });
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
