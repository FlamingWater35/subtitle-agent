import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import {
  type ChatMessage,
  type ChatRequest,
  type ChatResponse,
  type ProviderAdapter,
  type ProviderConfig,
  type TokenUsage,
  type ToolCall,
} from './types.js';
import { joinUrl, postJson } from './http-json.js';

interface AnthropicBlock {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  source?: { type?: string; media_type?: string; data?: string };
  tool_use_id?: string;
  content?: string | AnthropicBlock[];
  is_error?: boolean;
}

interface AnthropicResponse {
  content?: AnthropicBlock[];
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  error?: { message?: string };
}

export function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) return { mediaType: 'image/png', data: dataUrl };
  return { mediaType: match[1] ?? 'image/png', data: match[2] ?? '' };
}

function imageBlock(dataUrl: string): AnthropicBlock {
  const { mediaType, data } = parseDataUrl(dataUrl);
  return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
}

function toAnthropicMessages(messages: readonly ChatMessage[]): {
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: AnthropicBlock[] }>;
} {
  const system: string[] = [];
  const out: Array<{ role: 'user' | 'assistant'; content: AnthropicBlock[] }> = [];

  const append = (role: 'user' | 'assistant', blocks: AnthropicBlock[]) => {
    if (blocks.length === 0) return;
    const previous = out.at(-1);
    if (previous && previous.role === role) {
      previous.content.push(...blocks);
    } else {
      out.push({ role, content: blocks });
    }
  };

  for (const message of messages) {
    if (message.role === 'system') {
      system.push(
        message.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n'),
      );
      continue;
    }
    if (message.role === 'tool') {
      const content: AnthropicBlock[] = [];
      const text = message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      if (text) content.push({ type: 'text', text });
      for (const part of message.content) {
        if (part.type === 'image') content.push(imageBlock(part.dataUrl));
      }
      append('user', [
        {
          type: 'tool_result',
          tool_use_id: message.toolCallId ?? 'unknown',
          content: content.length === 1 && content[0]?.type === 'text' ? content[0].text : content,
          ...(message.isError ? { is_error: true } : {}),
        },
      ]);
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls?.length) {
      const blocks: AnthropicBlock[] = message.content
        .filter((part) => part.type === 'text' && part.text.trim())
        .map((part) => ({ type: 'text', text: part.type === 'text' ? part.text : '' }));
      for (const call of message.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: call.arguments ?? {},
        });
      }
      append('assistant', blocks);
      continue;
    }
    const blocks: AnthropicBlock[] = message.content.map((part) =>
      part.type === 'text' ? { type: 'text', text: part.text } : imageBlock(part.dataUrl),
    );
    append(message.role as 'user' | 'assistant', blocks);
  }

  return { system: system.join('\n\n'), messages: out };
}

function mapUsage(usage: AnthropicResponse['usage']): TokenUsage {
  const cacheRead = usage?.cache_read_input_tokens ?? 0;
  const cacheCreation = usage?.cache_creation_input_tokens ?? 0;
  // Anthropic reports cache reads/writes outside input_tokens. Fold them in so
  // total input and cache-hit percentages have the same meaning as OpenAI/Gemini.
  const inputTokens = (usage?.input_tokens ?? 0) + cacheRead + cacheCreation;
  const outputTokens = usage?.output_tokens ?? 0;
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: usage?.cache_read_input_tokens,
    totalTokens: inputTokens + outputTokens,
  };
}

export class AnthropicProvider implements ProviderAdapter {
  readonly preset = 'anthropic' as const;
  private readonly config: ProviderConfig;
  private readonly http: HttpClientPort;
  private readonly apiKey: string;

  constructor(config: ProviderConfig, http: HttpClientPort, apiKey: string) {
    this.config = config;
    this.http = http;
    this.apiKey = apiKey;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const url = base.endsWith('/v1') ? `${base}/messages` : joinUrl(base, 'v1/messages');
    const converted = toAnthropicMessages(request.messages);
    const tools = request.tools ?? [];
    const body: Record<string, unknown> = {
      model: this.config.modelId,
      max_tokens: request.maxTokens ?? 4096,
      messages: converted.messages,
      ...(converted.system
        ? {
            system: [
              {
                type: 'text',
                text: converted.system,
                cache_control: { type: 'ephemeral' },
              },
            ],
          }
        : {}),
      temperature: request.temperature ?? 0.2,
      ...(tools.length > 0
        ? {
            tools: tools.map((tool, index) => ({
              name: tool.name,
              description: tool.description,
              input_schema: tool.parameters,
              ...(index === tools.length - 1
                ? { cache_control: { type: 'ephemeral' } }
                : {}),
            })),
          }
        : {}),
      ...(this.config.customParams ?? {}),
    };

    const response = await postJson<AnthropicResponse>(
      this.http,
      url,
      {
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        ...((this.config.customParams?.headers as Record<string, string> | undefined) ?? {}),
      },
      body,
      {
        provider: this.config.name || 'Anthropic',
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

    const blocks = response.data.content ?? [];
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('\n');
    const toolCalls: ToolCall[] = blocks
      .filter((block) => block.type === 'tool_use')
      .map((block, index) => ({
        id: block.id ?? `tool_${index}`,
        name: block.name ?? 'unknown_tool',
        arguments: block.input ?? {},
      }));
    const finish: ChatResponse['finishReason'] =
      response.data.stop_reason === 'tool_use' || toolCalls.length > 0
        ? 'tool_calls'
        : response.data.stop_reason === 'max_tokens'
          ? 'length'
          : response.data.stop_reason === 'refusal'
            ? 'content_filter'
            : 'stop';
    return {
      text,
      toolCalls,
      finishReason: finish,
      usage: mapUsage(response.data.usage),
      raw: response.data,
      latencyMs: response.latencyMs,
    };
  }
}
