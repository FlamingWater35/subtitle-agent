import { describe, expect, it } from 'vitest';
import {
  detectPlaybackCapabilities,
  type CapabilityProbe,
} from './media-capabilities.js';

function probe(overrides: Partial<CapabilityProbe> = {}): CapabilityProbe {
  return {
    videoCanPlay: () => true,
    audioCanPlay: () => true,
    ...overrides,
  };
}

describe('desktop playback capability detection', () => {
  it('accepts HEVC when MediaCapabilities confirms 10-bit decoding', async () => {
    const caps = await detectPlaybackCapabilities(
      { width: 3840, height: 1640, fps: 25 },
      probe({
        videoCanPlay: () => false,
        hevcDecodeSupported: async (codec) => codec.includes('.2.4.'),
      }),
    );
    expect(caps.mp4Hevc).toBe(true);
    expect(caps.mp4Hevc10Bit).toBe(true);
  });

  it('does not claim HEVC support when the host cannot decode it', async () => {
    const caps = await detectPlaybackCapabilities(
      { width: 3840, height: 1640, fps: 25 },
      probe({
        videoCanPlay: (type) => type.includes('avc1'),
        hevcDecodeSupported: async () => false,
      }),
    );
    expect(caps.mp4Hevc).toBe(false);
    expect(caps.mp4Hevc10Bit).toBe(false);
    expect(caps.mp4H264).toBe(true);
  });

  it('falls back to canPlayType when MediaCapabilities is unavailable', async () => {
    const caps = await detectPlaybackCapabilities(
      { width: 1920, height: 1080, fps: 24 },
      probe({
        videoCanPlay: (type) => type.includes('hvc1.2.4'),
        audioCanPlay: (type) => type.includes('mp4a'),
      }),
    );
    expect(caps.mp4Hevc10Bit).toBe(true);
    expect(caps.audioAac).toBe(true);
    expect(caps.audioMp3).toBe(false);
  });

  it('stays conservative when the decode probe rejects', async () => {
    const caps = await detectPlaybackCapabilities(
      { width: 3840, height: 1640, fps: 25 },
      probe({
        videoCanPlay: (type) => type.includes('hvc1'),
        hevcDecodeSupported: async () => {
          throw new Error('unsupported query');
        },
      }),
    );
    expect(caps.mp4Hevc).toBe(false);
    expect(caps.mp4Hevc10Bit).toBe(false);
  });
});
