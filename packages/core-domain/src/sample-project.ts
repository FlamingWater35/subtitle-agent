import {
  createDefaultStyle,
  createEvent,
  createEmptyDocument,
  type GlossaryEntry,
  type SubtitleDocument,
  DEFAULT_STYLE_NAME,
  newId,
} from './subtitle/ast.js';

/**
 * A deterministic demo project used by the launcher and e2e tests. It is intentionally
 * authored as data, not parsed from a fixture, so it exercises the same constructors
 * user edits go through.
 */
export function createDemoSubtitleDocument(): SubtitleDocument {
  const doc = createEmptyDocument('ass', {
    title: 'Episode 01 — The Last Train',
    playResX: 1920,
    playResY: 1080,
  });
  const base = createDefaultStyle(DEFAULT_STYLE_NAME);
  const sign = {
    ...createDefaultStyle('Sign'),
    fontName: 'Georgia',
    fontSize: 58,
    primaryColor: '&H00F5E6C8',
    outlineColor: '&H00101418',
    outline: 3,
    alignment: 8 as const,
    marginV: 80,
    italic: true,
  };
  const thought = {
    ...createDefaultStyle('Thought'),
    fontName: 'Georgia',
    fontSize: 44,
    primaryColor: '&H00C9D3E0',
    outline: 1,
    italic: true,
    alignment: 2 as const,
  };
  doc.styles = {
    Default: base,
    Sign: sign,
    Thought: thought,
  };

  const lines: Array<{
    start: number;
    end: number;
    text: string;
    style?: string;
    category?: 'dialogue' | 'sign' | 'karaoke' | 'note';
    actor?: string;
  }> = [
    {
      start: 1200,
      end: 4200,
      text: 'The last train leaves at midnight. After that, the station belongs to the rain.',
      actor: 'NARRATOR',
    },
    { start: 4600, end: 7100, text: 'You came.', actor: 'AKIRA' },
    { start: 7300, end: 9800, text: 'I said I would. I keep my promises.', actor: 'MIKA' },
    {
      start: 10100,
      end: 12800,
      text: 'Then why does it feel like you are saying goodbye?',
      actor: 'AKIRA',
    },
    {
      start: 13200,
      end: 16200,
      text: 'Because the 00:00 train only goes one way.',
      actor: 'MIKA',
    },
    {
      start: 16500,
      end: 19200,
      text: '{\\pos(1450,210)\\fad(180,180)}PLATFORM 3\\N00:00 — LAST SERVICE',
      style: 'Sign',
      category: 'sign',
    },
    {
      start: 19800,
      end: 22500,
      text: 'Wait. Your ticket is for tomorrow.',
      actor: 'AKIRA',
    },
    {
      start: 23000,
      end: 25800,
      text: 'I know. I wanted one more night before tomorrow.',
      actor: 'MIKA',
    },
    {
      start: 26400,
      end: 28900,
      text: 'The doors close with a sound like a held breath.',
      style: 'Thought',
      category: 'dialogue',
    },
    {
      start: 29400,
      end: 32100,
      text: 'Mika...',
      actor: 'AKIRA',
    },
    {
      start: 32600,
      end: 35200,
      text: '{\\pos(960,880)\\fad(200,400)}{\\fs64}THE LAST TRAIN',
      style: 'Sign',
      category: 'sign',
    },
    {
      start: 35600,
      end: 38200,
      text: 'See you tomorrow, Akira.',
      actor: 'MIKA',
    },
    {
      start: 38900,
      end: 41500,
      text: 'The platform empties. The rain keeps its promise.',
      actor: 'NARRATOR',
      category: 'dialogue',
    },
  ];

  doc.events = lines.map((line, index) =>
    createEvent({
      index,
      startMs: line.start,
      endMs: line.end,
      rawText: line.text,
      style: line.style ?? 'Default',
      category: line.category ?? 'dialogue',
      actor: line.actor ?? '',
      lastModifiedBy: 'import',
    }),
  );

  return doc;
}

export function createDemoGlossary(): GlossaryEntry[] {
  return [
    {
      id: newId(),
      sourceTerm: 'Akira',
      targetTerm: 'Akira',
      aliases: ['アキラ'],
      category: 'character',
      notes: 'Keep given name order. Never localize.',
      lockedByUser: true,
      updatedAt: Date.now(),
    },
    {
      id: newId(),
      sourceTerm: 'Mika',
      targetTerm: 'Mika',
      aliases: ['ミカ'],
      category: 'character',
      notes: 'Warm, clipped speech. Uses "I" not "we".',
      lockedByUser: true,
      updatedAt: Date.now(),
    },
    {
      id: newId(),
      sourceTerm: 'the last train',
      targetTerm: 'the last train',
      aliases: ['last service', '終電'],
      category: 'term',
      notes: 'Lowercase in dialogue, caps in signage.',
      lockedByUser: false,
      updatedAt: Date.now(),
    },
    {
      id: newId(),
      sourceTerm: 'Platform 3',
      targetTerm: 'Platform 3',
      aliases: ['3番線'],
      category: 'location',
      notes: 'Sign style, top-center, pale cream.',
      lockedByUser: false,
      updatedAt: Date.now(),
    },
    {
      id: newId(),
      sourceTerm: 'Akira-san',
      targetTerm: 'Akira',
      aliases: ['あきらさん'],
      category: 'honorific',
      notes: 'Drop honorific in English unless the distance matters.',
      lockedByUser: false,
      updatedAt: Date.now(),
    },
  ];
}

/** A minimal SRT fixture for the conversion demo and tests. */
export const DEMO_SRT = `1
00:00:01,200 --> 00:00:04,200
The last train leaves at midnight.

2
00:00:04,600 --> 00:00:07,100
<i>You came.</i>

3
00:00:07,300 --> 00:00:09,800
I said I would. I keep my promises.
`;