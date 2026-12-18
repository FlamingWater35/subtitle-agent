// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentErrorNotice, AgentRetryNotice, AgentUsageStats } from './AgentPanel.js';

describe('agent request notices', () => {
  it('shows the retry attempt, wait, and reason to the user', () => {
    const html = renderToStaticMarkup(
      <AgentRetryNotice
        retry={{
          attempt: 1,
          maxAttempts: 4,
          delayMs: 1600,
          message: 'Rate limited by OpenRouter. Retrying automatically.',
        }}
      />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('Retrying request in 1.6s');
    expect(html).toContain('Attempt 2 of 4');
    expect(html).toContain('Rate limited by OpenRouter');
  });

  it('shows a persistent error with a retry action', () => {
    const html = renderToStaticMarkup(
      <AgentErrorNotice error="Authentication failed for OpenRouter: bad key" onRetry={() => undefined} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Request failed');
    expect(html).toContain('Authentication failed for OpenRouter');
    expect(html).toContain('Retry');
  });

  it('shows token speed and cache hit in the agent footer', () => {
    const html = renderToStaticMarkup(
      <AgentUsageStats
        usage={{ inputTokens: 1000, outputTokens: 50, cachedInputTokens: 250, totalTokens: 1050 }}
        requestMs={2500}
      />,
    );
    expect(html).toContain('1,050 tokens');
    expect(html).toContain('20.0 tok/s');
    expect(html).toContain('Cache 25%');
  });
});
