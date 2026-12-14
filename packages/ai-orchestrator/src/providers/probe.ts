import type { HttpClientPort, ProviderProbeResult } from '@subtitle-agent/platform-ports';
import type { ProviderConfig } from './types.js';
import { createProviderAdapter } from './registry.js';

/** 16×16 solid yellow PNG used for the vision capability probe. */
export const PROBE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAI0lEQVR4nGP8dUaUgRTARJJqhlENxAEmItXBwagGYgDJoQQA4DoB+5poOsoAAAAASUVORK5CYII=';

/**
 * Sends one tiny image plus a dummy tool. A successful image turn proves vision;
 * an actual tool call proves function calling. Nothing is stored or logged.
 */
export async function probeProvider(
  config: ProviderConfig,
  http: HttpClientPort,
  apiKey: string,
): Promise<ProviderProbeResult> {
  const started = Date.now();
  const adapter = createProviderAdapter(config, http, apiKey || 'local-no-key');
  try {
    const response = await adapter.chat({
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              mimeType: 'image/png',
              dataUrl: `data:image/png;base64,${PROBE_PNG}`,
            },
            {
              type: 'text',
              text: 'Call the ping tool with value 1. Do not answer in text. Then describe the image color in one word.',
            },
          ],
        },
      ],
      tools: [
        {
          name: 'ping',
          description: 'Test tool. Call this with value 1.',
          parameters: {
            type: 'object',
            properties: { value: { type: 'number' } },
            required: ['value'],
            additionalProperties: false,
          },
        },
      ],
      // Reasoning models can spend the entire completion budget on hidden
      // reasoning before emitting the tool call. 512 leaves room for both.
      maxTokens: 512,
      temperature: 0,
    });
    const toolCalling = response.toolCalls.some((call) => call.name === 'ping');
    return {
      ok: toolCalling,
      vision: true,
      toolCalling,
      message: toolCalling
        ? 'Vision and tool calling responded.'
        : 'Vision responded, but the model returned no tool call. Check that tool calling is enabled for this model.',
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      ok: false,
      vision: false,
      toolCalling: false,
      message: error instanceof Error ? error.message : 'The provider probe failed.',
      latencyMs: Date.now() - started,
    };
  }
}
