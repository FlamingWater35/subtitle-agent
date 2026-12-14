import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown.js';

function render(markdown: string): string {
  return renderToStaticMarkup(<Markdown>{markdown}</Markdown>);
}

describe('agent Markdown', () => {
  it('renders CommonMark and GFM structures', () => {
    const html = render(`# Heading

**Bold** and *italic* and ~~strike~~ with \`inline\`.

- one
- two

1. first
2. second

> quoted

| Name | Value |
| --- | --- |
| fps | 25 |

- [x] done
- [ ] todo

\`\`\`ts
const fps = 25;
\`\`\`

---

[Example](https://example.com)`);

    expect(html).toContain('<h1>Heading</h1>');
    expect(html).toContain('<strong>Bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<del>strike</del>');
    expect(html).toContain('<code>inline</code>');
    expect(html).toContain('class="md-table"');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('class="md-code"');
    expect(html).toContain('aria-label="Copy code"');
    expect(html).toContain('contains-task-list');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
  });

  it('keeps line breaks and drops unsafe URLs and raw HTML', () => {
    const html = render(`first line
second line

<script>alert(1)</script>

[unsafe](javascript:alert(1))

![remote](https://tracker.example/pixel.png)

![local](data:image/png;base64,AAAA)`);

    expect(html).toContain('first line<br/>');
    expect(html).toContain('second line');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://tracker.example/pixel.png"');
    expect(html).not.toContain('src="https://tracker.example/pixel.png"');
    expect(html).toContain('src="data:image/png;base64,AAAA"');
  });
});
