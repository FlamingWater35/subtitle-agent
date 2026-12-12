import { create } from 'zustand';
import {
  PROVIDER_PRESETS,
  createProviderConfig,
  findModelPreset,
  getPreset,
  preflightProvider,
  probeProvider,
  type ProviderConfig,
  type ProviderPreset,
} from '@subtitle-agent/ai-orchestrator';
import type { ProviderProbeResult } from '@subtitle-agent/platform-ports';
import { useProjectStore } from './projectStore.js';
import { useUiStore } from './uiStore.js';

const PROVIDER_KEY = 'subtitle-agent:provider:v1';

interface StoredProvider {
  config: ProviderConfig;
  maxSteps: number;
}

function defaultConfig(): ProviderConfig {
  return createProviderConfig('gemini', {
    modelId: 'gemini-2.5-flash',
    name: 'Google Gemini',
  });
}

function readStored(): StoredProvider | null {
  try {
    const raw = localStorage.getItem(PROVIDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredProvider;
    if (!parsed.config?.preset) return null;
    return parsed;
  } catch {
    return null;
  }
}

function persist(config: ProviderConfig, maxSteps: number): void {
  try {
    const { apiKeyRef: _apiKeyRef, ...safe } = config;
    localStorage.setItem(
      PROVIDER_KEY,
      JSON.stringify({ config: { ...safe, apiKeyRef: config.apiKeyRef }, maxSteps }),
    );
  } catch {
    // Settings never block editing if storage is unavailable.
  }
}

interface SettingsState {
  config: ProviderConfig;
  maxSteps: number;
  hasKey: boolean;
  keyBackend: 'keyring' | 'webcrypto' | 'memory' | null;
  initialized: boolean;
  probing: boolean;
  probeResult: ProviderProbeResult | null;
  probeError: string | null;
  initialize(): Promise<void>;
  setPreset(preset: ProviderPreset): void;
  setModel(modelId: string): void;
  update(patch: Partial<ProviderConfig>): void;
  updateCapabilities(patch: Partial<ProviderConfig['capabilities']>): void;
  setMaxSteps(value: number): void;
  saveKey(key: string): Promise<boolean>;
  removeKey(): Promise<void>;
  testVision(): Promise<void>;
  persist(): void;
  resetProbe(): void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  config: defaultConfig(),
  maxSteps: 25,
  hasKey: false,
  keyBackend: null,
  initialized: false,
  probing: false,
  probeResult: null,
  probeError: null,

  async initialize() {
    const stored = readStored();
    const config = stored?.config ? { ...defaultConfig(), ...stored.config } : defaultConfig();
    const platform = useProjectStore.getState().platform;
    let hasKey = false;
    let keyBackend: SettingsState['keyBackend'] = null;
    if (platform) {
      try {
        hasKey = Boolean(await platform.secrets.get(config.apiKeyRef));
        keyBackend = platform.secrets.backend;
      } catch {
        hasKey = false;
      }
    }
    set({
      config,
      maxSteps: Math.max(1, Math.min(60, stored?.maxSteps ?? 25)),
      hasKey,
      keyBackend,
      initialized: true,
    });
  },

  setPreset(preset) {
    const definition = getPreset(preset);
    const first = definition.models[0]!;
    const config: ProviderConfig = {
      ...get().config,
      preset,
      name: definition.label,
      baseUrl: definition.defaultBaseUrl,
      modelId: first.id,
      apiKeyRef: `provider:${preset}:key`,
      capabilities: { ...first.capabilities },
    };
    set({ config, hasKey: false, probeResult: null, probeError: null });
    const platform = useProjectStore.getState().platform;
    if (platform) {
      void platform.secrets
        .get(config.apiKeyRef)
        .then((value) => set({ hasKey: Boolean(value) }))
        .catch(() => set({ hasKey: false }));
    }
    persist(config, get().maxSteps);
  },

  setModel(modelId) {
    const config = get().config;
    const preset = findModelPreset(config.preset, modelId);
    const next: ProviderConfig = {
      ...config,
      modelId,
      ...(preset ? { capabilities: { ...preset.capabilities } } : {}),
    };
    set({ config: next, probeResult: null, probeError: null });
    persist(next, get().maxSteps);
  },

  update(patch) {
    const next = { ...get().config, ...patch };
    set({ config: next });
    persist(next, get().maxSteps);
  },

  updateCapabilities(patch) {
    const next = { ...get().config, capabilities: { ...get().config.capabilities, ...patch } };
    set({ config: next });
    persist(next, get().maxSteps);
  },

  setMaxSteps(value) {
    const maxSteps = Math.max(1, Math.min(60, Math.round(value)));
    set({ maxSteps });
    persist(get().config, maxSteps);
  },

  async saveKey(key) {
    const platform = useProjectStore.getState().platform;
    const config = get().config;
    if (!platform) return false;
    if (!key.trim() && getPreset(config.preset).requiresApiKey) {
      useUiStore.getState().pushToast({
        title: 'API key is empty',
        message: 'Paste a key for this provider, or switch to a local endpoint.',
        tone: 'warning',
      });
      return false;
    }
    try {
      if (key.trim()) await platform.secrets.set(config.apiKeyRef, key.trim());
      const hasKey = Boolean(await platform.secrets.get(config.apiKeyRef));
      set({ hasKey, keyBackend: platform.secrets.backend });
      useUiStore.getState().pushToast({
        title: key.trim() ? 'Key saved' : 'Configuration saved',
        message: `Stored in ${platform.secrets.backend === 'webcrypto' ? 'the encrypted browser vault' : platform.secrets.backend}.`,
        tone: 'success',
      });
      return true;
    } catch (error) {
      useUiStore.getState().pushToast({
        title: 'Could not save the key',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
      return false;
    }
  },

  async removeKey() {
    const platform = useProjectStore.getState().platform;
    if (!platform) return;
    try {
      await platform.secrets.delete(get().config.apiKeyRef);
      set({ hasKey: false, probeResult: null });
      useUiStore.getState().pushToast({ title: 'Key removed', tone: 'info' });
    } catch (error) {
      useUiStore.getState().pushToast({
        title: 'Could not remove the key',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    }
  },

  async testVision() {
    const platform = useProjectStore.getState().platform;
    if (!platform) return;
    const config = get().config;
    set({ probing: true, probeResult: null, probeError: null });
    try {
      const key = (await platform.secrets.get(config.apiKeyRef)) ?? '';
      const result = await probeProvider(config, platform.http, key);
      set({ probing: false, probeResult: result, probeError: result.ok ? null : result.message });
      useUiStore.getState().pushToast({
        title: result.ok ? 'Vision and tool calling verified' : 'Probe failed',
        message: result.message,
        tone: result.ok ? 'success' : 'error',
      });
    } catch (error) {
      set({
        probing: false,
        probeError: error instanceof Error ? error.message : String(error),
      });
    }
  },

  persist() {
    persist(get().config, get().maxSteps);
  },

  resetProbe() {
    set({ probeResult: null, probeError: null });
  },
}));

export function providerIsReady(config: ProviderConfig, hasKey: boolean): boolean {
  return preflightProvider(config, hasKey).ok;
}

export function providerPresetLabel(preset: ProviderPreset): string {
  return getPreset(preset).label;
}

export { PROVIDER_PRESETS };
