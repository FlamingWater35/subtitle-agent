// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRef, PlatformPorts, RecentProject } from '@subtitle-agent/platform-ports';
import { createEmptyDocument, createEvent, type MediaMetadata } from '@subtitle-agent/core-domain';
import { useProjectStore } from './projectStore.js';
import { usePlaybackStore } from './playbackStore.js';

const originalOpenVideoFromRef = useProjectStore.getState().openVideoFromRef;

const video: FileRef = {
  ref: 'video-1',
  name: 'episode-01.mkv',
  path: 'C:\\media\\episode-01.mkv',
  size: 1024,
  mimeType: 'video/x-matroska',
  lastModified: 1,
};

const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Embedded line
`;

function platformWith(extract = vi.fn()): PlatformPorts {
  return {
    media: {
      extractSubtitleTrack: extract.mockResolvedValue({
        stream: {
          index: 3,
          kind: 'subtitle',
          codec: 'ass',
          language: 'eng',
          title: null,
          default: false,
          forced: false,
          width: null,
          height: null,
          channels: null,
          fileName: null,
          mimeType: null,
        },
        text: ass,
        format: 'ass',
        encoding: 'UTF-8',
        warnings: [],
      }),
    },
  } as unknown as PlatformPorts;
}

afterEach(() => {
  vi.useRealTimers();
  usePlaybackStore.getState().reset();
  useProjectStore.setState({
    openVideoFromRef: originalOpenVideoFromRef,
    platform: null,
    mediaFile: null,
    fileName: '',
    subtitleName: 'untitled.ass',
    embeddedSubtitleIndex: null,
    checkpoints: [],
    busy: false,
    busyLabel: null,
  });
});

describe('embedded subtitle loading', () => {
  it('parses the selected track and keeps a checkpoint of the previous document', async () => {
    const previous = useProjectStore.getState().document;
    const extract = vi.fn();
    useProjectStore.setState({
      platform: platformWith(extract),
      mediaFile: video,
      fileName: 'episode-01.mkv',
    });

    const result = await useProjectStore.getState().openEmbeddedSubtitle(3);

    expect(extract).toHaveBeenCalledWith(video, 3);
    expect(result).toEqual({ lineCount: 1, format: 'ass' });
    expect(useProjectStore.getState().document).not.toBe(previous);
    expect(useProjectStore.getState().document.events[0]?.rawText).toBe('Embedded line');
    expect(useProjectStore.getState().embeddedSubtitleIndex).toBe(3);
    expect(useProjectStore.getState().checkpoints[0]?.label).toBe('Before loading embedded track');
    expect(useProjectStore.getState().checkpoints[0]?.documentSnapshot).toEqual(previous);
  });

  it('returns null and leaves the document when no video is linked', async () => {
    const before = useProjectStore.getState().document;
    useProjectStore.setState({ platform: platformWith(), mediaFile: null });

    const result = await useProjectStore.getState().openEmbeddedSubtitle(4);

    expect(result).toBeNull();
    expect(useProjectStore.getState().document).toBe(before);
  });
});

describe('recent sessions', () => {
  const recent: RecentProject = {
    id: 'recent-1',
    name: 'episode-01.mkv',
    path: 'C:\\media\\episode-01.mkv',
    lastOpenedAt: 2,
    format: 'ass',
    durationMs: 60_000,
    lineCount: 10,
  };

  it('reopens a desktop path directly instead of showing the file picker', async () => {
    const openRecent = vi.fn().mockResolvedValue(video);
    const reopen = vi.fn().mockResolvedValue(undefined);
    useProjectStore.setState({
      platform: { files: { openRecent } } as unknown as PlatformPorts,
      openVideoFromRef: reopen,
    });

    await useProjectStore.getState().openRecentProject(recent);

    expect(openRecent).toHaveBeenCalledWith(recent);
    expect(reopen).toHaveBeenCalledWith(video);
  });

  it('does not invoke the picker for a browser recent with no path', async () => {
    const openRecent = vi.fn();
    useProjectStore.setState({
      platform: { files: { openRecent } } as unknown as PlatformPorts,
    });

    await useProjectStore.getState().openRecentProject({ ...recent, path: null });

    expect(openRecent).not.toHaveBeenCalled();
  });
});

describe('draft media re-linking', () => {
  it('reopens the source path and starts a fresh playback source for a restored draft', async () => {
    const media = {
      sourceUri: 'C:\\media\\episode-01.mkv',
      playbackUrl: 'http://127.0.0.1:1/stream/old/token',
      fileName: 'episode-01.mkv',
      container: 'matroska',
      videoCodec: 'hevc',
      audioCodec: 'aac',
      width: 1920,
      height: 1080,
      fps: 23.976,
      durationMs: 60_000,
      needsProxyRemux: true,
      embeddedFontNames: [],
      sceneBoundariesMs: [],
    };
    localStorage.setItem(
      'subtitle-agent:draft:v1',
      JSON.stringify({
        version: 1,
        projectName: 'Episode 01',
        subtitleName: 'episode-01.ass',
        fileName: media.fileName,
        document: useProjectStore.getState().document,
        glossary: [],
        media,
        touched: {},
        savedAt: 1,
      }),
    );
    const fromPath = vi.fn().mockResolvedValue(video);
    const createPlaybackSource = vi.fn().mockResolvedValue({
      url: 'http://127.0.0.1:2/stream/new/token',
      tokenized: true,
      mimeType: 'video/mp4',
      release: async () => undefined,
    });
    const extractWaveform = vi.fn().mockResolvedValue([0.2, 0.5]);
    useProjectStore.setState({
      platform: {
        files: { fromPath },
        media: { createPlaybackSource, extractWaveform },
        rag: { listSources: vi.fn().mockResolvedValue([]) },
      } as unknown as PlatformPorts,
    });

    await useProjectStore.getState().resumeDraft();

    expect(fromPath).toHaveBeenCalledWith(media.sourceUri);
    expect(createPlaybackSource).toHaveBeenCalledWith(video);
    expect(useProjectStore.getState().mediaFile).toEqual(video);
    expect(useProjectStore.getState().media?.playbackUrl).toContain('/stream/new/');
    expect(useProjectStore.getState().playbackUrl).toContain('/stream/new/');
    localStorage.removeItem('subtitle-agent:draft:v1');
  });

  it('keeps the document when the browser cannot reopen a native path', async () => {
    const media = {
      sourceUri: 'blob:old',
      playbackUrl: 'blob:old',
      fileName: 'episode.mp4',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      width: 1280,
      height: 720,
      fps: 30,
      durationMs: 10_000,
      needsProxyRemux: false,
      embeddedFontNames: [],
      sceneBoundariesMs: [],
    };
    localStorage.setItem(
      'subtitle-agent:draft:v1',
      JSON.stringify({
        version: 1,
        projectName: 'Episode',
        subtitleName: 'episode.ass',
        fileName: media.fileName,
        document: useProjectStore.getState().document,
        glossary: [],
        media,
        touched: {},
        savedAt: 1,
      }),
    );
    useProjectStore.setState({
      platform: {
        files: { fromPath: vi.fn().mockResolvedValue(null) },
        media: {},
        rag: { listSources: vi.fn().mockResolvedValue([]) },
      } as unknown as PlatformPorts,
    });

    await useProjectStore.getState().resumeDraft();

    expect(useProjectStore.getState().media).not.toBeNull();
    expect(useProjectStore.getState().mediaFile).toBeNull();
    expect(useProjectStore.getState().playbackUrl).toBe('');
    localStorage.removeItem('subtitle-agent:draft:v1');
  });
});

describe('background media indexing', () => {
  it('uses a small display waveform and waits for idle playback before scene analysis', async () => {
    vi.useFakeTimers();
    const metadata: MediaMetadata = {
      sourceUri: video.path!,
      playbackUrl: '',
      fileName: video.name,
      container: 'matroska',
      videoCodec: 'hevc',
      audioCodec: 'aac',
      width: 3840,
      height: 1640,
      fps: 25,
      durationMs: 1_532_000,
      needsProxyRemux: true,
      embeddedFontNames: [],
      sceneBoundariesMs: [],
    };
    const createPlaybackSource = vi.fn().mockResolvedValue({
      url: 'http://127.0.0.1:2/stream/new/token',
      tokenized: true,
      mimeType: 'video/mp4',
      release: async () => undefined,
    });
    const extractWaveform = vi.fn().mockResolvedValue(Array.from({ length: 4596 }, () => 0.2));
    const analyzeScenes = vi
      .fn()
      .mockResolvedValue({ sceneBoundariesMs: [1000, 2000], speechSegments: [] });
    useProjectStore.setState({
      platform: {
        files: {
          rememberProject: vi.fn().mockResolvedValue(undefined),
          findSiblingSubtitle: vi.fn().mockResolvedValue(null),
        },
        media: {
          probe: vi.fn().mockResolvedValue(metadata),
          createPlaybackSource,
          extractWaveform,
          analyzeScenes,
        },
      } as unknown as PlatformPorts,
    });

    await useProjectStore.getState().openVideoFromRef(video);
    expect(extractWaveform).toHaveBeenCalledWith(video, 3);
    expect(usePlaybackStore.getState().waveform).toHaveLength(4596);

    usePlaybackStore.setState({ playing: true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(analyzeScenes).not.toHaveBeenCalled();

    usePlaybackStore.setState({ playing: false });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(analyzeScenes).toHaveBeenCalledTimes(1);
    expect(useProjectStore.getState().media?.sceneBoundariesMs).toEqual([1000, 2000]);
  });
});

describe('speech snapping', () => {
  it('derives speech from the waveform and aligns the selected cue', async () => {
    const document = createEmptyDocument('ass');
    const cue = createEvent({ startMs: 900, endMs: 1800, rawText: 'Line one' });
    document.events = [cue];
    const media: MediaMetadata = {
      sourceUri: 'C:\\media\\episode-01.mkv',
      playbackUrl: '',
      fileName: 'episode-01.mkv',
      container: 'matroska',
      videoCodec: 'h264',
      audioCodec: 'aac',
      width: 1920,
      height: 1080,
      fps: 24,
      durationMs: 5000,
      needsProxyRemux: false,
      embeddedFontNames: [],
      sceneBoundariesMs: [],
    };
    const peaks = Array.from({ length: 100 }, (_, index) =>
      index >= 20 && index < 40 ? 0.8 : 0.02,
    );
    const extractWaveform = vi.fn().mockResolvedValue(peaks);
    useProjectStore.setState({
      platform: { media: { extractWaveform } } as unknown as PlatformPorts,
      mediaFile: video,
      media,
      isDemo: false,
      loaded: true,
      document,
      selectedIds: [cue.id],
      activeId: cue.id,
    });

    await useProjectStore.getState().snapToSpeech();

    expect(extractWaveform).toHaveBeenCalledWith(video, 20);
    expect(useProjectStore.getState().document.events[0]).toMatchObject({
      startMs: 1000,
      endMs: 2000,
    });
    expect(useProjectStore.getState().media?.speechSegments).toEqual([
      { startMs: 1000, endMs: 2000 },
    ]);
    expect(useProjectStore.getState().media?.speechSource).toBe('waveform');
  });
});
