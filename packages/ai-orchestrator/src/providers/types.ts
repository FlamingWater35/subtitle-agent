import type { HttpClientPort } from '@subtitle-agent/platform-ports';

export type ProviderPreset = 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'custom';

export interface ProviderCapabilities {
  vision: boolean;
  toolCalling: boolean;
  maxContextTokens: number;
  maxImagesPerTurn: number;
}

export interface ProviderConfig {
  id: string;
  name: string;
  preset: ProviderPreset;
  baseUrl: string;
  /** Reference in the secret store. Never the secret itself. */
  apiKeyRef: string;
  modelId: string;
  capabilities: ProviderCapabilities;
  customParams?: Record<string, unknown>;
}

export interface TextContent {
  type: 'text';
  text: string;
}

export interface ImageContent {
  type: 'image';
  dataUrl: string;
  mimeType: string;
  alt?: string;
}

export type ContentPart = TextContent | ImageContent;

export interface ToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: ContentPart[];
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  meta?: {
    step?: number;
    usage?: TokenUsage;
    compacted?: boolean;
    synthetic?: boolean;
  };
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  totalTokens: number;
  estimatedCostUsd?: number;
}

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  messages: ChatMessage[];
  tools?: ToolSchema[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onTextDelta?: (delta: string) => void;
  /** Reports a failed request before the HTTP layer waits and tries again. */
  onRetry?: (info: ProviderRetryInfo) => void;
}

export interface ProviderRetryInfo {
  /** The 1-based attempt that just failed. */
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  message: string;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error';
  usage: TokenUsage;
  raw?: unknown;
  /** Wall time of the final successful provider request, excluding retry waits. */
  latencyMs?: number;
}

export interface ProviderAdapter {
  readonly preset: ProviderPreset;
  chat(request: ChatRequest): Promise<ChatResponse>;
}

export interface ProviderDeps {
  http: HttpClientPort;
  apiKey: string;
  config: ProviderConfig;
}

export class ProviderError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  readonly provider: string;
  readonly detail?: string;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    options: {
      status?: number;
      retryable?: boolean;
      provider?: string;
      detail?: string;
      retryAfterMs?: number;
    } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.status = options.status ?? 0;
    this.retryable = options.retryable ?? false;
    this.provider = options.provider ?? 'unknown';
    this.detail = options.detail;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export function textMessage(role: ChatRole, text: string): ChatMessage {
  return { role, content: [{ type: 'text', text }] };
}

export function messageText(message: ChatMessage): string {
  return message.content
    .filter((part): part is TextContent => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

export function estimateTokens(text: string): number {
  // Mixed Latin/CJK estimate: 4 Latin chars or 1.6 CJK chars per token.
  let cjk = 0;
  for (const char of text) {
    if (/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(char)) cjk += 1;
  }
  const other = text.length - cjk;
  return Math.ceil(cjk / 1.6 + other / 4);
}

export function estimateMessageTokens(messages: readonly ChatMessage[]): number {
  return messages.reduce((total, message) => {
    const text = estimateTokens(messageText(message));
    const images = message.content.filter((part) => part.type === 'image').length;
    const toolCalls = (message.toolCalls ?? []).reduce(
      (sum, call) => sum + estimateTokens(JSON.stringify(call.arguments ?? {})),
      0,
    );
    return total + text + images * 900 + toolCalls + 8;
  }, 0);
}
