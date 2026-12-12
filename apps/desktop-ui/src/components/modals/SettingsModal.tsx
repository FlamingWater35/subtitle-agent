import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  KeyRound,
  Loader2,
  LockKeyhole,
  Plug,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  PROVIDER_PRESETS,
  createProviderConfig,
  findModelPreset,
  getPreset,
  probeProvider,
  type ProviderConfig,
  type ProviderPreset,
} from '@subtitle-agent/ai-orchestrator';
import type { ProviderProbeResult } from '@subtitle-agent/platform-ports';
import { usePlatform } from '../../di/PlatformContext.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { Modal } from '../ui/Modal.js';

export function SettingsModal() {
  const platform = usePlatform();
  const initial = useSettingsStore.getState();
  const closeDialog = useUiStore((state) => state.closeDialog);
  const pushToast = useUiStore((state) => state.pushToast);
  const [draft, setDraft] = useState<ProviderConfig>(initial.config);
  const [maxSteps, setMaxSteps] = useState(initial.maxSteps);
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(initial.hasKey);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ProviderProbeResult | null>(initial.probeResult);
  const [probeError, setProbeError] = useState<string | null>(initial.probeError);

  const definition = getPreset(draft.preset);

  useEffect(() => {
    const settings = useSettingsStore.getState();
    void (async () => {
      if (!settings.initialized) await settings.initialize();
      const value = await platform.secrets.get(settings.config.apiKeyRef).catch(() => null);
      setHasKey(Boolean(value));
    })();
  }, [platform]);

  useEffect(() => {
    void platform.secrets
      .get(draft.apiKeyRef)
      .then((value) => setHasKey(Boolean(value)))
      .catch(() => setHasKey(false));
  }, [draft.apiKeyRef, platform]);

  const keyAvailable = hasKey || Boolean(apiKey.trim());
  const custom = draft.preset === 'custom';

  const warnings = useMemo(() => {
    const list: string[] = [];
    if (!draft.baseUrl.trim()) list.push('Base URL is empty.');
    if (!draft.modelId.trim()) list.push('Choose or type a model id.');
    if (definition.requiresApiKey && !keyAvailable) list.push('This provider requires an API key.');
    if (!draft.capabilities.vision) list.push('Vision is required to inspect frames.');
    if (!draft.capabilities.toolCalling) list.push('Tool calling is required for subtitle edits.');
    return list;
  }, [draft, definition.requiresApiKey, keyAvailable]);

  const choosePreset = (preset: ProviderPreset) => {
    if (preset === draft.preset) return;
    const presetDefinition = getPreset(preset);
    const first = presetDefinition.models[0]!;
    setDraft(
      createProviderConfig(preset, {
        modelId: first.id,
        baseUrl: presetDefinition.defaultBaseUrl,
        name: presetDefinition.label,
        capabilities: { ...first.capabilities },
      }),
    );
    setProbe(null);
    setProbeError(null);
  };

  const chooseModel = (modelId: string) => {
    const preset = findModelPreset(draft.preset, modelId);
    setDraft({
      ...draft,
      modelId,
      capabilities: preset ? { ...preset.capabilities } : draft.capabilities,
    });
    setProbe(null);
  };

  const runProbe = async () => {
    setProbing(true);
    setProbe(null);
    setProbeError(null);
    try {
      const key = apiKey.trim() || (await platform.secrets.get(draft.apiKeyRef)) || '';
      const result = await probeProvider(draft, platform.http, key);
      setProbe(result);
      if (!result.ok) setProbeError(result.message);
    } catch (error) {
      setProbeError(error instanceof Error ? error.message : String(error));
    } finally {
      setProbing(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const settings = useSettingsStore.getState();
      settings.update(draft);
      settings.setMaxSteps(maxSteps);
      settings.persist();
      if (apiKey.trim()) {
        const saved = await settings.saveKey(apiKey);
        if (!saved) {
          setSaving(false);
          return;
        }
      } else {
        pushToast({
          title: 'Configuration saved',
          message: `${draft.name} · ${draft.modelId}`,
          tone: 'success',
        });
      }
      closeDialog();
    } finally {
      setSaving(false);
    }
  };

  const removeKey = async () => {
    await platform.secrets.delete(draft.apiKeyRef).catch(() => undefined);
    setHasKey(false);
    setApiKey('');
    pushToast({ title: 'API key removed from this device', tone: 'info' });
  };

  return (
    <Modal
      title="Agent connection"
      description="Bring a vision model. Subtitle Agent validates capabilities before the first frame."
      onClose={closeDialog}
      wide
      footer={
        <>
          <span className="modal__foot-note">
            <LockKeyhole /> Keys never enter project JSON or logs.
          </span>
          <span className="modal__foot-spacer" />
          <button type="button" className="btn btn--quiet" onClick={closeDialog}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={saving}>
            {saving ? <Loader2 className="spin" /> : <Save />} Save configuration
          </button>
        </>
      }
    >
      <section className="form-section">
        <div className="form-section__title">
          <Server /> Provider
          <span className="form-section__hint">OpenAI-compatible, Anthropic, Gemini</span>
        </div>
        <div className="preset-grid">
          {PROVIDER_PRESETS.map((preset) => (
            <button
              type="button"
              key={preset.preset}
              className={`preset${draft.preset === preset.preset ? ' preset--active' : ''}`}
              onClick={() => choosePreset(preset.preset)}
              aria-pressed={draft.preset === preset.preset}
            >
              <div className="preset__name">{preset.label}</div>
              <div className="preset__hint">
                {preset.preset === 'custom'
                  ? 'Ollama, vLLM, LM Studio'
                  : preset.models.length === 1
                    ? preset.models[0]!.label
                    : `${preset.models.length} models`}
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="form-section">
        <div className="form-section__title">
          <Plug /> Endpoint and model
          <span className="form-section__hint">{definition.requiresApiKey ? 'API key required' : 'key optional'}</span>
        </div>
        <div className="form-grid">
          <div className="field span-2">
            <label htmlFor="settings-base">Base URL</label>
            <input
              id="settings-base"
              className="input input--mono"
              value={draft.baseUrl}
              onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
              spellCheck={false}
            />
          </div>
          <div className="field">
            <label htmlFor="settings-model">Model</label>
            {custom ? (
              <input
                id="settings-model"
                className="input input--mono"
                value={draft.modelId}
                onChange={(event) => setDraft({ ...draft, modelId: event.target.value })}
                placeholder="qwen2.5-vl"
                spellCheck={false}
              />
            ) : (
              <select
                id="settings-model"
                className="input"
                value={draft.modelId}
                onChange={(event) => chooseModel(event.target.value)}
              >
                {definition.models.map((model) => (
                  <option value={model.id} key={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="field">
            <label htmlFor="settings-name">Display name</label>
            <input
              id="settings-name"
              className="input"
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="settings-context">Context window</label>
            <input
              id="settings-context"
              className="input input--mono"
              type="number"
              value={draft.capabilities.maxContextTokens}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  capabilities: {
                    ...draft.capabilities,
                    maxContextTokens: Math.max(8_000, Number(event.target.value) || 8_000),
                  },
                })
              }
            />
          </div>
          <div className="field">
            <label htmlFor="settings-images">Images per turn</label>
            <input
              id="settings-images"
              className="input input--mono"
              type="number"
              min={1}
              max={32}
              value={draft.capabilities.maxImagesPerTurn}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  capabilities: {
                    ...draft.capabilities,
                    maxImagesPerTurn: Math.max(1, Number(event.target.value) || 1),
                  },
                })
              }
            />
          </div>
        </div>
        {custom ? (
          <div className="form-grid" style={{ marginTop: 9 }}>
            <label className="switch">
              <input
                type="checkbox"
                checked={draft.capabilities.vision}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    capabilities: { ...draft.capabilities, vision: event.target.checked },
                  })
                }
              />
              Require vision support
            </label>
            <label className="switch">
              <input
                type="checkbox"
                checked={draft.capabilities.toolCalling}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    capabilities: { ...draft.capabilities, toolCalling: event.target.checked },
                  })
                }
              />
              Tool calling supported
            </label>
          </div>
        ) : null}
      </section>

      <section className="form-section">
        <div className="form-section__title">
          <KeyRound /> API key
          <span className="form-section__hint">
            {hasKey ? `saved · ${platform.secrets.backend}` : 'not saved'}
          </span>
        </div>
        <div className="form-grid">
          <div className="field span-2">
            <label htmlFor="settings-key">Key</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="settings-key"
                className="input input--mono"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={hasKey ? '•••••••••••• saved — paste to replace' : definition.apiKeyHint}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="btn"
                onClick={() => void removeKey()}
                disabled={!hasKey}
                title="Remove stored key"
              >
                <Trash2 />
              </button>
            </div>
          </div>
        </div>
        <div className="form-note" style={{ marginTop: 8 }}>
          <ShieldCheck />
          <span>
            Stored through {platform.secrets.backend === 'webcrypto' ? 'an AES-GCM WebCrypto vault' : 'the OS keyring'}.
            Project files only contain a reference, never the key.
          </span>
        </div>
      </section>

      <section className="form-section">
        <div className="form-section__title">
          <Eye /> Pre-flight
          <span className="form-section__hint">A 16 × 16 image + dummy tool</span>
        </div>
        <div className="line-form__row">
          <button
            type="button"
            className="btn"
            onClick={() => void runProbe()}
            disabled={probing || !draft.baseUrl.trim() || !draft.modelId.trim()}
          >
            {probing ? <Loader2 className="spin" /> : <Eye />} Test vision &amp; tool call
          </button>
          {probe ? (
            <span className={`status-line status-line--${probe.ok ? 'ok' : 'bad'}`}>
              {probe.ok ? <Check /> : <AlertTriangle />}
              {probe.vision ? 'vision' : 'no vision'} · {probe.toolCalling ? 'tools' : 'no tools'} ·{' '}
              {probe.latencyMs} ms
            </span>
          ) : null}
        </div>
        {probe?.message ? (
          <div className={`form-note${probe.ok ? '' : ' form-note--warn'}`} style={{ marginTop: 8 }}>
            <ShieldCheck />
            <span>{probe.message}</span>
          </div>
        ) : null}
        {probeError ? (
          <div className="form-note form-note--warn" style={{ marginTop: 8 }}>
            <AlertTriangle />
            <span>{probeError}</span>
          </div>
        ) : null}
        {warnings.length > 0 ? (
          <div className="form-note form-note--warn" style={{ marginTop: 8 }}>
            <AlertTriangle />
            <span>{warnings.join(' ')}</span>
          </div>
        ) : (
          <div className="status-line status-line--ok">
            <Check /> Capability contract satisfied: vision and tool calling are on.
          </div>
        )}
      </section>

      <section className="form-section">
        <div className="form-section__title">
          <Wrench /> Run guardrail
          <span className="form-section__hint">max steps per run</span>
        </div>
        <div className="line-form__row">
          <input
            type="range"
            min={5}
            max={60}
            step={1}
            value={maxSteps}
            onChange={(event) => setMaxSteps(Number(event.target.value))}
            style={{ flex: 1, accentColor: 'var(--cue)' }}
            aria-label="Maximum agent steps per run"
          />
          <span className="mono" style={{ color: 'var(--text)', minWidth: 34, textAlign: 'right' }}>
            {maxSteps}
          </span>
        </div>
        <div className="faint" style={{ fontSize: 9.5, marginTop: 4 }}>
          Destructive batches always pause for approval. Undo and checkpoints remain available.
        </div>
      </section>
    </Modal>
  );
}
