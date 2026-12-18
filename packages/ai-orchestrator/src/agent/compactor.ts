import type { ChatMessage, ContentPart } from '../providers/types.js';
import { estimateMessageTokens, estimateTokens, messageText } from '../providers/types.js';

export interface CompactionOptions {
  maxTokens: number;
  keepRecentMessages?: number;
  /** Images in the last N messages survive so the model can still see the current frame. */
  keepRecentImages?: number;
}

export interface CompactionResult {
  messages: ChatMessage[];
  beforeTokens: number;
  afterTokens: number;
  removedImages: number;
  summarizedMessages: number;
  compacted: boolean;
}

const OMITTED = '[older tool output omitted to save context]';

function stripImages(part: ContentPart): ContentPart {
  if (part.type !== 'image') return part;
  return { type: 'text', text: '[earlier frame image removed to save context]' };
}

function summarizeToolMessage(message: ChatMessage): ChatMessage {
  const text = messageText(message);
  const summary =
    text.length > 400
      ? `${OMITTED} ${text.slice(0, 320).replace(/\s+/g, ' ')}…`
      : text || OMITTED;
  return {
    ...message,
    content: [{ type: 'text', text: summary }],
    meta: { ...message.meta, compacted: true },
  };
}

/**
 * Rolling context compaction. It keeps the system prompt, the latest user turn, and the
 * most recent tool exchange intact, while replacing older images and long tool payloads
 * with summaries. Tool-call/result ids are never broken.
 */
export function compactMessages(
  messages: readonly ChatMessage[],
  options: CompactionOptions,
): CompactionResult {
  const beforeTokens = estimateMessageTokens(messages);
  if (beforeTokens <= options.maxTokens || messages.length < 4) {
    return {
      messages: [...messages],
      beforeTokens,
      afterTokens: beforeTokens,
      removedImages: 0,
      summarizedMessages: 0,
      compacted: false,
    };
  }

  const keepRecent = Math.max(3, options.keepRecentMessages ?? 6);
  const keepRecentImages = Math.max(0, options.keepRecentImages ?? 2);
  const cutoff = Math.max(0, messages.length - keepRecent);
  const imageCutoff = Math.max(0, messages.length - keepRecentImages);
  let removedImages = 0;
  let summarizedMessages = 0;
  let next: ChatMessage[] = messages.map((message, index) => {
    const isOld = index < cutoff;
    const content = message.content.map((part, partIndex) => {
      if (part.type === 'image' && index < imageCutoff) {
        removedImages += 1;
        return stripImages(part);
      }
      if (isOld && part.type === 'text' && part.text.length > 700) {
        return { type: 'text' as const, text: `${part.text.slice(0, 500)}… [truncated]` };
      }
      return part;
    });
    let result: ChatMessage = { ...message, content };
    if (isOld && (message.role === 'tool' || (message.role === 'assistant' && message.toolCalls?.length))) {
      summarizedMessages += 1;
      result = summarizeToolMessage(result);
    }
    if (isOld && message.role === 'user' && messageText(message).length > 1_200) {
      summarizedMessages += 1;
      result = {
        ...result,
        content: [{ type: 'text', text: `${messageText(message).slice(0, 900)}… [truncated]` }],
      };
    }
    return result;
  });

  let afterTokens = estimateMessageTokens(next);
  if (afterTokens > options.maxTokens) {
    const system = next.filter((message) => message.role === 'system');
    const latestUserIndex = [...next].map((message) => message.role).lastIndexOf('user');
    const latestUser = latestUserIndex >= 0 ? next[latestUserIndex] : undefined;
    const recent = next.slice(-Math.min(4, next.length));
    const merged: ChatMessage[] = [...system];
    if (latestUser && !recent.includes(latestUser)) merged.push(latestUser);
    for (const message of recent) {
      if (!merged.includes(message)) merged.push(message);
    }
    next = merged.length > 0 ? merged : next;
    afterTokens = estimateMessageTokens(next);
  }

  return {
    messages: next,
    beforeTokens,
    afterTokens,
    removedImages,
    summarizedMessages,
    compacted: true,
  };
}

export function estimateContextBudget(
  maxContextTokens: number,
  systemPrompt: string,
  toolsJson: string,
): number {
  const overhead = estimateTokens(systemPrompt) + Math.ceil(toolsJson.length / 4) + 2_000;
  return Math.max(8_000, maxContextTokens - overhead - 4_000);
}

/**
 * Removes images from completed earlier turns before a new user request starts.
 * Text summaries stay, and the current run can still request fresh frames. This
 * avoids re-paying vision tokens for screenshots the agent has already described.
 */
export function pruneHistoryImages(messages: readonly ChatMessage[]): {
  messages: ChatMessage[];
  removedImages: number;
} {
  let removedImages = 0;
  const next = messages.map((message) => {
    if (!message.content.some((part) => part.type === 'image')) return message;
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== 'image') return part;
        removedImages += 1;
        return {
          type: 'text' as const,
          text: '[earlier image removed from history; re-inspect if needed]',
        };
      }),
    };
  });
  return { messages: next, removedImages };
}
