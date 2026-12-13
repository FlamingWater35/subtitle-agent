import { create } from 'zustand';
import {
  AGENT_TOOLS,
  buildSystemPrompt,
  getToolsForMode,
  messageText,
  preflightProvider,
  runAgent,
  textMessage,
  type AgentRunStatus,
  type AgentToolContext,
  type AgentToolEvent,
  type ChatMessage,
  type TokenUsage,
} from '@subtitle-agent/ai-orchestrator';
import { renderGlossaryContext, selectRelevantGlossary } from '@subtitle-agent/core-domain';
import { useProjectStore } from './projectStore.js';
import { useSettingsStore } from './settingsStore.js';
import { useUiStore } from './uiStore.js';

export interface AgentToolView extends AgentToolEvent {
  label: string;
}

export type AgentItem =
  | { id: string; kind: 'user' | 'assistant' | 'notice' | 'error'; text: string; meta?: string }
  | { id: string; kind: 'tool'; tool: AgentToolView };

const TOOL_LABELS: Record<string, string> = {
  get_project_overview: 'Read project overview',
  inspect_video_range: 'Inspected video range',
  inspect_frame: 'Inspected frame',
  query_subtitles: 'Queried subtitles',
  batch_edit_subtitles: 'Edited subtitles',
  shift_timing: 'Shifted timing',
  glossary_lookup: 'Looked up glossary',
  glossary_upsert: 'Updated glossary',
  search_source_material: 'Searched source material',
  manage_ass_styles: 'Managed ASS styles',
  apply_ass_typesetting: 'Applied typesetting',
  draw_ass_shape: 'Drew ASS shape',
  inspect_media_streams: 'Inspected embedded streams',
  load_embedded_subtitle: 'Loaded embedded subtitle',
  open_video_export: 'Prepared video export',
  create_checkpoint: 'Created checkpoint',
};

function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name.replace(/_/g, ' ');
}

function toolArgumentsSummary(args: unknown): string {
  if (args === null || args === undefined) return 'no arguments';
  if (typeof args !== 'object') return String(args);
  const entries = Object.entries(args as Record<string, unknown>).filter(
    ([, value]) => value !== undefined && value !== null && value !== '',
  );
  if (entries.length === 0) return 'no arguments';
  return entries
    .slice(0, 3)
    .map(([key, value]) => {
      const rendered =
        typeof value === 'string'
          ? value.replace(/\s+/g, ' ').slice(0, 36)
          : Array.isArray(value)
            ? `${value.length} item${value.length === 1 ? '' : 's'}`
            : JSON.stringify(value);
      return `${key}: ${rendered}`;
    })
    .join(' · ');
}

function itemId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

const WELCOME_ITEM: AgentItem = {
  id: 'session-welcome',
  kind: 'assistant',
  text:
    'This is a local demo session. Two sign cues already carry an agent edit — select line 06 or 11 and open the Diff tab to inspect them.\n\nConnect a vision-capable model in Settings to run live edits. Nothing leaves this machine until you do.',
  meta: 'Demo session',
};

interface AgentState {
  items: AgentItem[];
  providerMessages: ChatMessage[];
  running: boolean;
  aborting: boolean;
  error: string | null;
  status: AgentRunStatus | null;
  usage: TokenUsage | null;
  steps: number;
  pendingApproval: boolean;
  contextNotice: string | null;
  send(prompt: string): Promise<void>;
  stop(): void;
  clearSession(): void;
  dismissApproval(): void;
}

let controller: AbortController | null = null;

export const useAgentStore = create<AgentState>((set, get) => ({
  items: [WELCOME_ITEM],
  providerMessages: [],
  running: false,
  aborting: false,
  error: null,
  status: null,
  usage: null,
  steps: 0,
  pendingApproval: false,
  contextNotice: null,

  async send(prompt) {
    const text = prompt.trim();
    if (!text || get().running) return;
    const project = useProjectStore.getState();
    const platform = project.platform;
    if (!platform) return;
    if (!project.loaded) {
      useUiStore.getState().pushToast({
        title: 'Open a project first',
        message: 'Load the demo or a video before asking the agent to edit.',
        tone: 'warning',
      });
      return;
    }

    const settings = useSettingsStore;
    if (!settings.getState().initialized) await settings.getState().initialize();
    const config = settings.getState().config;
    const preflight = preflightProvider(config, settings.getState().hasKey);
    if (!preflight.ok) {
      useUiStore.getState().pushToast({
        title: 'Connect a vision model',
        message: preflight.reason ?? 'Choose a model in Settings.',
        tone: 'warning',
        actionLabel: 'Open settings',
        onAction: () => useUiStore.getState().openDialog('settings'),
      });
      useUiStore.getState().openDialog('settings');
      return;
    }

    const apiKey = (await platform.secrets.get(config.apiKeyRef).catch(() => null)) ?? '';
    const selected = project.document.events.filter((event) => project.selectedIds.includes(event.id));
    const batch = (selected.length > 0 ? selected : project.document.events.slice(0, 80)).map(
      (event) => event.rawText,
    );
    const relevant = selectRelevantGlossary(batch, project.glossary);
    const systemPrompt = buildSystemPrompt({
      mode: project.document.format,
      media: project.media,
      lineCount: project.document.events.length,
      glossaryContext: renderGlossaryContext(relevant),
      hasSources: project.sources.length > 0,
      host: platform.host.kind,
      selectedLineIds: project.selectedIds,
    });

    const toolContext: AgentToolContext = {
      getDocument: () => useProjectStore.getState().document,
      getGlossary: () => useProjectStore.getState().glossary,
      getMedia: () => useProjectStore.getState().media,
      getMediaFile: () => useProjectStore.getState().mediaFile,
      mediaEngine: platform.media,
      rag: project.sources.length > 0 ? platform.rag : null,
      sourceCount: project.sources.length,
      mode: project.document.format,
      allowDestructive: false,
      applyEdits: async (operations, reason) => {
        return useProjectStore.getState().applyAgentEdits(operations, reason, false);
      },
      upsertGlossary: async (entries) => {
        const result = useProjectStore.getState().upsertGlossary(
          entries.map((entry) => ({
            sourceTerm: entry.sourceTerm,
            targetTerm: entry.targetTerm,
            aliases: entry.aliases,
            category: entry.category,
            notes: entry.notes,
            preferredStyle: entry.preferredStyle,
          })),
        );
        return {
          entries: result.entries,
          rejected: result.rejected.length,
          conflicts: result.conflicts.map((conflict) => ({
            key: conflict.key,
            resolution: conflict.resolution,
          })),
        };
      },
      createCheckpoint: async (label) => {
        const checkpoint = useProjectStore.getState().createCheckpoint(label);
        return { id: checkpoint.id, label: checkpoint.label };
      },
      loadEmbeddedSubtitle: async (streamIndex) => {
        const result = await useProjectStore.getState().openEmbeddedSubtitle(streamIndex);
        if (!result) throw new Error('The embedded subtitle track could not be loaded.');
        return result;
      },
      openVideoExport: async (preset) => {
        useUiStore.getState().openVideoExport(preset);
      },
    };

    controller = new AbortController();
    const userItem: AgentItem = { id: itemId('user'), kind: 'user', text };
    set((state) => ({
      items: [...state.items, userItem],
      running: true,
      aborting: false,
      error: null,
      status: null,
      pendingApproval: false,
      contextNotice: null,
    }));

    const prior = get().providerMessages;
    const messages = [...prior, textMessage('user', text)];

    try {
      const result = await runAgent({
        provider: config,
        apiKey,
        http: platform.http,
        systemPrompt,
        messages,
        tools: getToolsForMode(project.document.format, project.sources.length > 0),
        toolContext,
        maxSteps: settings.getState().maxSteps,
        allowDestructive: false,
        signal: controller.signal,
        onEvent: (event) => {
          switch (event.type) {
            case 'assistant': {
              const content = messageText(event.message).trim();
              if (!content) break;
              set((state) => ({
                items: [
                  ...state.items,
                  {
                    id: itemId('assistant'),
                    kind: 'assistant',
                    text: content,
                    meta: `Step ${event.step}`,
                  },
                ],
              }));
              break;
            }
            case 'tool_started': {
              const view: AgentToolView = { ...event.tool, label: toolLabel(event.tool.name) };
              set((state) => ({
                items: [
                  ...state.items,
                  { id: `tool-${event.tool.callId}`, kind: 'tool', tool: view },
                ],
              }));
              break;
            }
            case 'tool_finished': {
              const view: AgentToolView = { ...event.tool, label: toolLabel(event.tool.name) };
              set((state) => ({
                items: state.items.map((item) =>
                  item.kind === 'tool' && item.id === `tool-${event.tool.callId}`
                    ? { ...item, tool: view }
                    : item,
                ),
              }));
              break;
            }
            case 'approval_required': {
              set({ pendingApproval: true });
              set((state) => ({
                items: [
                  ...state.items,
                  {
                    id: itemId('approval'),
                    kind: 'notice',
                    text: `Paused for approval. ${event.reason}`,
                    meta: 'Nothing was applied',
                  },
                ],
              }));
              break;
            }
            case 'compaction': {
              set({ contextNotice: `Compacted ${event.removedImages} images from context.` });
              break;
            }
            case 'usage': {
              set({ usage: event.cumulative });
              break;
            }
            case 'error': {
              set({ error: event.message });
              break;
            }
            case 'run_finished': {
              set({ steps: event.steps, usage: event.usage, status: event.status });
              break;
            }
            default:
              break;
          }
        },
      });

      set({
        running: false,
        aborting: false,
        providerMessages: result.messages,
        steps: result.steps,
        usage: result.usage,
        status: result.status,
      });

      if (result.status === 'needs_approval') {
        set({ pendingApproval: true });
        if (!get().items.some((item) => item.kind === 'notice' && item.text.includes('Paused for approval'))) {
          set((state) => ({
            items: [
              ...state.items,
              {
                id: itemId('approval'),
                kind: 'notice',
                text: 'Paused before a destructive batch. Nothing was applied. Ask for a smaller edit or review the affected lines first.',
                meta: 'Awaiting your decision',
              },
            ],
          }));
        }
      } else if (result.status === 'error') {
        set({ error: result.finalText || 'The provider returned an error.' });
      } else if (result.status === 'aborted') {
        set((state) => ({
          items: [
            ...state.items,
            {
              id: itemId('aborted'),
              kind: 'notice',
              text: 'Run stopped. Completed tool edits are preserved and can be undone.',
              meta: 'Stopped by you',
            },
          ],
        }));
      } else if (result.status === 'max_steps') {
        set((state) => ({
          items: [
            ...state.items,
            {
              id: itemId('max-steps'),
              kind: 'notice',
              text: `Stopped at the ${result.steps}-step limit. Review the changes, then continue with a narrower request.`,
              meta: 'Step limit',
            },
          ],
        }));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      set({
        running: false,
        aborting: false,
        error: message,
        status: 'error',
        items: [
          ...get().items,
          { id: itemId('error'), kind: 'error', text: message, meta: 'Run failed' },
        ],
      });
    } finally {
      controller = null;
    }
  },

  stop() {
    if (!controller) return;
    set({ aborting: true });
    controller.abort();
  },

  clearSession() {
    controller?.abort();
    controller = null;
    set({
      items: [WELCOME_ITEM],
      providerMessages: [],
      running: false,
      aborting: false,
      error: null,
      status: null,
      usage: null,
      steps: 0,
      pendingApproval: false,
      contextNotice: null,
    });
  },

  dismissApproval() {
    set({ pendingApproval: false });
  },
}));

export function agentToolCount(mode: 'srt' | 'ass', hasSources: boolean): number {
  return getToolsForMode(mode, hasSources).length;
}

export function allToolCount(): number {
  return AGENT_TOOLS.length;
}
