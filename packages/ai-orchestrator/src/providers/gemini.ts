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
import { parseDataUrl } from './anthropic.js';

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  functionCall?: { name?: string; args?: unknown; id?: string };
  functionResponse?: { name?: string; response?: unknown; id?: string };
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[]; role?: string };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
    cachedContentTokenCount?: number;
  };
  error?: { message?: string };
}

function toGeminiContents(messages: readonly ChatMessage[]): {
  system: string;
  contents: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }>;
} {
  const system: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> = [];
  const append = (role: 'user' | 'model', parts: GeminiPart[]) => {
    if (parts.length === 0) return;
    const previous = contents.at(-1);
    if (previous && previous.role === role) previous.parts.push(...parts);
    else contents.push({ role, parts });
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
      const parts: GeminiPart[] = [];
      const text = message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      parts.push({
        functionResponse: {
          name: message.toolName ?? 'tool',
          response: { result: text || '(empty)' },
          ...(message.toolCallId ? { id: message.toolCallId } : {}),
        },
      });
      for (const part of message.content) {
        if (part.type === 'image') {
          const parsed = parseDataUrl(part.dataUrl);
          parts.push({ inlineData: { mimeType: parsed.mediaType, data: parsed.data } });
        }
      }
      append('user', parts);
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls?.length) {
      const parts: GeminiPart[] = message.content
        .filter((part) => part.type === 'text' && part.text.trim())
        .map((part) => ({ text: part.type === 'text' ? part.text : '' }));
      for (const call of message.toolCalls) {
        parts.push({
          functionCall: { name: call.name, args: call.arguments ?? {}, id: call.id },
        });
      }
      append('model', parts);
      continue;
    }
    const parts: GeminiPart[] = message.content.map((part) => {
      if (part.type === 'text') return { text: part.text };
      const parsed = parseDataUrl(part.dataUrl);
      return { inlineData: { mimeType: parsed.mediaType, data: parsed.data } };
    });
    append(message.role === 'assistant' ? 'model' : 'user', parts);
  }

  return { system: system.join('\n\n'), contents };
}

function mapUsage(usage: GeminiResponse['usageMetadata']): TokenUsage {
  const inputTokens = usage?.promptTokenCount ?? 0;
  const outputTokens = usage?.candidatesTokenCount ?? 0;
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: usage?.cachedContentTokenCount,
    totalTokens: usage?.totalTokenCount ?? inputTokens + outputTokens,
  };
}

export class GeminiProvider implements ProviderAdapter {
  readonly preset = 'gemini' as const;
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
    const prefix = base.endsWith('/v1beta') ? base : joinUrl(base, 'v1beta');
    const url = `${prefix}/models/${encodeURIComponent(this.config.modelId)}:generateContent`;
    const converted = toGeminiContents(request.messages);
    const body: Record<string, unknown> = {
      contents: converted.contents,
      ...(converted.system ? { systemInstruction: { parts: [{ text: converted.system }] } } : {}),
      generationConfig: {
        temperature: request.temperature ?? 0.2,
        ...(request.maxTokens ? { maxOutputTokens: request.maxTokens } : {}),
      },
      ...(request.tools && request.tools.length > 0
        ? {
            tools: [
              {
                functionDeclarations: request.tools.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.parameters,
                })),
              },
            ],
          }
        : {}),
      ...(this.config.customParams ?? {}),
    };

    const response = await postJson<GeminiResponse>(
      this.http,
      url,
      {
        'x-goog-api-key': this.apiKey,
        ...((this.config.customParams?.headers as Record<string, string> | undefined) ?? {}),
      },
      body,
      {
        provider: this.config.name || 'Gemini',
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

    const candidate = response.data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const text = parts
      .filter((part) => typeof part.text === 'string')
      .map((part) => part.text ?? '')
      .join('');
    const toolCalls: ToolCall[] = parts
      .filter((part) => part.functionCall?.name)
      .map((part, index) => ({
        id: part.functionCall?.id ?? `gemini_${index}`,
        name: part.functionCall?.name ?? 'unknown_tool',
        arguments: part.functionCall?.args ?? {},
      }));
    const finish: ChatResponse['finishReason'] =
      toolCalls.length > 0
        ? 'tool_calls'
        : candidate?.finishReason === 'MAX_TOKENS'
          ? 'length'
          : candidate?.finishReason === 'SAFETY' || candidate?.finishReason === 'BLOCKLIST'
            ? 'content_filter'
            : 'stop';
    return {
      text,
      toolCalls,
      finishReason: finish,
      usage: mapUsage(response.data.usageMetadata),
      raw: response.data,
      latencyMs: response.latencyMs,
    };
  }
}
