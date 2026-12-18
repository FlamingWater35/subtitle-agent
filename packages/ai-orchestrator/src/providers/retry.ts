import { ProviderError } from './types.js';

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onRetry?: (info: {
    attempt: number;
    maxAttempts: number;
    delayMs: number;
    error: unknown;
  }) => void;
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'AbortError' || error.message.toLowerCase().includes('abort'))
  ) || (error instanceof Error && error.name === 'AbortError');
}

/**
 * Exponential backoff with full jitter. Only explicitly retryable provider errors and
 * network failures are retried; auth and content-filter failures surface immediately.
 */
export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 4);
  const base = Math.max(1, options.baseDelayMs ?? 800);
  const max = Math.max(base, options.maxDelayMs ?? 12_000);
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? ((ms: number) => defaultSleep(ms, options.signal));
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (isAbortError(error)) throw error;
      const retryable =
        error instanceof ProviderError
          ? error.retryable || error.status === 429 || error.status >= 500
          : attempt < attempts;
      if (!retryable || attempt >= attempts) throw error;
      const exponential = Math.min(max, base * 2 ** (attempt - 1));
      const retryAfter = error instanceof ProviderError ? error.retryAfterMs : undefined;
      const delay =
        retryAfter !== undefined && Number.isFinite(retryAfter)
          ? Math.min(60_000, Math.max(0, Math.round(retryAfter)))
          : Math.round(exponential * (0.5 + random() * 0.5));
      options.onRetry?.({ attempt, maxAttempts: attempts, delayMs: delay, error });
      await sleep(delay);
    }
  }
  throw lastError;
}

export function retryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

export function readRetryAfter(headers: Record<string, string>): number | null {
  const value = headers['retry-after'] ?? headers['Retry-After'];
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return null;
}
