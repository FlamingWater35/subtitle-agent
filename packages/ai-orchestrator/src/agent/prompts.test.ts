import { describe, expect, it } from 'vitest';
import { PROMPT_TEMPLATES, getTemplate, isTemplateEnabled } from './prompts.js';

describe('prompt templates', () => {
  it('includes a combined translate-and-typeset template that is ASS only', () => {
    const template = getTemplate('translate-and-typeset');
    expect(template.title).toBe('Translate and style everything');
    expect(isTemplateEnabled(template, 'srt')).toBe(false);
    expect(isTemplateEnabled(template, 'ass')).toBe(true);
    const prompt = template.build({ selectedIds: [], lineCount: 12, mode: 'ass' });
    expect(prompt).toMatch(/whole script/);
    expect(prompt).toMatch(/on-screen label/i);
    expect(prompt).toContain('apply_ass_typesetting');
    expect(prompt).toContain('render_subtitles=true');
  });

  it('offers additional polish and audit prompts for both modes', () => {
    expect(PROMPT_TEMPLATES.length).toBeGreaterThanOrEqual(7);
    const polish = getTemplate('polish-dialogue');
    const audit = getTemplate('audit-subtitles');
    expect(isTemplateEnabled(polish, 'srt')).toBe(true);
    expect(isTemplateEnabled(audit, 'srt')).toBe(true);
    expect(polish.build({ selectedIds: ['a'], lineCount: 1, mode: 'srt' })).toContain('selected lines');
    expect(audit.build({ selectedIds: [], lineCount: 1, mode: 'srt' })).toContain('convert to ASS');
    expect(audit.build({ selectedIds: [], lineCount: 1, mode: 'ass' })).toContain('sign placement');
  });
});
