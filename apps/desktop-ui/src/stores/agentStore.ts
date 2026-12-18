import { create } from 'zustand';
import { startTransition } from 'react';
import {
  AGENT_TOOLS,
  buildSystemPrompt,
  findTool,
  getToolsForMode,
  messageText,
  preflightProvider,
  pruneHistoryImages,
  runAgent,
  textMessage,
  type AgentRunStatus,
  type AgentToolContext,
  type AgentToolEvent,
  type ChatMessage,
  type TokenUsage,
} from '@subtitle-agent/ai-orchestrator';
import type { PlatformPorts } from '@subtitle-agent/platform-ports';
import { GOOGLE_FONTS, searchGoogleFonts } from '../lib/google-fonts.js';
import { renderGlossaryContext, selectRelevantGlossary } from '@subtitle-agent/core-domain';
import { useProjectStore } from './projectStore.js';
import { useSettingsStore } from './settingsStore.js';
import { useUiStore } from './uiStore.js';

export interface AgentToolView extends AgentToolEvent {
  label: string;
}

export interface AgentApproval {
  reason: string;
  tool: AgentToolView | null;
}

export interface AgentRetryNoticeView {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  message: string;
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
  get_audio_activity: 'Read audio activity',
  snap_timing_to_speech: 'Snapped timing to speech',
  fix_overlaps: 'Fixed overlaps',
  glossary_lookup: 'Looked up glossary',
  glossary_upsert: 'Updated glossary',
  search_source_material: 'Searched source material',
  manage_ass_styles: 'Managed ASS styles',
  list_fonts: 'Listed available fonts',
  apply_ass_typesetting: 'Applied typesetting',
  draw_ass_shape: 'Drew ASS shape',
  inspect_media_streams: 'Inspected embedded streams',
  load_embedded_subtitle: 'Loaded embedded subtitle',
  open_video_export: 'Prepared video export',
  create_checkpoint: 'Created checkpoint',
  clean_unused_styles: 'Cleaned unused styles',
  convert_to_ass: 'Converted to ASS',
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

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(finish);
    }
    setTimeout(finish, 50);
  });
}

function createToolContext(platform: PlatformPorts, allowDestructive: boolean): AgentToolContext {
  return {
    getDocument: () => useProjectStore.getState().document,
    getGlossary: () => useProjectStore.getState().glossary,
    getMedia: () => useProjectStore.getState().media,
    getMediaFile: () => useProjectStore.getState().mediaFile,
    mediaEngine: platform.media,
    rag: useProjectStore.getState().sources.length > 0 ? platform.rag : null,
    sourceCount: useProjectStore.getState().sources.length,
    mode: useProjectStore.getState().document.format,
    allowDestructive,
    applyEdits: async (operations, reason) => {
      return useProjectStore.getState().applyAgentEdits(operations, reason, allowDestructive);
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
    searchFonts: async ({ query, source, limit }) => {
      const installedRaw =
        source === 'catalog'
          ? []
          : await platform.fonts.listInstalled().catch(() => []);
      const needle = query?.trim().toLowerCase() ?? '';
      const rank = (family: string) => {
        if (!needle) return 2;
        const name = family.toLowerCase();
        if (name === needle) return 0;
        if (name.startsWith(needle)) return 1;
        return 2;
      };
      const installedMatches = installedRaw
        .filter((font) => !needle || font.family.toLowerCase().includes(needle))
        .sort(
          (a, b) =>
            rank(a.family) - rank(b.family) || a.family.localeCompare(b.family),
        );
      const catalogMatches =
        source === 'system'
          ? []
          : searchGoogleFonts(query ?? '', GOOGLE_FONTS.length);
      return {
        installed: installedMatches.slice(0, limit),
        catalog: catalogMatches.slice(0, limit).map((font) => ({
          family: font.family,
          category: font.category,
        })),
        installedTotal: installedMatches.length,
        catalogTotal: catalogMatches.length,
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
    convertSrtToAss: async () => {
      useProjectStore.getState().convertToAss();
      return { lineCount: useProjectStore.getState().document.events.length };
    },
    openVideoExport: async (preset) => {
      useUiStore.getState().openVideoExport(preset);
    },
  };
}

interface AgentState {
  items: AgentItem[];
  providerMessages: ChatMessage[];
  running: boolean;
  aborting: boolean;
  error: string | null;
  status: AgentRunStatus | null;
  usage: TokenUsage | null;
  /** Sum of successful provider request durations for the current run. */
  requestMs: number;
  steps: number;
  pendingApproval: AgentApproval | null;
  approvalBusy: boolean;
  contextNotice: string | null;
  retryNotice: AgentRetryNoticeView | null;
  lastPrompt: string | null;
  send(prompt: string): Promise<void>;
  retry(): Promise<void>;
  stop(): void;
  clearSession(): void;
  approvePending(): Promise<void>;
  rejectPending(): void;
}

let controller: AbortController | null = null;

type AgentSet = (
  partial: Partial<AgentState> | ((state: AgentState) => Partial<AgentState>),
) => void;
type AgentGet = () => AgentState;

async function executeRun(
  set: AgentSet,
  get: AgentGet,
  prompt: string,
  resume: boolean,
): Promise<void> {
  const text = prompt.trim();
  if (!text || get().running) return;
  if (resume && (!get().error || get().providerMessages.length === 0)) return;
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

  const allowDestructive = settings.getState().autoApproveDestructive;
  const toolContext = createToolContext(platform, allowDestructive);

  controller = new AbortController();
  let messages: ChatMessage[] = [];
  if (resume) {
    messages = pruneHistoryImages(get().providerMessages).messages;
    set({
      running: true,
      aborting: false,
      error: null,
      status: null,
      retryNotice: null,
      pendingApproval: null,
      approvalBusy: false,
      contextNotice: null,
      usage: null,
      requestMs: 0,
    });
  } else {
    const userItem: AgentItem = { id: itemId('user'), kind: 'user', text };
    set((state) => ({
      items: [...state.items, userItem],
      running: true,
      aborting: false,
      error: null,
      status: null,
      retryNotice: null,
      pendingApproval: null,
      approvalBusy: false,
      contextNotice: null,
      usage: null,
      requestMs: 0,
      lastPrompt: text,
    }));
  }
  // Let the new message, error clearing, or running indicator paint before the
  // provider request starts. The network is off-main-thread; this only removes
  // the single-frame hitch from starting a long run.
  await nextPaint();
  if (!resume) {
    // Earlier turns keep their text summaries, but old screenshots should not
    // be re-sent on every new request. The agent can always inspect again.
    const prior = pruneHistoryImages(get().providerMessages).messages;
    messages = [...prior, textMessage('user', text)];
  }
  set({ providerMessages: messages });

  try {
    const result = await runAgent({
      provider: config,
      apiKey,
      http: platform.http,
      systemPrompt,
      messages,
      tools: getToolsForMode(project.document.format, project.sources.length > 0),
      toolContext,
      maxSteps: settings.getState().runGuardEnabled ? settings.getState().maxSteps : null,
      allowDestructive,
      signal: controller.signal,
      onEvent: (event) => {
        switch (event.type) {
          case 'assistant': {
            const content = messageText(event.message).trim();
            set({ retryNotice: null });
            if (!content) break;
            startTransition(() => {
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
            });
            break;
          }
          case 'tool_started': {
            const view: AgentToolView = { ...event.tool, label: toolLabel(event.tool.name) };
            startTransition(() => {
              set((state) => ({
                items: [
                  ...state.items,
                  { id: `tool-${event.tool.callId}`, kind: 'tool', tool: view },
                ],
              }));
            });
            break;
          }
          case 'tool_finished': {
            const view: AgentToolView = { ...event.tool, label: toolLabel(event.tool.name) };
            startTransition(() => {
              set((state) => ({
                items: state.items.map((item) =>
                  item.kind === 'tool' && item.id === `tool-${event.tool.callId}`
                    ? { ...item, tool: view }
                    : item,
                ),
              }));
            });
            break;
          }
          case 'approval_required': {
            set({
              pendingApproval: {
                reason: event.reason,
                tool: { ...event.tool, label: toolLabel(event.tool.name) },
              },
            });
            break;
          }
          case 'compaction': {
            set({ contextNotice: `Compacted ${event.removedImages} images from context.` });
            break;
          }
          case 'retry': {
            set({
              retryNotice: {
                attempt: event.attempt,
                maxAttempts: event.maxAttempts,
                delayMs: event.delayMs,
                message: event.message,
              },
              error: null,
            });
            break;
          }
          case 'usage': {
            set((state) => ({
              usage: event.cumulative,
              requestMs: state.requestMs + event.requestMs,
              retryNotice: null,
            }));
            break;
          }
          case 'error': {
            set({ error: event.message, retryNotice: null });
            break;
          }
          case 'run_finished': {
            set({ steps: event.steps, usage: event.usage, status: event.status, retryNotice: null });
            break;
          }
          default:
            break;
        }
      },
    });

    set((state) => ({
      running: false,
      aborting: false,
      retryNotice: null,
      // The system prompt is rebuilt for every run, so only the conversation
      // turns are persisted between runs.
      providerMessages: result.messages.filter((message) => message.role !== 'system'),
      steps: result.steps,
      usage: result.usage,
      status: result.status,
      error: result.status === 'error' ? (result.finalText || 'The provider returned an error.') : state.error,
    }));

    if (result.status === 'needs_approval') {
      if (!get().pendingApproval) {
        set({
          pendingApproval: {
            reason:
              result.finalText ||
              'This edit needs approval before it can be applied. Nothing was changed.',
            tool: null,
          },
        });
      }
    } else if (result.status === 'error') {
      const message = result.finalText || 'The provider returned an error.';
      set((state) => ({
        error: message,
        items: [
          ...state.items,
          { id: itemId('error'), kind: 'error', text: message, meta: 'Run failed' },
        ],
      }));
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
            text: `Stopped at the ${result.steps}-step run guard. Review the changes, then continue with a narrower request or adjust the run guard in Settings.`,
            meta: 'Step limit',
          },
        ],
      }));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    set((state) => ({
      running: false,
      aborting: false,
      retryNotice: null,
      error: message,
      status: 'error',
      items: [
        ...state.items,
        { id: itemId('error'), kind: 'error', text: message, meta: 'Run failed' },
      ],
    }));
  } finally {
    controller = null;
  }
}

export const useAgentStore = create<AgentState>((set, get) => ({
  items: [],
  providerMessages: [],
  running: false,
  aborting: false,
  error: null,
  status: null,
  usage: null,
  requestMs: 0,
  steps: 0,
  pendingApproval: null,
  approvalBusy: false,
  contextNotice: null,
  retryNotice: null,
  lastPrompt: null,

  send(prompt) {
    return executeRun(set, get, prompt, false);
  },

  retry() {
    return executeRun(set, get, get().lastPrompt ?? '', true);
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
      items: [],
      providerMessages: [],
      running: false,
      aborting: false,
      error: null,
      status: null,
      usage: null,
      requestMs: 0,
      steps: 0,
      pendingApproval: null,
      approvalBusy: false,
      contextNotice: null,
      retryNotice: null,
      lastPrompt: null,
    });
  },

  async approvePending() {
    const approval = get().pendingApproval;
    if (!approval?.tool || get().approvalBusy) return;
    const platform = useProjectStore.getState().platform;
    if (!platform) {
      useUiStore.getState().pushToast({
        title: 'Platform is not ready',
        message: 'Reopen the project and try the approval again.',
        tone: 'warning',
      });
      return;
    }

    const tool = approval.tool;
    set({ approvalBusy: true });
    try {
      const definition = findTool(
        tool.name,
        useProjectStore.getState().document.format,
        useProjectStore.getState().sources.length > 0,
      );
      if (!definition) throw new Error(`The ${tool.name} tool is no longer available.`);
      const parsed = definition.schema.safeParse(tool.arguments ?? {});
      if (!parsed.success) {
        throw new Error(
          parsed.error.issues
            .slice(0, 4)
            .map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`)
            .join('; '),
        );
      }

      const started = Date.now();
      const result = await definition.execute(parsed.data, createToolContext(platform, true));
      if (result.requiresApproval) {
        throw new Error('The edit still requires approval. Review the project and try again.');
      }
      const nextTool: AgentToolView = {
        ...tool,
        status: result.isError ? 'error' : 'ok',
        content: result.content,
        images: result.images?.length ?? 0,
        imagePreviews: result.images?.map((image) => ({
          dataUrl: image.dataUrl,
          alt: image.alt ?? 'Tool image',
        })),
        meta: result.meta,
        durationMs: Date.now() - started,
      };
      set((state) => ({
        approvalBusy: false,
        pendingApproval: null,
        status: null,
        items: [
          ...state.items.map((item) =>
            item.kind === 'tool' && item.id === `tool-${tool.callId}`
              ? { ...item, tool: nextTool }
              : item,
          ),
          {
            id: itemId('approved'),
            kind: 'notice',
            text: result.isError
              ? `Approval failed. ${result.content}`
              : 'Approved once. The pending edit was applied.',
            meta: result.isError ? 'Nothing was applied' : 'Undo remains available',
          },
        ],
        providerMessages: state.providerMessages.map((message) =>
          message.role === 'tool' && message.toolCallId === tool.callId
            ? {
                ...message,
                content: [
                  {
                    type: 'text' as const,
                    text: result.isError
                      ? `The user approved the edit, but it failed: ${result.content}`
                      : `The user approved the pending edit. Result:\n${result.content}`,
                  },
                ],
                isError: result.isError ?? false,
              }
            : message,
        ),
      }));
    } catch (error) {
      set({ approvalBusy: false });
      useUiStore.getState().pushToast({
        title: 'Could not apply the approved edit',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    }
  },

  rejectPending() {
    const approval = get().pendingApproval;
    if (!approval) return;
    const callId = approval.tool?.callId;
    set((state) => ({
      pendingApproval: null,
      approvalBusy: false,
      status: null,
      items: [
        ...state.items.map((item) =>
          item.kind === 'tool' && callId && item.id === `tool-${callId}`
            ? {
                ...item,
                tool: {
                  ...item.tool,
                  status: 'rejected' as const,
                  content: 'Rejected by you. No changes were applied.',
                },
              }
            : item,
        ),
        {
          id: itemId('rejected'),
          kind: 'notice',
          text: 'Approval rejected. Nothing was applied.',
          meta: 'Ask the agent for a safer edit',
        },
      ],
      providerMessages: state.providerMessages.map((message) =>
        message.role === 'tool' && callId && message.toolCallId === callId
          ? {
              ...message,
              content: [
                {
                  type: 'text' as const,
                  text: 'The user rejected this destructive edit. No changes were applied. Propose a safer edit or ask what to change.',
                },
              ],
              isError: false,
            }
          : message,
      ),
    }));
  },
}));

export function agentToolCount(mode: 'srt' | 'ass', hasSources: boolean): number {
  return getToolsForMode(mode, hasSources).length;
}

export function allToolCount(): number {
  return AGENT_TOOLS.length;
}
