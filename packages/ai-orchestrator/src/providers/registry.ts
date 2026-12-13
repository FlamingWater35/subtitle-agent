import type { HttpClientPort } from '@subtitle-agent/platform-ports';
import type { ProviderAdapter, ProviderCapabilities, ProviderConfig, ProviderPreset } from './types.js';
import { OpenAiCompatibleProvider } from './openai-compat.js';
import { AnthropicProvider } from './anthropic.js';
import { GeminiProvider } from './gemini.js';

export interface ProviderPresetDefinition {
  preset: ProviderPreset;
  label: string;
  hint: string;
  defaultBaseUrl: string;
  apiKeyHint: string;
  requiresApiKey: boolean;
  docsUrl: string;
}

export const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  vision: true,
  toolCalling: true,
  maxContextTokens: 128_000,
  maxImagesPerTurn: 4,
};

export const PROVIDER_PRESETS: ProviderPresetDefinition[] = [
  {
    preset: 'openai',
    label: 'OpenAI',
    hint: 'Official API',
    defaultBaseUrl: 'https://api.openai.com/v1',
    apiKeyHint: 'sk-…',
    requiresApiKey: true,
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    preset: 'anthropic',
    label: 'Anthropic',
    hint: 'Claude Messages API',
    defaultBaseUrl: 'https://api.anthropic.com',
    apiKeyHint: 'sk-ant-…',
    requiresApiKey: true,
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    preset: 'gemini',
    label: 'Google Gemini',
    hint: 'Google AI Studio',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    apiKeyHint: 'AIza…',
    requiresApiKey: true,
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  {
    preset: 'openrouter',
    label: 'OpenRouter',
    hint: 'Multi-provider catalog',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    apiKeyHint: 'sk-or-…',
    requiresApiKey: true,
    docsUrl: 'https://openrouter.ai/keys',
  },
  {
    preset: 'custom',
    label: 'Custom OpenAI-compatible',
    hint: 'Ollama, vLLM, LM Studio',
    defaultBaseUrl: 'http://localhost:11434/v1',
    apiKeyHint: 'Optional for local endpoints',
    requiresApiKey: false,
    docsUrl: '',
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
  return {
    id: overrides.id ?? `provider_${preset}`,
    name: overrides.name ?? definition.label,
    preset,
    baseUrl: overrides.baseUrl ?? definition.defaultBaseUrl,
    apiKeyRef: overrides.apiKeyRef ?? `provider:${preset}:key`,
    modelId: overrides.modelId ?? '',
    capabilities: overrides.capabilities ?? { ...DEFAULT_CAPABILITIES },
  };
}

export function estimateCostUsd(
  _config: Pick<ProviderConfig, 'preset' | 'modelId'>,
  _inputTokens: number,
  _outputTokens: number,
): number | undefined {
  // Models are user-defined now, so the app cannot assume a provider price.
  return undefined;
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
