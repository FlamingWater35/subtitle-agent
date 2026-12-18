import type { TokenUsage } from '@subtitle-agent/ai-orchestrator';

export interface UsageStats {
  tokens: string;
  speed: string | null;
  cacheHitPercent: number | null;
  cache: string;
}

function roundSpeed(value: number): string {
  if (value >= 100) return String(Math.round(value));
  if (value >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

/**
 * Summarize one agent run. Speed uses output tokens divided by accumulated
 * successful request time (retry waits excluded). Cache hit is the share of
 * reported input tokens served from the provider prompt cache; providers that
 * do not report cache usage show an em dash instead of a misleading zero.
 */
export function computeUsageStats(usage: TokenUsage | null, requestMs: number): UsageStats {
  const safeRequestMs = Number.isFinite(requestMs) && requestMs > 0 ? requestMs : 0;
  const tokensPerSecond =
    usage && usage.outputTokens > 0 && safeRequestMs > 0
      ? usage.outputTokens / (safeRequestMs / 1000)
      : null;
  const cacheHitPercent =
    usage && usage.cachedInputTokens !== undefined && usage.inputTokens > 0
      ? Math.min(100, Math.max(0, (usage.cachedInputTokens / usage.inputTokens) * 100))
      : null;
  return {
    tokens: `${(usage?.totalTokens ?? 0).toLocaleString('en-US')} tokens`,
    speed: tokensPerSecond === null ? null : `${roundSpeed(tokensPerSecond)} tok/s`,
    cacheHitPercent,
    cache: cacheHitPercent === null ? 'Cache —' : `Cache ${Math.round(cacheHitPercent)}%`,
  };
}
