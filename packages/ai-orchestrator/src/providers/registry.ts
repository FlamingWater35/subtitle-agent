import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import type { ProviderAdapter, ProviderCapabilities, ProviderConfig, ProviderPreset } from './types.js';
import { OpenAiCompatibleProvider } from './openai-compat.js';
import { AnthropicProvider } from './anthropic.js';
import { GeminiProvider } from './gemini.js';

export interface ModelPreset {
  id: string;
  label: string;
  capabilities: ProviderCapabilities;
  pricing?: { inputPerMillion: number; outputPerMillion: number };
}

export interface ProviderPresetDefinition {
  preset: ProviderPreset;
  label: string;
  defaultBaseUrl: string;
  apiKeyHint: string;
  requiresApiKey: boolean;
  docsUrl: string;
  models: ModelPreset[];
}

export const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  vision: true,
  toolCalling: true,
  maxContextTokens: 128_000,
  maxImagesPerTurn: 4,
};

const vision = (maxContextTokens = 200_000, maxImagesPerTurn = 8): ProviderCapabilities => ({
  vision: true,
  toolCalling: true,
  maxContextTokens,
  maxImagesPerTurn,
});

export const PROVIDER_PRESETS: ProviderPresetDefinition[] = [
  {
    preset: 'openai',
    label: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    apiKeyHint: 'sk-…',
    requiresApiKey: true,
    docsUrl: 'https://platform.openai.com/api-keys',
    models: [
      {
        id: 'gpt-4.1',
        label: 'GPT-4.1',
        capabilities: vision(1_000_000, 8),
        pricing: { inputPerMillion: 2, outputPerMillion: 8 },
      },
      {
        id: 'gpt-4o',
        label: 'GPT-4o',
        capabilities: vision(128_000, 8),
        pricing: { inputPerMillion: 2.5, outputPerMillion: 10 },
      },
      {
        id: 'o4-mini',
        label: 'o4-mini',
        capabilities: vision(200_000, 8),
        pricing: { inputPerMillion: 1.1, outputPerMillion: 4.4 },
      },
    ],
  },
  {
    preset: 'anthropic',
    label: 'Anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    apiKeyHint: 'sk-ant-…',
    requiresApiKey: true,
    docsUrl: 'https://console.anthropic.com/settings/keys',
    models: [
      {
        id: 'claude-sonnet-4-5',
        label: 'Claude Sonnet 4.5',
        capabilities: vision(200_000, 20),
        pricing: { inputPerMillion: 3, outputPerMillion: 15 },
      },
      {
        id: 'claude-opus-4-5',
        label: 'Claude Opus 4.5',
        capabilities: vision(200_000, 20),
        pricing: { inputPerMillion: 15, outputPerMillion: 75 },
      },
    ],
  },
  {
    preset: 'gemini',
    label: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    apiKeyHint: 'AIza…',
    requiresApiKey: true,
    docsUrl: 'https://aistudio.google.com/apikey',
    models: [
      {
        id: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash',
        capabilities: vision(1_000_000, 16),
        pricing: { inputPerMillion: 0.3, outputPerMillion: 2.5 },
      },
      {
        id: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro',
        capabilities: vision(1_000_000, 16),
        pricing: { inputPerMillion: 1.25, outputPerMillion: 10 },
      },
    ],
  },
  {
    preset: 'openrouter',
    label: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    apiKeyHint: 'sk-or-…',
    requiresApiKey: true,
    docsUrl: 'https://openrouter.ai/keys',
    models: [
      {
        id: 'google/gemini-2.5-flash',
        label: 'Gemini 2.5 Flash (OpenRouter)',
        capabilities: vision(1_000_000, 16),
      },
      {
        id: 'anthropic/claude-sonnet-4.5',
        label: 'Claude Sonnet 4.5 (OpenRouter)',
        capabilities: vision(200_000, 20),
      },
    ],
  },
  {
    preset: 'custom',
    label: 'Custom OpenAI-compatible',
    defaultBaseUrl: 'http://localhost:11434/v1',
    apiKeyHint: 'Optional for local endpoints',
    requiresApiKey: false,
    docsUrl: '',
    models: [
      {
        id: 'qwen2.5-vl',
        label: 'Qwen 2.5 VL (local)',
        capabilities: vision(128_000, 4),
      },
      {
        id: 'llava',
        label: 'LLaVA (local)',
        capabilities: { vision: true, toolCalling: false, maxContextTokens: 32_000, maxImagesPerTurn: 2 },
      },
    ],
  },
];

export function getPreset(preset: ProviderPreset): ProviderPresetDefinition {
  return PROVIDER_PRESETS.find((candidate) => candidate.preset === preset) ?? PROVIDER_PRESETS[0]!;
}

export function createProviderConfig(
  preset: ProviderPreset,
  overrides: Partial<ProviderConfig> = {},
): ProviderConfig {
  const definition = getPreset(preset);
  const first = definition.models[0]!;
  return {
    id: overrides.id ?? `provider_${preset}`,
    name: overrides.name ?? definition.label,
    preset,
    baseUrl: overrides.baseUrl ?? definition.defaultBaseUrl,
    apiKeyRef: overrides.apiKeyRef ?? `provider:${preset}:key`,
    modelId: overrides.modelId ?? first.id,
    capabilities: overrides.capabilities ?? { ...first.capabilities },
  };
}

export function findModelPreset(preset: ProviderPreset, modelId: string): ModelPreset | null {
  return getPreset(preset).models.find((model) => model.id === modelId) ?? null;
}

export function estimateCostUsd(
  config: Pick<ProviderConfig, 'preset' | 'modelId'>,
  inputTokens: number,
  outputTokens: number,
): number | undefined {
  const model = findModelPreset(config.preset, config.modelId);
  if (!model?.pricing) return undefined;
  return (
    (inputTokens / 1_000_000) * model.pricing.inputPerMillion +
    (outputTokens / 1_000_000) * model.pricing.outputPerMillion
  );
}

export function createProviderAdapter(
  config: ProviderConfig,
  http: HttpClientPort,
  apiKey: string,
): ProviderAdapter {
  switch (config.preset) {
    case 'anthropic':
      return new AnthropicProvider(config, http, apiKey);
    case 'gemini':
      return new GeminiProvider(config, http, apiKey);
    case 'openai':
    case 'openrouter':
    case 'custom':
    default:
      return new OpenAiCompatibleProvider(config, http, apiKey);
  }
}

export interface PreflightResult {
  ok: boolean;
  reason: string | null;
}

export function preflightProvider(config: ProviderConfig, apiKeyAvailable: boolean): PreflightResult {
  if (!config.baseUrl.trim()) return { ok: false, reason: 'Provider base URL is empty.' };
  if (!config.modelId.trim()) return { ok: false, reason: 'Choose a model before sending.' };
  if (getPreset(config.preset).requiresApiKey && !apiKeyAvailable) {
    return { ok: false, reason: 'Add an API key for this provider.' };
  }
  if (!config.capabilities.vision) {
    return {
      ok: false,
      reason: 'This model is text-only. Subtitle Agent needs a vision model to inspect frames.',
    };
  }
  if (!config.capabilities.toolCalling) {
    return {
      ok: false,
      reason: 'This model cannot call tools. Choose a model that supports tool calling.',
    };
  }
  return { ok: true, reason: null };
}