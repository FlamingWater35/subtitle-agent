import { describe, expect, it } from 'vitest';
import { parseAss, serializeAss } from './ass-parser.js';
import { acceptDocument } from './helpers.js';
import { formatAssTime } from './ast.js';

const FIXTURE = `[Script Info]
; fansub metadata
Title: Episode 01
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,64,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,40,40,60,1

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sign,Georgia,58,&H00F5E6C8,&H000000FF,&H00101418,&H80000000,0,-1,0,0,100,100,0,0,1,3,1,8,40,40,80,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.20,0:00:04.20,Default,,0,0,0,,The last train leaves at midnight.
Comment: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,timing note, keep
Dialogue: 1,0:00:05.00,0:00:07.00,Sign,MIKA,0,0,0,fade,{\\pos(960,200)\\fad(150,150)}PLATFORM 3\\NLAST SERVICE

[Fonts]
fontname: noto.ttf

[Custom Metadata]
key: value
`;

describe('ASS parser', () => {
  it('parses script info, styles, events, comments, and override tags', () => {
    const { value, issues } = parseAss(FIXTURE);
    expect(issues).toEqual([]);
    expect(value.scriptInfo.title).toBe('Episode 01');
    expect(value.scriptInfo.playResX).toBe(1920);
    expect(value.styles.Default?.fontSize).toBe(64);
    expect(value.styles.Default?.bold).toBe(true);
    expect(value.styles.Sign?.alignment).toBe(8);
    expect(value.events).toHaveLength(3);
    expect(value.events[0]?.rawText).toBe('The last train leaves at midnight.');
    expect(value.events[1]?.isComment).toBe(true);
    expect(value.events[1]?.rawText).toBe('timing note, keep');
    expect(value.events[2]?.layer).toBe(1);
    expect(value.events[2]?.actor).toBe('MIKA');
    expect(value.events[2]?.rawText).toContain('\\pos(960,200)');
    expect(value.preservedSections['Fonts']).toContain('noto.ttf');
    expect(value.preservedSections['Custom Metadata']).toContain('key: value');
  });

  it('round-trips semantic content through serialization', () => {
    const first = parseAss(FIXTURE).value;
    const output = serializeAss(first);
    const second = parseAss(output).value;
    expect(second.scriptInfo.title).toBe(first.scriptInfo.title);
    expect(Object.keys(second.styles).sort()).toEqual(Object.keys(first.styles).sort());
    expect(second.events.map((event) => [event.startMs, event.endMs, event.style, event.rawText])).toEqual(
      first.events.map((event) => [event.startMs, event.endMs, event.style, event.rawText]),
    );
    expect(second.preservedSections['Fonts']).toBe(first.preservedSections['Fonts']);
    expect(serializeAss(second)).toBe(output);
  });

  it('reports a missing style and falls back to Default', () => {
    const doc = FIXTURE.replace('Dialogue: 0,0:00:01.20,0:00:04.20,Default', 'Dialogue: 0,0:00:01.20,0:00:04.20,Missing');
    const { value, issues } = parseAss(doc);
    expect(value.events[0]?.style).toBe('Default');
    expect(issues.some((issue) => issue.code === 'ass.unknown-style')).toBe(true);
  });

  it('creates a Default style when styles are absent', () => {
    const { value, issues } = parseAss('[Script Info]\nTitle: Minimal\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hi\n');
    expect(value.styles.Default).toBeDefined();
    expect(issues.some((issue) => issue.code === 'ass.no-styles')).toBe(true);
  });

  it('preserves extra style and event columns', () => {
    const custom = `[Script Info]
Title: Extra

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding, Custom
Style: Default,Arial,40,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,20,1,hello

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text, Extra
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hi,value
`;
    const { value } = parseAss(custom);
    expect(value.styles.Default?.extraFields?.Custom).toBe('hello');
    expect(value.events[0]?.extraFields?.Extra).toBe('value');
    expect(serializeAss(value)).toContain('hello');
  });

  it('formats ASS centiseconds', () => {
    expect(formatAssTime(3_723_456)).toBe('1:02:03.46');
    expect(formatAssTime(0)).toBe('0:00:00.00');
  });

  it('can be moved into the editor document', () => {
    const doc = acceptDocument(parseAss(FIXTURE).value);
    expect(doc.events[2]?.category).toBe('dialogue');
  });
});
