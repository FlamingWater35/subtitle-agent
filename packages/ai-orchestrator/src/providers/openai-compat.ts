import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import {
  type ChatMessage,
  type ChatRequest,
  type ChatResponse,
  type ContentPart,
  type ProviderAdapter,
  type ProviderConfig,
  type ToolCall,
  type TokenUsage,
} from './types.js';
import { joinUrl, openAiBase, postJson } from './http-json.js';
import { withRetry } from './retry.js';

interface OpenAiToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

interface OpenAiMessage {
  role?: string;
  content?: string | Array<{ type?: string; text?: string; image_url?: { url?: string } }>;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

interface OpenAiResponse {
  choices?: Array<{
    message?: OpenAiMessage;
    finish_reason?: string;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  error?: { message?: string };
}

function contentPartToOpenAi(part: ContentPart): Record<string, unknown> | null {
  if (part.type === 'text') return { type: 'text', text: part.text };
  if (part.type === 'image') {
    return { type: 'image_url', image_url: { url: part.dataUrl, detail: 'high' } };
  }
  return null;
}

export function toOpenAiMessages(messages: readonly ChatMessage[]): OpenAiMessage[] {
  const out: OpenAiMessage[] = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      const text = message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      out.push({
        role: 'tool',
        tool_call_id: message.toolCallId ?? 'unknown',
        content: text || '(empty tool result)',
      });
      const images = message.content.filter((part) => part.type === 'image');
      if (images.length > 0) {
        out.push({
          role: 'user',
          content: [
            { type: 'text', text: `Visual result from ${message.toolName ?? 'tool'}:` },
            ...images.map((image) => contentPartToOpenAi(image)!),
          ] as never,
        });
      }
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content: message.content.map((part) => (part.type === 'text' ? part.text : '')).join(''),
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
        })),
      });
      continue;
    }
    if (message.content.every((part) => part.type === 'text')) {
      out.push({
        role: message.role === 'system' ? 'system' : message.role,
        content: message.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'),
      });
    } else {
      out.push({
        role: message.role,
        content: message.content
          .map((part) => contentPartToOpenAi(part))
          .filter((part): part is Record<string, unknown> => part !== null) as never,
      });
    }
  }
  return out;
}

function parseToolCall(call: OpenAiToolCall, index: number): ToolCall {
  let args: unknown = {};
  try {
    args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
  } catch {
    args = { __malformed: call.function?.arguments ?? '' };
  }
  return {
    id: call.id ?? `call_${index}`,
    name: call.function?.name ?? 'unknown_tool',
    arguments: args,
  };
}

export class OpenAiCompatibleProvider implements ProviderAdapter {
  readonly preset = 'openai' as const;
  private readonly config: ProviderConfig;
  private readonly http: HttpClientPort;
  private readonly apiKey: string;

  constructor(config: ProviderConfig, http: HttpClientPort, apiKey: string) {
    this.config = config;
    this.http = http;
    this.apiKey = apiKey;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const url = joinUrl(openAiBase(this.config.baseUrl), 'chat/completions');
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.apiKey}`,
      ...((this.config.customParams?.headers as Record<string, string> | undefined) ?? {}),
    };
    if (this.config.preset === 'openrouter') {
      headers['HTTP-Referer'] = 'https://subtitle-agent.local';
      headers['X-Title'] = 'Subtitle Agent';
    }
    const body: Record<string, unknown> = {
      model: this.config.modelId,
      messages: toOpenAiMessages(request.messages),
      temperature: request.temperature ?? 0.2,
      ...(request.tools && request.tools.length > 0
        ? {
            tools: request.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
            tool_choice: 'auto',
          }
        : {}),
      ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
      ...(this.config.customParams ?? {}),
    };

    const response = await postJson<OpenAiResponse>(
      this.http,
      url,
      headers,
      body,
      {
        provider: this.config.name || 'OpenAI-compatible',
        signal: request.signal,
        timeoutMs: 120_000,
        retry: {
          onRetry: (info) =>
            request.onRetry?.({
              attempt: info.attempt,
              maxAttempts: info.maxAttempts,
              delayMs: info.delayMs,
              message: info.error instanceof Error ? info.error.message : String(info.error),
            }),
        },
      },
    );

    const choice = response.data.choices?.[0];
    if (!choice) {
      throw new Error(`${this.config.name} returned no choices.`);
    }
    const text =
      typeof choice.message?.content === 'string'
        ? choice.message.content
        : Array.isArray(choice.message?.content)
          ? choice.message.content.map((part) => part.text ?? '').join('')
          : '';
    const toolCalls = (choice.message?.tool_calls ?? []).map(parseToolCall);
    const usage = mapUsage(response.data.usage);
    const finish = mapFinish(choice.finish_reason, toolCalls.length > 0);
    return {
      text,
      toolCalls,
      finishReason: finish,
      usage,
      raw: response.data,
      latencyMs: response.latencyMs,
    };
  }
}

function mapUsage(usage: OpenAiResponse['usage']): TokenUsage {
  const inputTokens = usage?.prompt_tokens ?? 0;
  const outputTokens = usage?.completion_tokens ?? 0;
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens,
    totalTokens: usage?.total_tokens ?? inputTokens + outputTokens,
  };
}

function mapFinish(
  reason: string | undefined,
  hasToolCalls: boolean,
): ChatResponse['finishReason'] {
  if (hasToolCalls || reason === 'tool_calls') return 'tool_calls';
  if (reason === 'length') return 'length';
  if (reason === 'content_filter') return 'content_filter';
  return 'stop';
}

/** Fetches OpenRouter's live catalog and keeps only vision-capable models. */
export async function fetchOpenRouterVisionModels(
  http: HttpClientPort,
  baseUrl: string,
  signal?: AbortSignal,
): Promise<Array<{ id: string; name: string; contextLength: number; supportsTools: boolean }>> {
  const response = await http.request(joinUrl(baseUrl, 'models'), { signal, timeoutMs: 30_000 });
  const data = (await response.json()) as {
    data?: Array<{
      id?: string;
      name?: string;
      context_length?: number;
      architecture?: { input_modalities?: string[] };
      supported_parameters?: string[];
    }>;
  };
  return (data.data ?? [])
    .filter((model) => model.architecture?.input_modalities?.includes('image'))
    .map((model) => ({
      id: model.id ?? '',
      name: model.name ?? model.id ?? '',
      contextLength: model.context_length ?? 0,
      supportsTools: (model.supported_parameters ?? []).includes('tools'),
    }))
    .filter((model) => model.id.length > 0);
}

export async function fetchOpenAiModels(
  http: HttpClientPort,
  baseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<Array<{ id: string }>> {
  const response = await http.request(joinUrl(openAiBase(baseUrl), 'models'), {
    headers: { authorization: `Bearer ${apiKey}` },
    signal,
    timeoutMs: 20_000,
  });
  const data = (await response.json()) as { data?: Array<{ id?: string }> };
  return (data.data ?? []).filter((model) => Boolean(model.id)).map((model) => ({ id: model.id! }));
}

export { withRetry };
