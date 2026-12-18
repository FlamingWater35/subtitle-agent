import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import { ProviderError } from './types.js';
import { readRetryAfter, retryableStatus, withRetry, type RetryOptions } from './retry.js';

export interface JsonRequestOptions {
  provider: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  retry?: RetryOptions;
}

export interface JsonResponse<T> {
  status: number;
  headers: Record<string, string>;
  data: T;
  latencyMs: number;
}

function extractErrorMessage(data: unknown): string {
  if (typeof data === 'string') return data.slice(0, 500);
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    const error = record.error;
    if (typeof error === 'string') return error;
    if (error && typeof error === 'object') {
      const message = (error as Record<string, unknown>).message;
      if (typeof message === 'string') return message;
    }
    const message = record.message;
    if (typeof message === 'string') return message;
  }
  return 'Provider returned an unrecognized error payload.';
}

/**
 * JSON POST with provider error normalization and abort-aware retries. Streaming is
 * deliberately not used here: tool calls must be complete before they can be validated.
 */
export async function postJson<T>(
  http: HttpClientPort,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  options: JsonRequestOptions,
): Promise<JsonResponse<T>> {
  return withRetry(async () => {
    const started = Date.now();
    let response;
    try {
      response = await http.request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? 90_000,
      });
    } catch (error) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      throw new ProviderError(
        `Could not reach ${options.provider}. Check the base URL and network connection.`,
        {
          provider: options.provider,
          retryable: true,
          detail: error instanceof Error ? error.message : String(error),
        },
      );
    }

    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }

    if (response.status < 200 || response.status >= 300) {
      const message = extractErrorMessage(data);
      const status = response.status;
      const retryAfterMs = readRetryAfter(response.headers) ?? undefined;
      if (status === 401 || status === 403) {
        throw new ProviderError(`Authentication failed for ${options.provider}: ${message}`, {
          status,
          provider: options.provider,
          retryable: false,
        });
      }
      if (status === 429) {
        throw new ProviderError(`Rate limited by ${options.provider}. Retrying automatically.`, {
          status,
          provider: options.provider,
          retryable: true,
          detail: message,
          retryAfterMs,
        });
      }
      throw new ProviderError(`${options.provider} returned ${status}: ${message}`, {
        status,
        provider: options.provider,
        retryable: retryableStatus(status),
        retryAfterMs,
      });
    }

    return {
      status: response.status,
      headers: response.headers,
      data: data as T,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }, { ...options.retry, signal: options.signal });
}

export function joinUrl(baseUrl: string, path: string): string {
  return baseUrl.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '');
}

export function openAiBase(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed.slice(0, -'/chat/completions'.length);
  return trimmed;
}
