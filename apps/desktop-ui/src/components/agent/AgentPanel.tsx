import { memo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  CircleHelp,
  Image,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  RotateCcw,
  ShieldAlert,
  Square,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  PROMPT_TEMPLATES,
  isTemplateEnabled,
  type PromptTemplate,
  type TokenUsage,
} from '@subtitle-agent/ai-orchestrator';
import {
  useAgentStore,
  type AgentItem,
  type AgentRetryNoticeView,
  type AgentToolView,
} from '../../stores/agentStore.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { computeUsageStats } from '../../lib/usage-stats.js';
import { Markdown } from './Markdown.js';

function StatusIcon({ status }: { status: AgentToolView['status'] }) {
  if (status === 'running') return <Loader2 className="spin" />;
  if (status === 'error' || status === 'rejected') return <X />;
  if (status === 'approval') return <AlertTriangle />;
  return <Check />;
}

type ToolImage = { dataUrl: string; alt: string };

const ToolCard = memo(function ToolCard({
  tool,
  onOpenImage,
}: {
  tool: AgentToolView;
  onOpenImage: (image: ToolImage) => void;
}) {
  const collapsible = tool.name === 'inspect_video_range' || tool.name === 'inspect_frame';
  const [open, setOpen] = useState(!collapsible);
  useEffect(() => {
    if (tool.status === 'approval' || tool.status === 'error') setOpen(true);
  }, [tool.status]);
  const summary = Object.entries((tool.arguments ?? {}) as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : Array.isArray(value) ? `${value.length} items` : JSON.stringify(value)}`)
    .join(' · ');

  const previews = tool.imagePreviews ?? [];

  return (
    <div className={`tool${open ? ' tool--open' : ''}`}>
      <button
        type="button"
        className="tool__head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="tool__icon">
          {tool.name.startsWith('inspect') ? <Image /> : <Sparkles />}
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="tool__name">{tool.label}</div>
          <div className="tool__args">{summary || 'no arguments'}</div>
        </div>
        <span className={`tool__status tool__status--${tool.status}`}>
          <StatusIcon status={tool.status} />
          {tool.status}
          {tool.durationMs ? ` · ${tool.durationMs} ms` : ''}
        </span>
        <ChevronDown className={`tool__chevron${open ? ' tool__chevron--open' : ''}`} />
      </button>
      {open && (tool.content || tool.images) ? (
        <div className="tool__body">
          {tool.content ? <div className="tool__content">{tool.content}</div> : null}
          {previews.length > 0 ? (
            <>
              <div className={`tool__images${previews.length === 1 ? ' tool__images--single' : ''}`}>
                {previews.map((image, index) => (
                  <button
                    type="button"
                    className="tool__image-btn"
                    onClick={() => onOpenImage(image)}
                    aria-label={`Open ${image.alt || `image ${index + 1}`}`}
                    key={`${image.alt}-${index}`}
                  >
                    <img src={image.dataUrl} alt={image.alt} loading="lazy" decoding="async" />
                  </button>
                ))}
              </div>
              <div className="msg__meta" style={{ marginTop: 6 }}>
                <Image size={9} /> {previews.length} image{previews.length === 1 ? '' : 's'} returned
              </div>
            </>
          ) : tool.images ? (
            <>
              <div className="tool__sheet" aria-label={`${tool.images} produced frames`}>
                {Array.from({ length: Math.min(9, Math.max(1, tool.images)) }).map((_, index) => (
                  <div className="tool__thumb" data-t={`#${index + 1}`} key={index} />
                ))}
              </div>
              <div className="msg__meta" style={{ marginTop: 6 }}>
                <Image size={9} /> {tool.images} image{tool.images === 1 ? '' : 's'} returned · contact sheet
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

const ChatItem = memo(function ChatItem({
  item,
  onOpenImage,
}: {
  item: AgentItem;
  onOpenImage: (image: ToolImage) => void;
}) {
  if (item.kind === 'tool') return <ToolCard tool={item.tool} onOpenImage={onOpenImage} />;
  if (item.kind === 'notice') {
    return (
      <div className="form-note">
        <AlertTriangle />
        <span>
          {item.text}
          {item.meta ? <span className="faint"> · {item.meta}</span> : null}
        </span>
      </div>
    );
  }
  if (item.kind === 'error') {
    return (
      <div className="form-note form-note--warn">
        <AlertTriangle />
        <span>
          {item.text}
          {item.meta ? <div className="faint" style={{ marginTop: 3 }}>{item.meta}</div> : null}
        </span>
      </div>
    );
  }
  if (item.kind === 'user') {
    return (
      <div className="msg msg--user">
        <div className="msg__role">You</div>
        <div className="msg__bubble">{item.text}</div>
      </div>
    );
  }
  return (
    <div className="msg msg--assistant">
      <div className="msg__role msg__role--assistant">
        <span className="msg__role-dot" /> Agent {item.meta ? <span className="faint">· {item.meta}</span> : null}
      </div>
      <div className="msg__text">
        <Markdown>{item.text}</Markdown>
      </div>
    </div>
  );
});

function TemplateButton({
  template,
  onPick,
}: {
  template: PromptTemplate;
  onPick: (template: PromptTemplate) => void;
}) {
  const mode = useProjectStore((state) => state.document.format);
  const selectedIds = useProjectStore((state) => state.selectedIds);
  const enabled = isTemplateEnabled(template, mode);
  return (
    <button
      type="button"
      className="template"
      disabled={!enabled}
      title={
        enabled
          ? template.description
          : 'Requires ASS mode — convert to ASS to enable visual typesetting.'
      }
      onClick={() => onPick(template)}
    >
      <span className="template__title">
        <Wand2 /> {template.title}
      </span>
      <span className="template__desc">
        {enabled ? template.description : 'Requires ASS · convert to enable typesetting'}
      </span>
      {!enabled ? <span className="sr-only">Requires ASS mode</span> : null}
      {enabled && selectedIds.length > 0 ? (
        <span className="sr-only">{selectedIds.length} selected</span>
      ) : null}
    </button>
  );
}

function ImageLightbox({ image, onClose }: { image: ToolImage; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={image.alt || 'Tool image'}
      onClick={onClose}
    >
      <button type="button" className="image-lightbox__close" onClick={onClose} aria-label="Close">
        <X />
      </button>
      <img src={image.dataUrl} alt={image.alt} onClick={(event) => event.stopPropagation()} />
      {image.alt ? <div className="image-lightbox__caption">{image.alt}</div> : null}
    </div>,
    document.body,
  );
}

export function AgentRetryNotice({ retry }: { retry: AgentRetryNoticeView }) {
  const nextAttempt = Math.min(retry.maxAttempts, retry.attempt + 1);
  const delaySeconds = retry.delayMs / 1000;
  const timing =
    retry.delayMs <= 0
      ? 'Retrying request now'
      : `Retrying request in ${delaySeconds >= 10 ? Math.ceil(delaySeconds) : delaySeconds.toFixed(1)}s`;
  return (
    <div className="retry-notice" role="status" aria-live="polite" data-testid="agent-retry">
      <Loader2 className="spin" />
      <div className="retry-notice__body">
        <strong>{timing}</strong>
        <span>
          Attempt {nextAttempt} of {retry.maxAttempts} · {retry.message}
        </span>
      </div>
    </div>
  );
}

export function AgentErrorNotice({
  error,
  onRetry,
}: {
  error: string;
  onRetry?: () => void;
}) {
  return (
    <div className="retry-notice retry-notice--error" role="alert" data-testid="agent-error">
      <AlertTriangle />
      <div className="retry-notice__body">
        <strong>Request failed</strong>
        <span>{error}</span>
      </div>
      {onRetry ? (
        <button type="button" className="btn btn--sm retry-notice__action" onClick={onRetry}>
          <RotateCcw /> Retry
        </button>
      ) : null}
    </div>
  );
}

export function AgentPanel() {
  const items = useAgentStore((state) => state.items);
  const running = useAgentStore((state) => state.running);
  const aborting = useAgentStore((state) => state.aborting);
  const send = useAgentStore((state) => state.send);
  const stop = useAgentStore((state) => state.stop);
  const clearSession = useAgentStore((state) => state.clearSession);
  const retry = useAgentStore((state) => state.retry);
  const retryNotice = useAgentStore((state) => state.retryNotice);
  const lastPrompt = useAgentStore((state) => state.lastPrompt);
  const status = useAgentStore((state) => state.status);
  const error = useAgentStore((state) => state.error);
  const usage = useAgentStore((state) => state.usage);
  const requestMs = useAgentStore((state) => state.requestMs);
  const pendingApproval = useAgentStore((state) => state.pendingApproval);
  const approvalBusy = useAgentStore((state) => state.approvalBusy);
  const approvePending = useAgentStore((state) => state.approvePending);
  const rejectPending = useAgentStore((state) => state.rejectPending);
  const document = useProjectStore((state) => state.document);
  const isDemo = useProjectStore((state) => state.isDemo);
  const selectedIds = useProjectStore((state) => state.selectedIds);
  const focusToken = useUiStore((state) => state.promptFocusToken);
  const promptFocusToken = useUiStore((state) => state.promptFocusToken);
  const quickPromptsOpen = useUiStore((state) => state.quickPromptsOpen);
  const toggleQuickPrompts = useUiStore((state) => state.toggleQuickPrompts);
  const config = useSettingsStore((state) => state.config);
  const hasKey = useSettingsStore((state) => state.hasKey);
  const autoApprove = useSettingsStore((state) => state.autoApproveDestructive);
  const setAutoApprove = useSettingsStore((state) => state.setAutoApproveDestructive);
  const [draft, setDraft] = useState('');
  const [composerFocus, setComposerFocus] = useState(0);
  const [lightbox, setLightbox] = useState<ToolImage | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [hasNew, setHasNew] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastCountRef = useRef(items.length);
  const scrollFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (promptFocusToken === 0) return;
    textareaRef.current?.focus();
    setComposerFocus((value) => value + 1);
  }, [promptFocusToken]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const grew = items.length > lastCountRef.current;
    lastCountRef.current = items.length;
    if (atBottom) {
      // Keep up with streaming updates without stacking smooth-scroll animations;
      // reserve the animated jump for explicit "Jump to latest" clicks.
      if (grew) {
        if (running) element.scrollTop = element.scrollHeight;
        else element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
      }
    } else if (grew) {
      setHasNew(true);
    }
  }, [items, running, atBottom]);

  useEffect(() => {
    return () => {
      if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);
    };
  }, []);

  const handleScroll = () => {
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      const element = scrollRef.current;
      if (!element) return;
      const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
      setAtBottom(nearBottom);
      if (nearBottom) setHasNew(false);
    });
  };

  const jumpToLatest = () => {
    const element = scrollRef.current;
    setAtBottom(true);
    setHasNew(false);
    element?.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
  };

  const submit = () => {
    if (running || !draft.trim()) return;
    const text = draft;
    setDraft('');
    void send(text);
  };

  const pickTemplate = (template: PromptTemplate) => {
    setDraft(
      template.build({
        selectedIds,
        lineCount: document.events.length,
        mode: document.format,
      }),
    );
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const ready = hasKey && config.capabilities.vision && config.capabilities.toolCalling;

  return (
    <div className="dock__body" style={{ minHeight: 0 }}>
      <div className="dock__scroll" ref={scrollRef} onScroll={handleScroll}>
        <div className="chat">
          <div className="chat__day">
            <span>Session</span>
            <span style={{ marginLeft: 'auto' }}>{document.events.length} lines in scope</span>
          </div>
          {items.map((item) => (
            <ChatItem item={item} key={item.id} onOpenImage={setLightbox} />
          ))}
          {items.length === 0 ? (
            <div className="chat__empty-hint">
              {isDemo ? (
                <>
                  <strong>Demo project</strong>
                  <br />
                  Two sign cues already carry an agent edit. Select line 06 or 11 and open the Diff
                  tab to inspect them, or connect a provider in Settings to run live edits.
                </>
              ) : (
                <>
                  <strong>Suggested starting points</strong>
                  <br />
                  Use a template below, or describe the edit. The agent reads subtitles before it
                  writes, and every batch returns through the sanitizer.
                </>
              )}
            </div>
          ) : null}
          {running ? (
            <div className="msg__meta">
              <Loader2 size={10} className="spin" /> Agent working · step activity appears above
            </div>
          ) : null}
          {!ready ? (
            <div className="form-note form-note--warn">
              <CircleHelp />
              <span>
                No vision model connected. Open Settings and add a provider to run live tool calls.
              </span>
            </div>
          ) : null}
        </div>
        {!atBottom ? (
          <button type="button" className="chat__jump" onClick={jumpToLatest}>
            <ArrowDown />
            {hasNew ? 'New activity' : 'Jump to latest'}
          </button>
        ) : null}
      </div>

      {retryNotice ? <AgentRetryNotice retry={retryNotice} /> : null}
      {error && !running ? (
        <AgentErrorNotice
          error={error}
          onRetry={lastPrompt ? () => void retry() : undefined}
        />
      ) : null}

      {pendingApproval ? (
        <div className="approval" role="alertdialog" aria-label="Approval needed">
          <div className="approval__head">
            <ShieldAlert />
            <span>Approval needed</span>
            {pendingApproval.tool ? (
              <span className="approval__tool">{pendingApproval.tool.label}</span>
            ) : null}
          </div>
          <div className="approval__reason">{pendingApproval.reason}</div>
          {pendingApproval.tool?.meta?.deletedCount ? (
            <div className="approval__meta">
              Deletes {String(pendingApproval.tool.meta.deletedCount)} line
              {String(pendingApproval.tool.meta.deletedCount) === '1' ? '' : 's'}
            </div>
          ) : null}
          <div className="approval__actions">
            {pendingApproval.tool ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => void approvePending()}
                disabled={approvalBusy}
              >
                {approvalBusy ? <Loader2 className="spin" /> : <Check />}
                Approve once
              </button>
            ) : null}
            <button type="button" className="btn btn--sm" onClick={rejectPending}>
              Reject
            </button>
            <label className="switch approval__auto">
              <input
                type="checkbox"
                checked={autoApprove}
                onChange={(event) => setAutoApprove(event.target.checked)}
              />
              Auto-approve future runs
            </label>
          </div>
        </div>
      ) : null}

      <div className="composer">
        <div className="quick-prompts">
          <button
            type="button"
            className="prompts-toggle"
            aria-expanded={quickPromptsOpen}
            aria-controls="quick-prompts-panel"
            aria-label={quickPromptsOpen ? 'Collapse quick prompts' : 'Expand quick prompts'}
            onClick={toggleQuickPrompts}
          >
            <Wand2 />
            <span>Quick prompts</span>
            <span className="prompts-toggle__count">{PROMPT_TEMPLATES.length}</span>
            <ChevronDown
              className={`prompts-toggle__chevron${quickPromptsOpen ? ' prompts-toggle__chevron--open' : ''}`}
            />
          </button>
          {quickPromptsOpen ? (
            <div className="templates" id="quick-prompts-panel">
              {PROMPT_TEMPLATES.map((template) => (
                <TemplateButton template={template} onPick={pickTemplate} key={template.id} />
              ))}
            </div>
          ) : null}
        </div>

        <div className="composer__box" style={{ marginTop: 7 }}>
          <label htmlFor="agent-prompt" className="sr-only">
            Ask the agent
          </label>
          <textarea
            id="agent-prompt"
            ref={textareaRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder="Ask the agent to fix timing, translate, typeset a sign…"
            rows={2}
            data-focus-token={composerFocus}
          />
          <div className="composer__bar">
            <button
              type="button"
              className="icon-btn"
              style={{ width: 23, height: 23 }}
              aria-label="Attach source material"
              title="Attach source material"
              onClick={() => useUiStore.getState().setDockTab('source')}
            >
              <Paperclip />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 23, height: 23 }}
              aria-label="New agent session"
              title="New session"
              onClick={clearSession}
            >
              <MessageSquarePlus />
            </button>
            <span className="composer__hint">
              {selectedIds.length > 0 ? `${selectedIds.length} selected` : 'whole script'} · Enter to send
            </span>
            <span className="composer__spacer" />
            {running ? (
              <button
                type="button"
                className="composer__send composer__stop"
                aria-label="Stop agent"
                title="Stop agent"
                onClick={stop}
              >
                {aborting ? <Loader2 className="spin" /> : <Square />}
              </button>
            ) : (
              <button
                type="button"
                className="composer__send"
                aria-label="Send message"
                title="Send"
                disabled={!draft.trim()}
                onClick={submit}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </div>
        <div
          className="msg__meta"
          style={{ marginTop: 5, justifyContent: 'space-between', flexWrap: 'wrap' }}
        >
          <span>
            {status === 'needs_approval' ? 'Paused · approval required' : running ? 'Running' : ready ? 'Vision + tools ready' : 'Read-only until a model is connected'}
          </span>
          <AgentUsageStats usage={usage} requestMs={requestMs} />
        </div>
      </div>
      {lightbox ? <ImageLightbox image={lightbox} onClose={() => setLightbox(null)} /> : null}
    </div>
  );
}

export function AgentUsageStats({
  usage,
  requestMs,
}: {
  usage: TokenUsage | null;
  requestMs: number;
}) {
  const stats = computeUsageStats(usage, requestMs);
  return (
    <span
      className="agent-usage-stats"
      title="Output tokens per second over successful request time (retry waits excluded). Cache hit is the share of input tokens served from the provider prompt cache."
    >
      {stats.tokens} · {stats.speed ?? '— tok/s'} · {stats.cache}
    </span>
  );
}
