import {
  createDemoSubtitleDocument,
  createDemoGlossary,
  type GlossaryEntry,
  type MediaMetadata,
  type SubtitleDocument,
} from '@subtitle-agent/core-domain';

export interface DemoProject {
  document: SubtitleDocument;
  glossary: GlossaryEntry[];
  media: MediaMetadata;
  projectName: string;
  fileName: string;
  subtitleName: string;
  touched: Record<string, { before: string; after: string; at: number }>;
}

export const DEMO_DURATION_MS = 41_500;

export function createDemoProject(): DemoProject {
  const document = createDemoSubtitleDocument();
  const now = Date.now();
  const touched: DemoProject['touched'] = {};

  const platformSign = document.events[5];
  if (platformSign) {
    const before = 'PLATFORM 3\\N00:00 - LAST SERVICE';
    platformSign.lastModifiedBy = 'agent';
    platformSign.rawText = '{\\pos(1450,210)\\fad(180,180)}PLATFORM 3\\N00:00 — LAST SERVICE';
    touched[platformSign.id] = { before, after: platformSign.rawText, at: now };
  }

  const titleSign = document.events[10];
  if (titleSign) {
    const before = 'THE LAST TRAIN';
    titleSign.lastModifiedBy = 'agent';
    titleSign.rawText = '{\\pos(960,880)\\fad(200,400)}{\\fs64}THE LAST TRAIN';
    touched[titleSign.id] = { before, after: titleSign.rawText, at: now };
  }

  const media: MediaMetadata = {
    sourceUri: 'demo://episode-01',
    playbackUrl: '',
    fileName: 'episode-01.mkv',
    container: 'matroska',
    videoCodec: 'h264',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 24000 / 1001,
    durationMs: DEMO_DURATION_MS,
    needsProxyRemux: false,
    embeddedFontNames: ['Georgia'],
    sceneBoundariesMs: [0, 4200, 9800, 16_200, 22_500, 28_800, 35_000, DEMO_DURATION_MS],
  };

  return {
    document,
    glossary: createDemoGlossary(),
    media,
    projectName: 'The Last Train — Episode 01',
    fileName: 'episode-01.mkv',
    subtitleName: 'episode-01.ass',
    touched,
  };
}

/** Deterministic speech-like waveform for the synthetic demo stage. */
export function demoWaveform(count = 190): number[] {
  const output: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const t = index / count;
    const envelope = Math.sin(Math.PI * Math.min(1, t * 1.08)) ** 0.7;
    const speech = t > 0.04 && t < 0.94 ? 1 : 0.18;
    const carrier =
      Math.abs(Math.sin(index * 0.61 + Math.sin(index * 0.13) * 1.9)) * 0.55 +
      Math.abs(Math.sin(index * 1.77)) * 0.25;
    const pause = Math.sin(t * 32) > 0.93 ? 0.22 : 1;
    output.push(Number((0.1 + carrier * envelope * speech * pause * 0.9).toFixed(3)));
  }
  return output;
}

export const DEMO_RECENT = {
  id: 'demo-episode-01',
  name: 'The Last Train — Episode 01',
  path: null,
  lastOpenedAt: Date.now(),
  format: 'ass' as const,
  durationMs: DEMO_DURATION_MS,
  lineCount: 13,
};