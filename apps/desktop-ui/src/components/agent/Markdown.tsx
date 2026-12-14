import { Children, isValidElement, memo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import { AlertTriangle, Check, Copy } from 'lucide-react';

/**
 * Agent output is untrusted Markdown. Raw HTML is intentionally not enabled,
 * unsafe protocols are dropped, and remote images become links instead of
 * being fetched into the app.
 */
function safeUrl(url: string, key: string): string {
  const value = url.trim();
  if (key === 'src' && /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(value)) {
    return value;
  }
  if (key === 'src' && /^https?:\/\//i.test(value)) return value;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  if (value.startsWith('#')) return value;
  return '';
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'error'>('idle');
  const child = Children.toArray(children).find(isValidElement) as
    | { props: { className?: string } }
    | undefined;
  const language = /language-([\w-]+)/.exec(child?.props.className ?? '')?.[1];
  const source = textOf(children).replace(/\n$/, '');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopied('ok');
      window.setTimeout(() => setCopied('idle'), 1400);
    } catch {
      setCopied('error');
    }
  };

  return (
    <div className="md-code">
      <div className="md-code__bar">
        <span>{language || 'text'}</span>
        <button
          type="button"
          className="md-code__copy"
          onClick={() => void copy()}
          aria-label="Copy code"
        >
          {copied === 'ok' ? <Check /> : copied === 'error' ? <AlertTriangle /> : <Copy />}
          {copied === 'ok' ? 'Copied' : copied === 'error' ? 'Copy failed' : 'Copy'}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  a: ({ href, children, title }) =>
    href ? (
      <a
        href={href}
        target={href.startsWith('#') ? undefined : '_blank'}
        rel="noreferrer noopener"
        title={title}
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ src, alt, title }) => {
    const label = alt?.trim() || 'Image';
    if (!src || !src.startsWith('data:image/')) {
      return src ? (
        <a className="md-image" href={src} target="_blank" rel="noreferrer noopener">
          {label}
        </a>
      ) : (
        <span className="md-image">{label}</span>
      );
    }
    return (
      <img
        className="md-image__preview"
        src={src}
        alt={label}
        title={title}
        loading="lazy"
        decoding="async"
      />
    );
  },
  input: ({ checked, type }) =>
    type === 'checkbox' ? <input type="checkbox" checked={checked} readOnly disabled /> : null,
};

export const Markdown = memo(function Markdown({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  if (!children.trim()) return null;
  return (
    <div className={`md-body${className ? ` ${className}` : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={components}
        urlTransform={safeUrl}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
});
