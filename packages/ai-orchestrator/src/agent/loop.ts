import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import {
  type ChatMessage,
  type ProviderConfig,
  type TokenUsage,
  type ToolCall,
  ProviderError,
  estimateMessageTokens,
  estimateTokens,
  messageText,
  textMessage,
} from '../providers/types.js';
import { createProviderAdapter, estimateCostUsd } from '../providers/registry.js';
import type { AgentToolContext, AgentToolDefinition, ToolExecutionResult } from './tools.js';
import { getToolSchemas, findTool, formatToolPreview, toToolSchema } from './tools.js';
import { compactMessages, estimateContextBudget } from './compactor.js';

export type AgentRunStatus =
  | 'completed'
  | 'aborted'
  | 'max_steps'
  | 'needs_approval'
  | 'content_filter'
  | 'error';

export interface AgentToolEvent {
  callId: string;
  name: string;
  arguments: unknown;
  preview: string;
  status: 'running' | 'ok' | 'error' | 'approval' | 'rejected';
  content?: string;
  images?: number;
  imagePreviews?: Array<{ dataUrl: string; alt: string }>;
  meta?: Record<string, unknown>;
  durationMs?: number;
}

export type AgentRunEvent =
  | {
      type: 'run_started';
      provider: string;
      model: string;
      tools: string[];
      /** null means the user disabled the step run guard. */
      maxSteps: number | null;
    }
  | { type: 'assistant'; message: ChatMessage; step: number }
  | { type: 'tool_started'; tool: AgentToolEvent }
  | { type: 'tool_finished'; tool: AgentToolEvent }
  | { type: 'compaction'; beforeTokens: number; afterTokens: number; removedImages: number }
  | {
      type: 'retry';
      attempt: number;
      maxAttempts: number;
      delayMs: number;
      message: string;
    }
  | {
      type: 'usage';
      usage: TokenUsage;
      cumulative: TokenUsage;
      /** Time spent in the successful model request(s); retry waits are excluded. */
      requestMs: number;
      tokensPerSecond: number | null;
    }
  | { type: 'approval_required'; reason: string; tool: AgentToolEvent }
  | {
      type: 'run_finished';
      status: AgentRunStatus;
      finalText: string;
      steps: number;
      usage: TokenUsage;
      messages: ChatMessage[];
    }
  | { type: 'error'; message: string; status: number; retryable: boolean };

export interface AgentRunInput {
  provider: ProviderConfig;
  apiKey: string;
  http: HttpClientPort;
  systemPrompt: string;
  messages: ChatMessage[];
  tools: AgentToolDefinition<any>[];
  toolContext: AgentToolContext;
  /** Omit for the default guard (150 steps); pass null to disable the step guard. */
  maxSteps?: number | null;
  maxTokens?: number;
  temperature?: number;
  allowDestructive?: boolean;
  signal?: AbortSignal;
  onEvent?: (event: AgentRunEvent) => void;
}

export interface AgentRunResult {
  status: AgentRunStatus;
  finalText: string;
  messages: ChatMessage[];
  usage: TokenUsage;
  steps: number;
  toolEvents: AgentToolEvent[];
}

function zeroUsage(): TokenUsage {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}

function addUsage(total: TokenUsage, usage: TokenUsage, config: ProviderConfig): TokenUsage {
  const next: TokenUsage = {
    inputTokens: total.inputTokens + usage.inputTokens,
    outputTokens: total.outputTokens + usage.outputTokens,
    ...(total.cachedInputTokens !== undefined || usage.cachedInputTokens !== undefined
      ? {
          cachedInputTokens:
            (total.cachedInputTokens ?? 0) + (usage.cachedInputTokens ?? 0),
        }
      : {}),
    totalTokens: total.totalTokens + usage.totalTokens,
  };
  next.estimatedCostUsd = estimateCostUsd(config, next.inputTokens, next.outputTokens);
  return next;
}

function toolErrorMessage(name: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `Tool ${name} failed: ${message}. Correct the arguments and try again (max 3 attempts).`;
}

function ensureImageBudget(messages: ChatMessage[], cap: number): ChatMessage[] {
  let images = 0;
  const next = [...messages];
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const message = next[index]!;
    if (!message.content.some((part) => part.type === 'image')) continue;
    const imageCount = message.content.filter((part) => part.type === 'image').length;
    if (images + imageCount <= cap) {
      images += imageCount;
      continue;
    }
    next[index] = {
      ...message,
      content: message.content.map((part) =>
        part.type === 'image'
          ? { type: 'text' as const, text: '[image dropped: provider image limit reached]' }
          : part,
      ),
    };
  }
  return next;
}

/**
 * The agent loop is a small explicit state machine:
 * call model -> validate calls -> execute tools -> append results -> repeat.
 * It never mutates the project; every write goes through AgentToolContext callbacks.
 */
export async function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  const emit = (event: AgentRunEvent) => input.onEvent?.(event);
  const maxSteps =
    input.maxSteps === null ? null : Math.max(1, Math.min(300, input.maxSteps ?? 150));
  const toolContext: AgentToolContext = { ...input.toolContext, allowDestructive: input.allowDestructive ?? false };
  const tools = input.tools;
  const schemas = tools.map(toToolSchema);
  const allToolsJson = JSON.stringify(schemas);
  const provider = createProviderAdapter(input.provider, input.http, input.apiKey);
  const budget = estimateContextBudget(
    input.provider.capabilities.maxContextTokens,
    input.systemPrompt,
    allToolsJson,
  );
  let messages: ChatMessage[] = [
    textMessage('system', input.systemPrompt),
    ...input.messages,
  ];
  let cumulative = zeroUsage();
  let steps = 0;
  const toolEvents: AgentToolEvent[] = [];
  let finalText = '';
  const consecutiveErrors = new Map<string, number>();

  emit({
    type: 'run_started',
    provider: input.provider.name,
    model: input.provider.modelId,
    tools: tools.map((tool) => tool.name),
    maxSteps,
  });

  const finish = (status: AgentRunStatus, text: string): AgentRunResult => {
    emit({ type: 'run_finished', status, finalText: text, steps, usage: cumulative, messages });
    return { status, finalText: text, messages, usage: cumulative, steps, toolEvents };
  };

  try {
    while (maxSteps === null || steps < maxSteps) {
      if (input.signal?.aborted) return finish('aborted', 'Run stopped by the user.');
      steps += 1;

      if (estimateMessageTokens(messages) > budget) {
        const compacted = compactMessages(messages, {
          maxTokens: budget,
          keepRecentMessages: 6,
          keepRecentImages: 2,
        });
        if (compacted.compacted) {
          messages = compacted.messages;
          emit({
            type: 'compaction',
            beforeTokens: compacted.beforeTokens,
            afterTokens: compacted.afterTokens,
            removedImages: compacted.removedImages,
          });
        }
      }

      if (input.provider.capabilities.maxImagesPerTurn > 0) {
        messages = ensureImageBudget(messages, input.provider.capabilities.maxImagesPerTurn);
      }

      const requestStarted = Date.now();
      const response = await provider.chat({
        messages,
        tools: schemas,
        temperature: input.temperature ?? 0.2,
        maxTokens: input.maxTokens,
        signal: input.signal,
        onRetry: (info) =>
          emit({
            type: 'retry',
            attempt: info.attempt,
            maxAttempts: info.maxAttempts,
            delayMs: info.delayMs,
            message: info.message,
          }),
      });
      const requestMs = Math.max(1, response.latencyMs ?? Date.now() - requestStarted);
      const tokensPerSecond =
        response.usage.outputTokens > 0 ? response.usage.outputTokens / (requestMs / 1000) : null;

      if (input.signal?.aborted) return finish('aborted', 'Run stopped by the user.');

      cumulative = addUsage(cumulative, response.usage, input.provider);
      emit({ type: 'usage', usage: response.usage, cumulative, requestMs, tokensPerSecond });

      const assistant: ChatMessage = {
        role: 'assistant',
        content: response.text ? [{ type: 'text', text: response.text }] : [],
        ...(response.toolCalls.length > 0 ? { toolCalls: response.toolCalls } : {}),
        meta: { step: steps, usage: response.usage },
      };
      messages.push(assistant);
      emit({ type: 'assistant', message: assistant, step: steps });

      if (response.finishReason === 'content_filter') {
        return finish('content_filter', response.text || 'The model refused this request.');
      }
      if (response.toolCalls.length === 0) {
        finalText = response.text;
        return finish('completed', finalText);
      }

      for (const call of response.toolCalls) {
        if (input.signal?.aborted) return finish('aborted', 'Run stopped by the user.');
        const event: AgentToolEvent = {
          callId: call.id,
          name: call.name,
          arguments: call.arguments,
          preview: formatToolPreview(call.name, call.arguments),
          status: 'running',
        };
        emit({ type: 'tool_started', tool: event });

        const tool = findTool(call.name, toolContext.mode, toolContext.sourceCount > 0) ?? tools.find((candidate) => candidate.name === call.name);
        if (!tool) {
          const content = `Unknown tool "${call.name}". Available tools: ${tools.map((candidate) => candidate.name).join(', ')}.`;
          const failed: AgentToolEvent = { ...event, status: 'error', content, durationMs: 0 };
          toolEvents.push(failed);
          messages.push({
            role: 'tool',
            content: [{ type: 'text', text: content }],
            toolCallId: call.id,
            toolName: call.name,
            isError: true,
          });
          emit({ type: 'tool_finished', tool: failed });
          continue;
        }

        const started = Date.now();
        let result: ToolExecutionResult;
        try {
          const parsed = tool.schema.safeParse(call.arguments ?? {});
          if (!parsed.success) {
            result = {
              content: `Invalid arguments for ${call.name}:\n${parsed.error.issues
                .slice(0, 8)
                .map((issue) => `- ${issue.path.join('.') || '(root)'}: ${issue.message}`)
                .join('\n')}`,
              isError: true,
            };
          } else {
            result = await tool.execute(parsed.data, toolContext);
          }
        } catch (error) {
          result = { content: toolErrorMessage(call.name, error), isError: true };
        }

        const durationMs = Date.now() - started;
        const contentParts = [{ type: 'text' as const, text: result.content }];
        const toolMessage: ChatMessage = {
          role: 'tool',
          content: [...contentParts, ...(result.images ?? [])],
          toolCallId: call.id,
          toolName: call.name,
          isError: result.isError ?? false,
        };
        messages.push(toolMessage);

        const finished: AgentToolEvent = {
          ...event,
          status: result.requiresApproval ? 'approval' : result.isError ? 'error' : 'ok',
          content: result.content,
          images: result.images?.length ?? 0,
          imagePreviews: result.images?.map((image) => ({
            dataUrl: image.dataUrl,
            alt: image.alt ?? 'Tool image',
          })),
          meta: result.meta,
          durationMs,
        };
        toolEvents.push(finished);
        emit({ type: 'tool_finished', tool: finished });

        if (result.requiresApproval) {
          emit({
            type: 'approval_required',
            reason: result.content,
            tool: finished,
          });
          return finish('needs_approval', result.content);
        }

        if (result.isError) {
          const errors = (consecutiveErrors.get(call.name) ?? 0) + 1;
          consecutiveErrors.set(call.name, errors);
          if (errors >= 3) {
            return finish('error', `Tool ${call.name} failed three times. Stopping to avoid a loop.`);
          }
        } else {
          consecutiveErrors.delete(call.name);
        }
      }
    }
    finalText = 'Step limit reached. Review the changes and continue if needed.';
    return finish('max_steps', finalText);
  } catch (error) {
    if (input.signal?.aborted) return finish('aborted', 'Run stopped by the user.');
    const providerError = error instanceof ProviderError ? error : null;
    const message = error instanceof Error ? error.message : String(error);
    emit({
      type: 'error',
      message,
      status: providerError?.status ?? 0,
      retryable: providerError?.retryable ?? false,
    });
    return finish('error', message);
  }
}

export function getToolSchemaPreview(mode: AgentToolContext['mode'], hasSources: boolean): string {
  return getToolSchemas(mode, hasSources)
    .map((schema) => `${schema.name}: ${schema.description.split('.')[0]}`)
    .join('\n');
}

export function countImages(messages: readonly ChatMessage[]): number {
  return messages.reduce(
    (sum, message) => sum + message.content.filter((part) => part.type === 'image').length,
    0,
  );
}

export function latestUserText(messages: readonly ChatMessage[]): string {
  const reversed = [...messages].reverse();
  const user = reversed.find((message) => message.role === 'user');
  return user ? messageText(user) : '';
}

export function estimateRunCost(config: ProviderConfig, messages: ChatMessage[]): number {
  return estimateTokens(messageText(messages.at(-1) ?? { role: 'user', content: [] })) > 0
    ? estimateCostUsd(config, estimateMessageTokens(messages), 0) ?? 0
    : 0;
}
