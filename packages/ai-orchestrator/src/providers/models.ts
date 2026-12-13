import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import { joinUrl, openAiBase } from './http-json.js';
import { ProviderError, type ProviderConfig } from './types.js';

/** A model advertised by the configured endpoint. Capabilities are best-effort. */
export interface ProviderModel {
  id: string;
  name: string;
  contextLength?: number;
  supportsVision?: boolean;
  supportsTools?: boolean;
}

interface JsonEnvelope {
  [key: string]: unknown;
}

async function requestJson(
  http: HttpClientPort,
  url: string,
  headers: Record<string, string>,
  provider: string,
  signal?: AbortSignal,
): Promise<JsonEnvelope> {
  let response;
  try {
    response = await http.request(url, { headers, signal, timeoutMs: 25_000 });
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    throw new ProviderError(`Could not reach ${provider} to list models.`, {
      provider,
      retryable: true,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
  const text = await response.text();
  let data: JsonEnvelope;
  try {
    data = text ? (JSON.parse(text) as JsonEnvelope) : {};
  } catch {
    throw new ProviderError(`${provider} returned a non-JSON model list.`, {
      status: response.status,
      provider,
    });
  }
  if (response.status < 200 || response.status >= 300) {
    const error = data.error;
    const message =
      error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : typeof error === 'string'
          ? error
          : `HTTP ${response.status}`;
    throw new ProviderError(`Could not list models: ${message}`, {
      status: response.status,
      retryable: response.status === 429 || response.status >= 500,
      provider,
    });
  }
  return data;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function fromOpenAiShape(data: JsonEnvelope, openRouter: boolean): ProviderModel[] {
  return asArray(data.data)
    .map((entry): ProviderModel | null => {
      const row = asRecord(entry);
      const id = asString(row.id);
      if (!id) return null;
      const architecture = asRecord(row.architecture);
      const modalities = asArray(architecture.input_modalities).filter(
        (value): value is string => typeof value === 'string',
      );
      const parameters = asArray(row.supported_parameters).filter(
        (value): value is string => typeof value === 'string',
      );
      return {
        id,
        name: asString(row.name) ?? id,
        ...(asNumber(row.context_length) ? { contextLength: asNumber(row.context_length) } : {}),
        ...(openRouter
          ? {
              supportsVision: modalities.includes('image'),
              supportsTools: parameters.includes('tools'),
            }
          : {}),
      } satisfies ProviderModel;
    })
    .filter((model): model is ProviderModel => Boolean(model));
}

/**
 * Lists every model the configured endpoint exposes. The app no longer ships a
 * baked-in model list: capabilities come from the endpoint when it describes them
 * (OpenRouter, Gemini) and otherwise remain unknown until the probe or the user
 * confirms them.
 */
export async function listProviderModels(
  config: ProviderConfig,
  http: HttpClientPort,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ProviderModel[]> {
  const provider = config.preset;
  const base = config.baseUrl.replace(/\/+$/, '');
  if (!base) throw new ProviderError('Set a base URL before fetching models.', { provider });

  if (provider === 'gemini') {
    const prefix = base.endsWith('/v1beta') ? base : joinUrl(base, 'v1beta');
    const url = `${prefix}/models?key=${encodeURIComponent(apiKey)}`;
    const data = await requestJson(http, url, {}, 'Gemini', signal);
    return asArray(data.models)
      .map((entry): ProviderModel | null => {
        const row = asRecord(entry);
        const rawName = asString(row.name);
        const methods = asArray(row.supportedGenerationMethods).filter(
          (value): value is string => typeof value === 'string',
        );
        if (!rawName || (methods.length > 0 && !methods.includes('generateContent'))) return null;
        const id = rawName.replace(/^models\//, '');
        return {
          id,
          name: asString(row.displayName) ?? id,
          ...(asNumber(row.inputTokenLimit) ? { contextLength: asNumber(row.inputTokenLimit) } : {}),
          supportsVision: true,
          supportsTools: true,
        };
      })
      .filter((model): model is ProviderModel => Boolean(model));
  }

  if (provider === 'anthropic') {
    const prefix = base.endsWith('/v1') ? base : joinUrl(base, 'v1');
    const models: ProviderModel[] = [];
    let after: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = `limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ''}`;
      const data = await requestJson(
        http,
        `${prefix}/models?${query}`,
        { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        'Anthropic',
        signal,
      );
      models.push(
        ...asArray(data.data)
          .map((entry): ProviderModel | null => {
            const row = asRecord(entry);
            const id = asString(row.id);
            if (!id) return null;
            return {
              id,
              name: asString(row.display_name) ?? id,
              supportsVision: true,
              supportsTools: true,
            };
          })
          .filter((model): model is ProviderModel => Boolean(model)),
      );
      const lastId = asString(data.last_id);
      if (data.has_more !== true || !lastId) break;
      after = lastId;
    }
    return models;
  }

  const url = joinUrl(openAiBase(base), 'models');
  const data = await requestJson(
    http,
    url,
    apiKey.trim() ? { authorization: `Bearer ${apiKey}` } : {},
    provider === 'openrouter' ? 'OpenRouter' : provider === 'openai' ? 'OpenAI' : 'the endpoint',
    signal,
  );
  return fromOpenAiShape(data, provider === 'openrouter');
}
