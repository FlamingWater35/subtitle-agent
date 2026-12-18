// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformPorts } from '@subtitle-agent/platform-ports';
import { createProviderConfig } from '@subtitle-agent/ai-orchestrator';
import { useProjectStore } from './projectStore.js';
import { useSettingsStore } from './settingsStore.js';

afterEach(() => {
  useProjectStore.setState({ platform: null });
  useSettingsStore.setState({ hasKey: false, keyBackend: null });
  localStorage.clear();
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

describe('run guard settings', () => {
  it('defaults to 150 steps with the guard enabled', async () => {
    localStorage.clear();
    useProjectStore.setState({ platform: null });
    useSettingsStore.setState({ maxSteps: 25, runGuardEnabled: false });

    await useSettingsStore.getState().initialize();

    expect(useSettingsStore.getState().maxSteps).toBe(150);
    expect(useSettingsStore.getState().runGuardEnabled).toBe(true);
  });

  it('migrates the old 25-step default to 150', async () => {
    localStorage.clear();
    useProjectStore.setState({ platform: null });
    localStorage.setItem(
      'subtitle-agent:provider:v1',
      JSON.stringify({
        config: createProviderConfig('custom', { baseUrl: 'https://example.test/v1', modelId: 'vision' }),
        maxSteps: 25,
      }),
    );

    await useSettingsStore.getState().initialize();

    expect(useSettingsStore.getState().maxSteps).toBe(150);
    expect(useSettingsStore.getState().runGuardEnabled).toBe(true);
  });

  it('caps max steps at 300 and persists the guard toggle', async () => {
    localStorage.clear();
    useProjectStore.setState({ platform: null });
    useSettingsStore.setState({ maxSteps: 50, runGuardEnabled: true });

    useSettingsStore.getState().setMaxSteps(999);
    expect(useSettingsStore.getState().maxSteps).toBe(300);
    useSettingsStore.getState().setRunGuardEnabled(false);

    const stored = JSON.parse(localStorage.getItem('subtitle-agent:provider:v1') ?? '{}');
    expect(stored.maxSteps).toBe(300);
    expect(stored.runGuardEnabled).toBe(false);

    useSettingsStore.setState({ maxSteps: 150, runGuardEnabled: true });
    await useSettingsStore.getState().initialize();
    expect(useSettingsStore.getState().maxSteps).toBe(300);
    expect(useSettingsStore.getState().runGuardEnabled).toBe(false);
  });
});
