import { describe, expect, it, vi } from 'vitest';
import type { HttpClientPort, HttpRequestInit, HttpResponseLike } from '@subtitle-agent/platform-ports';
import { OpenAiCompatibleProvider } from './openai-compat.js';
import { AnthropicProvider } from './anthropic.js';
import { GeminiProvider } from './gemini.js';
import { withRetry } from './retry.js';
import { preflightProvider, createProviderConfig } from './registry.js';
import { listProviderModels } from './models.js';
import { probeProvider } from './probe.js';
import { ProviderError, type ChatMessage } from './types.js';

interface RecordedRequest {
  url: string;
  init: HttpRequestInit;
}

class MockHttp implements HttpClientPort {
  readonly requests: RecordedRequest[] = [];
  constructor(private readonly handler: (request: RecordedRequest, index: number) => HttpResponseLike | Promise<HttpResponseLike>) {}

  async request(url: string, init: HttpRequestInit = {}): Promise<HttpResponseLike> {
    const recorded = { url, init };
    this.requests.push(recorded);
    return this.handler(recorded, this.requests.length - 1);
  }
}

function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}): HttpResponseLike {
  const text = JSON.stringify(data);
  return {
    status,
    headers,
    body: null,
    text: async () => text,
    json: async <T = unknown>() => data as T,
  };
}

const openAiConfig = createProviderConfig('openai', {
  name: 'Test OpenAI',
  baseUrl: 'https://example.test/v1',
  modelId: 'gpt-test',
});

const userMessage: ChatMessage = { role: 'user', content: [{ type: 'text', text: 'Hello' }] };

describe('OpenAI-compatible adapter', () => {
  it('sends tools, images, and provider headers; parses tool calls', async () => {
    const http = new MockHttp(() =>
      jsonResponse({
        choices: [
          {
            message: {
              content: 'Thinking',
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: 'query_subtitles', arguments: '{"limit":5}' } },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 4,
          total_tokens: 14,
          prompt_tokens_details: { cached_tokens: 4 },
        },
      }),
    );
    const provider = new OpenAiCompatibleProvider(openAiConfig, http, 'secret');
    const response = await provider.chat({
      messages: [
        userMessage,
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look' },
            { type: 'image', dataUrl: 'data:image/png;base64,abc', mimeType: 'image/png' },
          ],
        },
      ],
      tools: [
        {
          name: 'query_subtitles',
          description: 'Query',
          parameters: { type: 'object', properties: {} },
        },
      ],
    });
    expect(http.requests[0]?.url).toBe('https://example.test/v1/chat/completions');
    expect(http.requests[0]?.init.headers?.authorization).toBe('Bearer secret');
    const body = JSON.parse(String(http.requests[0]?.init.body));
    expect(body.model).toBe('gpt-test');
    expect(body.tools[0].function.name).toBe('query_subtitles');
    expect(JSON.stringify(body.messages)).toContain('image_url');
    expect(response.toolCalls[0]).toMatchObject({ id: 'call_1', name: 'query_subtitles', arguments: { limit: 5 } });
    expect(response.finishReason).toBe('tool_calls');
    expect(response.usage.totalTokens).toBe(14);
    expect(response.usage.cachedInputTokens).toBe(4);
    expect(response.latencyMs).toBeGreaterThanOrEqual(1);
  });

  it('converts tool messages with images into a follow-up user turn', async () => {
    const http = new MockHttp(() => jsonResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
    const provider = new OpenAiCompatibleProvider(openAiConfig, http, 'secret');
    await provider.chat({
      messages: [
        userMessage,
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'Checking' }],
          toolCalls: [{ id: 'call_1', name: 'inspect_frame', arguments: { timestamp_ms: 1000 } }],
        },
        {
          role: 'tool',
          toolCallId: 'call_1',
          toolName: 'inspect_frame',
          content: [
            { type: 'text', text: 'Frame' },
            { type: 'image', dataUrl: 'data:image/png;base64,abc', mimeType: 'image/png' },
          ],
        },
      ],
    });
    const body = JSON.parse(String(http.requests[0]?.init.body));
    expect(body.messages.some((message: { role: string }) => message.role === 'tool')).toBe(true);
    expect(body.messages.at(-1).role).toBe('user');
    expect(JSON.stringify(body.messages.at(-1))).toContain('image_url');
  });

  it('maps authentication failures without retrying', async () => {
    const http = new MockHttp(() => jsonResponse({ error: { message: 'bad key' } }, 401));
    const provider = new OpenAiCompatibleProvider(openAiConfig, http, 'bad');
    await expect(provider.chat({ messages: [userMessage] })).rejects.toMatchObject({
      name: 'ProviderError',
      status: 401,
      retryable: false,
    });
    expect(http.requests).toHaveLength(1);
  });
});

describe('Anthropic adapter', () => {
  it('builds Messages API blocks and parses tool_use', async () => {
    const http = new MockHttp(() =>
      jsonResponse({
        content: [
          { type: 'text', text: 'I will look.' },
          { type: 'tool_use', id: 'tu_1', name: 'query_subtitles', input: { limit: 2 } },
        ],
        stop_reason: 'tool_use',
        usage: {
          input_tokens: 20,
          output_tokens: 8,
          cache_read_input_tokens: 30,
          cache_creation_input_tokens: 10,
        },
      }),
    );
    const config = createProviderConfig('anthropic', { baseUrl: 'https://api.anthropic.test', modelId: 'claude-test' });
    const provider = new AnthropicProvider(config, http, 'key');
    const response = await provider.chat({
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'System rules' }] },
        userMessage,
      ],
      tools: [{ name: 'query_subtitles', description: 'Query', parameters: { type: 'object' } }],
    });
    expect(http.requests[0]?.url).toBe('https://api.anthropic.test/v1/messages');
    expect(http.requests[0]?.init.headers?.['x-api-key']).toBe('key');
    const body = JSON.parse(String(http.requests[0]?.init.body));
    expect(body.system).toEqual([
      { type: 'text', text: 'System rules', cache_control: { type: 'ephemeral' } },
    ]);
    expect(body.tools[0].input_schema).toBeDefined();
    expect(body.tools[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(response.toolCalls[0]).toMatchObject({ id: 'tu_1', name: 'query_subtitles', arguments: { limit: 2 } });
    expect(response.usage.inputTokens).toBe(60);
    expect(response.usage.cachedInputTokens).toBe(30);
    expect(response.usage.totalTokens).toBe(68);
  });

  it('converts image data URLs into base64 source blocks', async () => {
    const http = new MockHttp(() => jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const config = createProviderConfig('anthropic', { baseUrl: 'https://api.anthropic.test' });
    const provider = new AnthropicProvider(config, http, 'key');
    await provider.chat({
      messages: [
        {
          role: 'user',
          content: [{ type: 'image', dataUrl: 'data:image/jpeg;base64,QUJD', mimeType: 'image/jpeg' }],
        },
      ],
    });
    const body = JSON.parse(String(http.requests[0]?.init.body));
    expect(body.messages[0].content[0].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: 'QUJD' });
  });
});

describe('Gemini adapter', () => {
  it('uses generateContent with function declarations and parses calls', async () => {
    const http = new MockHttp(() =>
      jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: 'Looking.' },
                { functionCall: { name: 'query_subtitles', args: { limit: 3 }, id: 'g_1' } },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 10, totalTokenCount: 40 },
      }),
    );
    const config = createProviderConfig('gemini', { baseUrl: 'https://gemini.test', modelId: 'gemini-test' });
    const provider = new GeminiProvider(config, http, 'key');
    const response = await provider.chat({
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'Rules' }] },
        userMessage,
      ],
      tools: [{ name: 'query_subtitles', description: 'Query', parameters: { type: 'object' } }],
    });
    expect(http.requests[0]?.url).toContain('/v1beta/models/gemini-test:generateContent');
    const body = JSON.parse(String(http.requests[0]?.init.body));
    expect(body.systemInstruction.parts[0].text).toBe('Rules');
    expect(body.tools[0].functionDeclarations[0].name).toBe('query_subtitles');
    expect(response.toolCalls[0]).toMatchObject({ id: 'g_1', name: 'query_subtitles', arguments: { limit: 3 } });
    expect(response.usage.totalTokens).toBe(40);
  });
});

describe('retry policy', () => {
  it('retries retryable errors with backoff and returns the result', async () => {
    let attempt = 0;
    const sleep = vi.fn(async () => undefined);
    const reports: Array<{ attempt: number; maxAttempts: number; delayMs: number }> = [];
    const result = await withRetry(
      async () => {
        attempt += 1;
        if (attempt < 3) throw new ProviderError('temporary', { status: 503, retryable: true });
        return 'ok';
      },
      {
        sleep,
        random: () => 0.5,
        attempts: 4,
        onRetry: ({ attempt: failedAttempt, maxAttempts, delayMs }) =>
          reports.push({ attempt: failedAttempt, maxAttempts, delayMs }),
      },
    );
    expect(result).toBe('ok');
    expect(attempt).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(reports).toEqual([
      { attempt: 1, maxAttempts: 4, delayMs: 600 },
      { attempt: 2, maxAttempts: 4, delayMs: 1200 },
    ]);
  });

  it('honors Retry-After and reports it through every adapter', async () => {
    const cases = [
      {
        name: 'OpenAI',
        create: (http: HttpClientPort) => new OpenAiCompatibleProvider(openAiConfig, http, 'key'),
      },
      {
        name: 'Anthropic',
        create: (http: HttpClientPort) =>
          new AnthropicProvider(
            createProviderConfig('anthropic', {
              baseUrl: 'https://api.anthropic.test',
              modelId: 'claude-test',
            }),
            http,
            'key',
          ),
      },
      {
        name: 'Gemini',
        create: (http: HttpClientPort) =>
          new GeminiProvider(
            createProviderConfig('gemini', {
              baseUrl: 'https://gemini.test',
              modelId: 'gemini-test',
            }),
            http,
            'key',
          ),
      },
    ];

    for (const testCase of cases) {
      const http = new MockHttp(() =>
        jsonResponse({ error: { message: 'busy' } }, 429, { 'retry-after': '0' }),
      );
      const reports: Array<{ attempt: number; maxAttempts: number; delayMs: number }> = [];
      await expect(
        testCase.create(http).chat({
          messages: [userMessage],
          onRetry: ({ attempt, maxAttempts, delayMs }) =>
            reports.push({ attempt, maxAttempts, delayMs }),
        }),
      ).rejects.toMatchObject({ status: 429 });
      expect(http.requests, testCase.name).toHaveLength(4);
      expect(reports, testCase.name).toEqual([
        { attempt: 1, maxAttempts: 4, delayMs: 0 },
        { attempt: 2, maxAttempts: 4, delayMs: 0 },
        { attempt: 3, maxAttempts: 4, delayMs: 0 },
      ]);
    }
  });

  it('does not retry auth errors or aborts', async () => {
    let attempt = 0;
    await expect(
      withRetry(
        async () => {
          attempt += 1;
          throw new ProviderError('auth', { status: 401, retryable: false });
        },
        { sleep: async () => undefined },
      ),
    ).rejects.toThrow('auth');
    expect(attempt).toBe(1);

    const controller = new AbortController();
    controller.abort();
    await expect(
      withRetry(async () => 'never', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('provider preflight', () => {
  it('rejects text-only models and missing keys', () => {
    const config = createProviderConfig('custom', {
      modelId: 'text-model',
      capabilities: { vision: false, toolCalling: true, maxContextTokens: 32_000, maxImagesPerTurn: 0 },
    });
    expect(preflightProvider(config, true).ok).toBe(false);
    expect(preflightProvider(config, true).reason).toContain('text-only');

    const openai = createProviderConfig('openai', { baseUrl: 'https://example.test', modelId: 'x' });
    expect(preflightProvider(openai, false).reason).toContain('API key');
    expect(preflightProvider(openai, true).ok).toBe(true);
  });
});

describe('provider model catalog', () => {
  it('starts without a bundled model id', () => {
    expect(createProviderConfig('openai').modelId).toBe('');
    expect(createProviderConfig('gemini').modelId).toBe('');
  });

  it('lists OpenAI-compatible models from the configured base URL', async () => {
    const http = new MockHttp(() =>
      jsonResponse({ data: [{ id: 'gpt-a' }, { id: 'gpt-b' }] }),
    );
    const config = createProviderConfig('openai', { baseUrl: 'https://example.test/v1' });
    const models = await listProviderModels(config, http, 'secret');

    expect(http.requests[0]?.url).toBe('https://example.test/v1/models');
    expect(http.requests[0]?.init.headers?.authorization).toBe('Bearer secret');
    expect(models.map((model) => model.id)).toEqual(['gpt-a', 'gpt-b']);
  });

  it('keeps OpenRouter modality and tool metadata', async () => {
    const http = new MockHttp(() =>
      jsonResponse({
        data: [
          {
            id: 'vision/model',
            name: 'Vision Model',
            context_length: 200_000,
            architecture: { input_modalities: ['text', 'image'] },
            supported_parameters: ['tools'],
          },
          {
            id: 'text/model',
            architecture: { input_modalities: ['text'] },
            supported_parameters: [],
          },
        ],
      }),
    );
    const config = createProviderConfig('openrouter', { baseUrl: 'https://openrouter.test/api/v1' });
    const models = await listProviderModels(config, http, 'secret');

    expect(models[0]).toMatchObject({
      id: 'vision/model',
      supportsVision: true,
      supportsTools: true,
      contextLength: 200_000,
    });
    expect(models[1]).toMatchObject({ id: 'text/model', supportsVision: false, supportsTools: false });
  });

  it('lists Anthropic models with the Messages API headers', async () => {
    const http = new MockHttp(() =>
      jsonResponse({ data: [{ id: 'claude-test', display_name: 'Claude Test' }] }),
    );
    const config = createProviderConfig('anthropic', { baseUrl: 'https://api.anthropic.test' });
    const models = await listProviderModels(config, http, 'key');

    expect(http.requests[0]?.url).toContain('https://api.anthropic.test/v1/models?');
    expect(http.requests[0]?.init.headers?.['x-api-key']).toBe('key');
    expect(models[0]).toMatchObject({ id: 'claude-test', name: 'Claude Test', supportsVision: true });
  });

  it('lists Gemini models and strips the models/ prefix', async () => {
    const http = new MockHttp(() =>
      jsonResponse({
        models: [
          {
            name: 'models/gemini-test',
            displayName: 'Gemini Test',
            inputTokenLimit: 1_000_000,
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/embedding-test',
            supportedGenerationMethods: ['embedContent'],
          },
        ],
      }),
    );
    const config = createProviderConfig('gemini', { baseUrl: 'https://gemini.test' });
    const models = await listProviderModels(config, http, 'key');

    expect(http.requests[0]?.url).toContain('/v1beta/models?key=key');
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ id: 'gemini-test', name: 'Gemini Test', contextLength: 1_000_000 });
  });

  it('surfaces provider errors with their status', async () => {
    const http = new MockHttp(() => jsonResponse({ error: { message: 'bad key' } }, 401));
    const config = createProviderConfig('openai', { baseUrl: 'https://example.test/v1' });

    await expect(listProviderModels(config, http, 'bad')).rejects.toMatchObject({
      name: 'ProviderError',
      status: 401,
    });
  });
});

describe('provider capability probe', () => {
  it('reports vision success without pretending tool calling passed', async () => {
    const http = new MockHttp(() =>
      jsonResponse({ choices: [{ message: { content: 'Yellow' }, finish_reason: 'stop' }] }),
    );
    const config = createProviderConfig('openai', {
      baseUrl: 'https://example.test/v1',
      modelId: 'probe-test',
    });
    const result = await probeProvider(config, http, 'secret');

    expect(result).toMatchObject({ ok: false, vision: true, toolCalling: false });
    expect(result.message).toContain('no tool call');
  });

  it('passes when the model calls the ping tool', async () => {
    const http = new MockHttp(() =>
      jsonResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: 'ping', arguments: '{"value":1}' } },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    );
    const config = createProviderConfig('openai', {
      baseUrl: 'https://example.test/v1',
      modelId: 'probe-test',
    });
    const result = await probeProvider(config, http, 'secret');

    expect(result).toMatchObject({ ok: true, vision: true, toolCalling: true });
  });

  it('gives reasoning models room to finish the tool call', async () => {
    const http = new MockHttp(() =>
      jsonResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: 'ping', arguments: '{"value":1}' } },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    );
    const config = createProviderConfig('openrouter', {
      baseUrl: 'https://openrouter.ai/api/v1',
      modelId: 'reasoning-test',
    });
    await probeProvider(config, http, 'secret');

    const body = JSON.parse(String(http.requests[0]?.init.body)) as { max_tokens: number };
    expect(body.max_tokens).toBeGreaterThanOrEqual(512);
  });
});
