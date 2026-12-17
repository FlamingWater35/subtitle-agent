import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformPorts } from '@subtitle-agent/platform-ports';
import { createProviderConfig } from '@subtitle-agent/ai-orchestrator';
import { useProjectStore } from './projectStore.js';
import { useSettingsStore } from './settingsStore.js';

afterEach(() => {
  useProjectStore.setState({ platform: null });
  useSettingsStore.setState({ hasKey: false, keyBackend: null });
  vi.restoreAllMocks();
});

describe('provider key readiness', () => {
  it('accepts a stored key for the selected preset without re-entering it', async () => {
    const get = vi.fn(async (reference: string) =>
      reference === 'provider:openrouter:key' ? 'stored-secret' : null,
    );
    useProjectStore.setState({
      platform: { secrets: { get, backend: 'keyring' } } as unknown as PlatformPorts,
    });
    useSettingsStore.setState({
      config: createProviderConfig('openrouter', {
        name: 'DeepSeek V4.1 Flash',
        modelId: 'deepseek/deepseek-v4.1-flash-1214',
      }),
      hasKey: false,
      keyBackend: null,
    });

    await useSettingsStore.getState().refreshKeyStatus();

    expect(get).toHaveBeenCalledWith('provider:openrouter:key');
    expect(useSettingsStore.getState().hasKey).toBe(true);
    expect(useSettingsStore.getState().keyBackend).toBe('keyring');
  });

  it('clears readiness when the secret backend has no key for this preset', async () => {
    const get = vi.fn(async () => null);
    useProjectStore.setState({
      platform: { secrets: { get, backend: 'keyring' } } as unknown as PlatformPorts,
    });
    useSettingsStore.setState({
      config: createProviderConfig('openrouter'),
      hasKey: true,
      keyBackend: 'keyring',
    });

    await useSettingsStore.getState().refreshKeyStatus();

    expect(useSettingsStore.getState().hasKey).toBe(false);
  });
});
