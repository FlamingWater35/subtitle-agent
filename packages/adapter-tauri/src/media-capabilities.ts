import type { PlaybackSourceOptions } from '@subtitle-agent/platform-ports';

export interface PlaybackCapabilities {
  mp4H264: boolean;
  mp4Hevc: boolean;
  mp4Hevc10Bit: boolean;
  mp4Av1: boolean;
  webmVp8: boolean;
  webmVp9: boolean;
  webmAv1: boolean;
  audioAac: boolean;
  audioMp3: boolean;
  audioOpus: boolean;
}

export interface CapabilityProbe {
  videoCanPlay(type: string): boolean;
  audioCanPlay(type: string): boolean;
  hevcDecodeSupported?: (
    codec: string,
    width: number,
    height: number,
    fps: number,
  ) => Promise<boolean>;
}

function parseType(canPlayType: (type: string) => string, type: string): boolean {
  try {
    return canPlayType(type) !== '';
  } catch {
    return false;
  }
}

export function createBrowserCapabilityProbe(): CapabilityProbe {
  const video = document.createElement('video');
  const audio = document.createElement('audio');
  const mediaCapabilities =
    typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined;
  return {
    videoCanPlay: (type) => parseType((value) => video.canPlayType(value), type),
    audioCanPlay: (type) => parseType((value) => audio.canPlayType(value), type),
    ...(mediaCapabilities?.decodingInfo
      ? {
          hevcDecodeSupported: async (codec, width, height, fps) => {
            const info = await mediaCapabilities.decodingInfo({
              type: 'file',
              video: {
                contentType: `video/mp4; codecs="${codec}"`,
                width: Math.max(1, Math.round(width)),
                height: Math.max(1, Math.round(height)),
                bitrate: Math.max(1_000_000, Math.round(width * height * fps * 0.1)),
                framerate: Math.max(1, fps),
              },
            });
            return info.supported;
          },
        }
      : {}),
  };
}

/**
 * Ask the host WebView what it can decode instead of assuming every Chromium or
 * WebKit build has the same codecs. This decides whether a container-only remux
 * is enough or a full H.264 transcode is required.
 */
export async function detectPlaybackCapabilities(
  media?: PlaybackSourceOptions,
  probe: CapabilityProbe = createBrowserCapabilityProbe(),
): Promise<PlaybackCapabilities> {
  const width = media?.width || 3840;
  const height = media?.height || 2160;
  const fps = media?.fps || 30;
  const mp4H264 =
    probe.videoCanPlay('video/mp4; codecs="avc1.42E01E"') ||
    probe.videoCanPlay('video/mp4; codecs="avc1.640028"');
  const mp4Av1 = probe.videoCanPlay('video/mp4; codecs="av01.0.05M.08"');
  let mp4Hevc =
    probe.videoCanPlay('video/mp4; codecs="hvc1.1.6.L120.B0"') ||
    probe.videoCanPlay('video/mp4; codecs="hev1.1.6.L120.B0"');
  let mp4Hevc10Bit =
    probe.videoCanPlay('video/mp4; codecs="hvc1.2.4.L153.B0"') ||
    probe.videoCanPlay('video/mp4; codecs="hev1.2.4.L153.B0"');

  if (probe.hevcDecodeSupported) {
    const [hevc8, hevc10] = await Promise.all([
      probe
        .hevcDecodeSupported('hvc1.1.6.L120.B0', width, height, fps)
        .catch(() => false),
      probe
        .hevcDecodeSupported('hvc1.2.4.L153.B0', width, height, fps)
        .catch(() => false),
    ]);
    // MediaCapabilities accounts for the actual decode path and OS codec pack;
    // prefer its verdict when the host exposes it.
    mp4Hevc = hevc8;
    mp4Hevc10Bit = hevc10;
    if (hevc10) mp4Hevc = true;
  }

  return {
    mp4H264,
    mp4Hevc,
    mp4Hevc10Bit,
    mp4Av1,
    webmVp8: probe.videoCanPlay('video/webm; codecs="vp8"'),
    webmVp9: probe.videoCanPlay('video/webm; codecs="vp9"'),
    webmAv1: probe.videoCanPlay('video/webm; codecs="av01.0.05M.08"'),
    audioAac:
      probe.audioCanPlay('audio/mp4; codecs="mp4a.40.2"') ||
      probe.audioCanPlay('audio/mp4'),
    audioMp3: probe.audioCanPlay('audio/mpeg'),
    audioOpus:
      probe.audioCanPlay('audio/webm; codecs="opus"') ||
      probe.audioCanPlay('audio/ogg; codecs="opus"'),
  };
}
