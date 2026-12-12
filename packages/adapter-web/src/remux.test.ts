import { describe, expect, it } from 'vitest';
import {
  copyRemuxArgs,
  isLikelyWebPlayable,
  transcodeArgs,
  WebRemuxer,
  type FfmpegRuntime,
} from '../src/remux.js';

function fakeRuntime(options: { failCopy?: boolean } = {}) {
  const calls: string[][] = [];
  const runtime: FfmpegRuntime = {
    loaded: false,
    async load() {},
    async writeFile(_path, _data) {},
    async exec(args) {
      calls.push(args);
      if (args.includes('copy') && options.failCopy) return 1;
      return 0;
    },
    async readFile() {
      return new Uint8Array([0, 1, 2, 3]);
    },
    async deleteFile() {},
    on() {},
    off() {},
  };
  return { runtime, calls };
}

describe('web ffmpeg fallback policy', () => {
  it('routes containers WebViews cannot demux through ffmpeg.wasm', () => {
    expect(isLikelyWebPlayable('episode.mkv', 'video/x-matroska')).toBe(false);
    expect(isLikelyWebPlayable('clip.avi', 'video/x-msvideo')).toBe(false);
    expect(isLikelyWebPlayable('clip.mp4', 'video/mp4')).toBe(true);
    expect(isLikelyWebPlayable('clip.webm', 'video/webm')).toBe(true);
  });

  it('prefers stream copy and only transcodes after copy fails', async () => {
    const { runtime, calls } = fakeRuntime({ failCopy: true });
    const remuxer = new WebRemuxer({
      coreBaseUrl: '/ffmpeg',
      loadRuntime: async () => ({ runtime, fetchFile: async () => new Uint8Array([1]) }),
    });
    const result = await remuxer.remux(
      new File([new Uint8Array([1, 2, 3])], 'episode.mkv', { type: 'video/x-matroska' }),
      'episode',
    );
    expect(result.name).toBe('episode.mp4');
    expect(result.type).toBe('video/mp4');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(copyRemuxArgs('input-1-episode.mkv', 'output-1-episode.mp4'));
    expect(calls[1]?.includes('libx264')).toBe(true);
    remuxer.dispose();
  });

  it('caches the prepared file and shares one runtime', async () => {
    const { runtime, calls } = fakeRuntime();
    const remuxer = new WebRemuxer({
      loadRuntime: async () => ({ runtime, fetchFile: async () => new Uint8Array([1]) }),
    });
    const file = new File([new Uint8Array([1])], 'movie.mkv');
    const first = await remuxer.remux(file, 'movie');
    const second = await remuxer.remux(file, 'movie');
    expect(second).toBe(first);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.includes('copy')).toBe(true);
  });

  it('describes the transcode command for browser-safe H.264/AAC', () => {
    const args = transcodeArgs('in.mkv', 'out.mp4');
    expect(args).toContain('libx264');
    expect(args).toContain('yuv420p');
    expect(args).toContain('aac');
    expect(args.at(-1)).toBe('out.mp4');
  });

  it('skips the copy probe when a decoded copy was rejected', async () => {
    const { runtime, calls } = fakeRuntime();
    const remuxer = new WebRemuxer({
      loadRuntime: async () => ({ runtime, fetchFile: async () => new Uint8Array([1]) }),
    });
    await remuxer.remux(new File([new Uint8Array([1])], 'episode.mkv'), 'episode:transcode', {
      forceTranscode: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.includes('libx264')).toBe(true);
  });
});
