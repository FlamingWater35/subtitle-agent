import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  HardDriveDownload,
  KeyRound,
  Loader2,
  LockKeyhole,
  Plug,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  PROVIDER_PRESETS,
  createProviderConfig,
  getPreset,
  listProviderModels,
  probeProvider,
  type ProviderConfig,
  type ProviderModel,
  type ProviderPreset,
} from '@subtitle-agent/ai-orchestrator';
import type {
  MediaEngineStatus,
  MediaEngineUpdateCheck,
  ProviderProbeResult,
} from '@subtitle-agent/platform-ports';
import { usePlatform } from '../../di/PlatformContext.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { Modal } from '../ui/Modal.js';
import { UpdaterSection } from './UpdaterSection.js';

export function SettingsModal() {
  const platform = usePlatform();
  const initial = useSettingsStore.getState();
  const closeDialog = useUiStore((state) => state.closeDialog);
  const pushToast = useUiStore((state) => state.pushToast);
  const [draft, setDraft] = useState<ProviderConfig>(initial.config);
  const [maxSteps, setMaxSteps] = useState(initial.maxSteps);
  const [runGuardEnabled, setRunGuardEnabled] = useState(initial.runGuardEnabled);
  const [autoApprove, setAutoApprove] = useState(initial.autoApproveDestructive);
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(initial.hasKey);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ProviderProbeResult | null>(initial.probeResult);
  const [probeError, setProbeError] = useState<string | null>(initial.probeError);
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [engine, setEngine] = useState<MediaEngineStatus | null>(null);
  const [engineCheck, setEngineCheck] = useState<MediaEngineUpdateCheck | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [engineBusy, setEngineBusy] = useState<'check' | 'install' | null>(null);
  const [manifestSource, setManifestSource] = useState(
    () => localStorage.getItem('subtitle-agent:media-manifest:v1') ?? '',
  );
  const engineSupported = Boolean(platform.media.mediaEngineStatus);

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

  useEffect(() => {
    if (!platform.media.mediaEngineStatus) return;
    void platform.media
      .mediaEngineStatus()
      .then(setEngine)
      .catch((error) =>
        setEngineError(error instanceof Error ? error.message : String(error)),
      );
  }, [platform]);

  const checkEngine = async () => {
    if (!platform.media.checkMediaEngineUpdate) return;
    if (!manifestSource.trim()) {
      setEngineError('Set a manifest URL or a local manifest file first.');
      return;
    }
    localStorage.setItem('subtitle-agent:media-manifest:v1', manifestSource.trim());
    setEngineBusy('check');
    setEngineError(null);
    setEngineCheck(null);
    try {
      const result = await platform.media.checkMediaEngineUpdate(manifestSource.trim());
      setEngineCheck(result);
      pushToast({
        title: result.available ? `Media engine ${result.latestVersion} is available` : 'Media engine is current',
        message: result.available
          ? 'Install it to use the managed copy on the next frame operation.'
          : `${result.currentVersion} · ${result.platform}`,
        tone: result.available ? 'info' : 'success',
      });
    } catch (error) {
      setEngineError(error instanceof Error ? error.message : String(error));
    } finally {
      setEngineBusy(null);
    }
  };

  const installEngine = async () => {
    if (!platform.media.installMediaEngineUpdate) return;
    if (!manifestSource.trim()) return;
    setEngineBusy('install');
    setEngineError(null);
    try {
      const result = await platform.media.installMediaEngineUpdate(manifestSource.trim());
      setEngine(result);
      setEngineCheck(null);
      pushToast({
        title: 'Media engine updated',
        message: `${result.version} · ${result.source}`,
        tone: 'success',
      });
    } catch (error) {
      setEngineError(error instanceof Error ? error.message : String(error));
    } finally {
      setEngineBusy(null);
    }
  };

  const keyAvailable = hasKey || Boolean(apiKey.trim());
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
    setDraft(
      createProviderConfig(preset, {
        baseUrl: getPreset(preset).defaultBaseUrl,
        name: getPreset(preset).label,
      }),
    );
    setModels([]);
    setModelsError(null);
    setProbe(null);
    setProbeError(null);
  };

  const applyModel = (modelId: string, model?: ProviderModel) => {
    const contextLength = model?.contextLength;
    setDraft({
      ...draft,
      modelId,
      capabilities: {
        ...draft.capabilities,
        ...(model?.supportsVision === undefined ? {} : { vision: model.supportsVision }),
        ...(model?.supportsTools === undefined ? {} : { toolCalling: model.supportsTools }),
        ...(contextLength && contextLength >= 8_000 ? { maxContextTokens: contextLength } : {}),
      },
    });
    setProbe(null);
    setProbeError(null);
  };

  const fetchModels = async () => {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const key = apiKey.trim() || (await platform.secrets.get(draft.apiKeyRef)) || '';
      const result = await listProviderModels(draft, platform.http, key);
      setModels(result);
      if (result.length === 0) {
        setModelsError('The endpoint returned no models. Check the base URL and API key.');
      }
    } catch (error) {
      setModels([]);
      setModelsError(error instanceof Error ? error.message : String(error));
    } finally {
      setModelsLoading(false);
    }
  };

  const runProbe = async () => {
    setProbing(true);
    setProbe(null);
    setProbeError(null);
    try {
      const key = apiKey.trim() || (await platform.secrets.get(draft.apiKeyRef)) || '';
      const result = await probeProvider(draft, platform.http, key);
      setProbe(result);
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
      settings.setRunGuardEnabled(runGuardEnabled);
      settings.setAutoApproveDestructive(autoApprove);
      settings.persist();
      if (apiKey.trim()) {
        const saved = await settings.saveKey(apiKey);
        if (!saved) {
          setSaving(false);
          return;
        }
      } else {
        // A key may already live in the OS keyring/web vault for a different preset.
        // Refresh the shared readiness flag so the agent unlocks without re-entering it.
        await settings.refreshKeyStatus();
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
      <UpdaterSection />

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
              <div className="preset__hint">{preset.hint}</div>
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
          <div className="field span-2">
            <label htmlFor="settings-model">Model</label>
            <div className="model-field">
              <input
                id="settings-model"
                className="input input--mono"
                value={draft.modelId}
                onChange={(event) => setDraft({ ...draft, modelId: event.target.value })}
                onBlur={() => {
                  const match = models.find((model) => model.id === draft.modelId);
                  if (match) applyModel(draft.modelId, match);
                }}
                placeholder="Type a model id, or fetch the endpoint's catalog"
                spellCheck={false}
                list="settings-model-options"
              />
              <button
                type="button"
                className="btn"
                onClick={() => void fetchModels()}
                disabled={modelsLoading || !draft.baseUrl.trim() || (definition.requiresApiKey && !keyAvailable)}
              >
                {modelsLoading ? <Loader2 className="spin" /> : <RefreshCw />}
                {modelsLoading ? 'Fetching…' : 'Fetch models'}
              </button>
              <datalist id="settings-model-options">
                {models.map((model) => (
                  <option value={model.id} key={model.id}>
                    {model.name}
                  </option>
                ))}
              </datalist>
            </div>
            {models.length > 0 ? (
              <select
                className="input model-field__catalog"
                aria-label="Fetched models"
                value=""
                onChange={(event) => {
                  const model = models.find((candidate) => candidate.id === event.target.value);
                  if (model) applyModel(model.id, model);
                }}
              >
                <option value="">
                  {models.length} fetched {models.length === 1 ? 'model' : 'models'} — choose one
                </option>
                {models.map((model) => (
                  <option value={model.id} key={model.id}>
                    {model.id}
                    {model.supportsVision === false ? ' · no vision' : ''}
                    {model.contextLength ? ` · ${Math.round(model.contextLength / 1000)}k ctx` : ''}
                  </option>
                ))}
              </select>
            ) : null}
            {modelsError ? (
              <span className="faint" style={{ color: 'var(--warn)', fontSize: '0.5625rem' }}>
                {modelsError}
              </span>
            ) : models.length > 0 ? (
              <span className="faint" style={{ fontSize: '0.5625rem' }}>
                Choose a fetched model or paste any model id this endpoint accepts.
              </span>
            ) : (
              <span className="faint" style={{ fontSize: '0.5625rem' }}>
                No bundled model list: type an id or fetch what this endpoint exposes.
              </span>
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
            Vision input supported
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
            {probe.ok ? <ShieldCheck /> : <AlertTriangle />}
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
        ) : probe && !probe.ok ? null : (
          <div className="status-line status-line--ok">
            <Check /> Capability contract satisfied: vision and tool calling are on.
          </div>
        )}
      </section>

      <section className="form-section">
        <div className="form-section__title">
          <Wrench /> Run guard
          <span className="form-section__hint">max steps per run</span>
        </div>
        <label className="switch" style={{ marginBottom: 10 }}>
          <input
            type="checkbox"
            checked={runGuardEnabled}
            onChange={(event) => setRunGuardEnabled(event.target.checked)}
          />
          Enable run guard
        </label>
        <div className="line-form__row" style={{ opacity: runGuardEnabled ? 1 : 0.5 }}>
          <input
            type="range"
            min={5}
            max={300}
            step={1}
            value={maxSteps}
            disabled={!runGuardEnabled}
            onChange={(event) => setMaxSteps(Number(event.target.value))}
            style={{ flex: 1, accentColor: 'var(--cue)' }}
            aria-label="Maximum agent steps per run"
          />
          <span className="mono" style={{ color: 'var(--text)', minWidth: 34, textAlign: 'right' }}>
            {maxSteps}
          </span>
        </div>
        <div className="faint" style={{ fontSize: '0.5938rem', marginTop: 4 }}>
          {runGuardEnabled
            ? 'The agent stops after this many steps so a loop cannot run forever. Default 150, maximum 300.'
            : 'Run guard is off: the agent keeps working until it finishes or you press Stop.'}
        </div>
        <label className="switch" style={{ marginTop: 8 }}>
          <input
            type="checkbox"
            checked={autoApprove}
            onChange={(event) => setAutoApprove(event.target.checked)}
          />
          Auto-approve destructive edits
        </label>
        <div className="faint" style={{ fontSize: '0.5938rem', marginTop: 4 }}>
          When off, destructive batches wait for an Approve once prompt. Undo and checkpoints
          remain available either way.
        </div>
      </section>

      {engineSupported ? (
        <section className="form-section">
          <div className="form-section__title">
            <HardDriveDownload /> Media engine
            <span className="form-section__hint">FFmpeg + FFprobe · bundled</span>
          </div>
          <div className="form-note" style={{ marginBottom: 8 }}>
            {engine?.available ? <Check /> : <AlertTriangle />}
            <span>
              {engine
                ? `${engine.available ? engine.version : 'FFmpeg is unavailable'} · ${engine.source} · ${engine.platform}`
                : 'Checking the media engine…'}
            </span>
          </div>
          <div className="field">
            <label htmlFor="settings-manifest">Update manifest</label>
            <input
              id="settings-manifest"
              className="input input--mono"
              value={manifestSource}
              onChange={(event) => setManifestSource(event.target.value)}
              placeholder="https://…/ffmpeg-manifest.json or C:\path\ffmpeg-manifest.json"
              spellCheck={false}
            />
          </div>
          <div className="line-form__row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={() => void checkEngine()}
              disabled={engineBusy !== null || !manifestSource.trim()}
            >
              {engineBusy === 'check' ? <Loader2 className="spin" /> : <RefreshCw />} Check for updates
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void installEngine()}
              disabled={engineBusy !== null || !engineCheck?.available}
            >
              {engineBusy === 'install' ? <Loader2 className="spin" /> : <HardDriveDownload />} Install
              {engineCheck?.available ? ` ${engineCheck.latestVersion}` : ''}
            </button>
          </div>
          {engineCheck?.available ? (
            <div className="form-note" style={{ marginTop: 8 }}>
              <ShieldCheck />
              <span>
                {engineCheck.currentVersion} → {engineCheck.latestVersion}
                {engineCheck.downloadBytes > 0
                  ? ` · ${(engineCheck.downloadBytes / 1e6).toFixed(0)} MB`
                  : ''}
                . Checksums are verified before the managed copy replaces the bundled fallback.
              </span>
            </div>
          ) : null}
          {engineError ? (
            <div className="form-note form-note--warn" style={{ marginTop: 8 }}>
              <AlertTriangle />
              <span>{engineError}</span>
            </div>
          ) : null}
          <div className="faint" style={{ fontSize: '0.5938rem', marginTop: 4 }}>
            The bundled FFmpeg is immutable. Updates install into the app data directory and
            are used by probing, frames, rendered checks, and remuxing immediately.
          </div>
        </section>
      ) : null}
    </Modal>
  );
}
