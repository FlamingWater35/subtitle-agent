import { describe, expect, it } from 'vitest';
import { createEmptyDocument, createEvent, createDefaultStyle } from '@subtitle-agent/core-domain';
import type { MediaStreamInfo } from '@subtitle-agent/platform-ports';
import {
  audioLabel,
  fontAttachmentName,
  fontFileExtension,
  isFontAttachment,
  subtitleLabel,
  usedFontFamilies,
} from './media-export.js';

function stream(patch: Partial<MediaStreamInfo> = {}): MediaStreamInfo {
  return {
    index: 2,
    kind: 'subtitle',
    codec: 'ass',
    language: 'eng',
    title: 'Full',
    default: true,
    forced: false,
    width: null,
    height: null,
    channels: null,
    fileName: null,
    mimeType: null,
    ...patch,
  };
}

describe('media export helpers', () => {
  it('collects only styles and inline fonts used by the document', () => {
    const document = createEmptyDocument('ass');
    document.styles.Default = { ...createDefaultStyle('Default'), fontName: 'Inter' };
    document.styles.Sign = { ...createDefaultStyle('Sign'), fontName: 'Noto Sans JP' };
    document.styles.Unused = { ...createDefaultStyle('Unused'), fontName: 'Unused Sans' };
    document.events = [
      createEvent({ startMs: 0, endMs: 1000, rawText: 'Hello', style: 'Default' }),
      createEvent({
        startMs: 1000,
        endMs: 2000,
        rawText: '{\\fnGeorgia\\b1}Sign',
        style: 'Sign',
      }),
      createEvent({
        startMs: 2000,
        endMs: 3000,
        rawText: '{\\fnInter}Again',
        style: 'Default',
      }),
    ];
    expect(usedFontFamilies(document)).toEqual(['Inter', 'Noto Sans JP', 'Georgia']);
  });

  it('recognizes font attachments and human labels', () => {
    expect(isFontAttachment(stream({ kind: 'attachment', fileName: 'Sign.OTF' }))).toBe(true);
    expect(isFontAttachment(stream({ kind: 'attachment', fileName: 'cover.jpg' }))).toBe(false);
    expect(isFontAttachment(stream({ fileName: 'Sign.otf' }))).toBe(false);
    expect(subtitleLabel(stream())).toBe('ASS · eng · Full · default');
    expect(
      audioLabel(stream({ kind: 'audio', codec: 'aac', channels: 2, title: null, default: false })),
    ).toBe('AAC · 2 ch · eng');
  });

  it('creates a safe attachment name', () => {
    expect(fontAttachmentName('Noto Sans JP')).toBe('Noto Sans JP.ttf');
    expect(fontAttachmentName('a/b:c')).toBe('a-b-c.ttf');
    expect(fontAttachmentName('  ')).toBe('font.ttf');
    expect(fontFileExtension(new Uint8Array([0x4f, 0x54, 0x54, 0x4f]))).toBe('otf');
    expect(fontFileExtension(new Uint8Array([0x77, 0x4f, 0x46, 0x32]))).toBe('woff2');
    expect(fontAttachmentName('Sign', new Uint8Array([0x4f, 0x54, 0x54, 0x4f]))).toBe('Sign.otf');
  });
});
