import { describe, expect, it } from 'vitest';
import { computeUsageStats } from './usage-stats.js';

describe('usage statistics', () => {
  it('shows zero tokens and unknown speed/cache before a run', () => {
    expect(computeUsageStats(null, 0)).toEqual({
      tokens: '0 tokens',
      speed: null,
      cacheHitPercent: null,
      cache: 'Cache —',
    });
  });

  it('computes output speed and cached input share for a provider that reports caches', () => {
    const stats = computeUsageStats(
      { inputTokens: 1000, outputTokens: 50, cachedInputTokens: 250, totalTokens: 1050 },
      2500,
    );
    expect(stats.tokens).toBe('1,050 tokens');
    expect(stats.speed).toBe('20.0 tok/s');
    expect(stats.cacheHitPercent).toBeCloseTo(25);
    expect(stats.cache).toBe('Cache 25%');
  });

  it('does not invent a cache percentage when the provider omits cache usage', () => {
    const stats = computeUsageStats({ inputTokens: 400, outputTokens: 20, totalTokens: 420 }, 1000);
    expect(stats.speed).toBe('20.0 tok/s');
    expect(stats.cacheHitPercent).toBeNull();
    expect(stats.cache).toBe('Cache —');
  });

  it('treats explicit zero cached tokens as a zero percent hit', () => {
    const stats = computeUsageStats(
      { inputTokens: 400, outputTokens: 20, cachedInputTokens: 0, totalTokens: 420 },
      1000,
    );
    expect(stats.cacheHitPercent).toBe(0);
    expect(stats.cache).toBe('Cache 0%');
  });

  it('omits speed when there was no request time or output', () => {
    const stats = computeUsageStats({ inputTokens: 400, outputTokens: 0, totalTokens: 400 }, 0);
    expect(stats.speed).toBeNull();
    expect(stats.cache).toBe('Cache —');
  });
});
