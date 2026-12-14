import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CircleHelp,
  Image,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Square,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  PROMPT_TEMPLATES,
  isTemplateEnabled,
  type PromptTemplate,
} from '@subtitle-agent/ai-orchestrator';
import { useAgentStore, type AgentItem, type AgentToolView } from '../../stores/agentStore.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { formatDuration } from '../../lib/format.js';
import { Markdown } from './Markdown.js';

function StatusIcon({ status }: { status: AgentToolView['status'] }) {
  if (status === 'running') return <Loader2 className="spin" />;
  if (status === 'error') return <X />;
  if (status === 'approval') return <AlertTriangle />;
  return <Check />;
}

function ToolCard({ tool }: { tool: AgentToolView }) {
  const summary = Object.entries((tool.arguments ?? {}) as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : Array.isArray(value) ? `${value.length} items` : JSON.stringify(value)}`)
    .join(' · ');

  const text = tool.content
    ? tool.content.replace(/\s+/g, ' ').slice(0, 240) + (tool.content.length > 240 ? '…' : '')
    : null;

  return (
    <div className="tool">
      <div className="tool__head">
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
      </div>
      {text || tool.images ? (
        <div className="tool__body">
          {text ? <span>{text}</span> : null}
          {tool.images ? (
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
}

function ChatItem({ item }: { item: AgentItem }) {
  if (item.kind === 'tool') return <ToolCard tool={item.tool} />;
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
}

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

export function AgentPanel() {
  const items = useAgentStore((state) => state.items);
  const running = useAgentStore((state) => state.running);
  const aborting = useAgentStore((state) => state.aborting);
  const send = useAgentStore((state) => state.send);
  const stop = useAgentStore((state) => state.stop);
  const clearSession = useAgentStore((state) => state.clearSession);
  const status = useAgentStore((state) => state.status);
  const error = useAgentStore((state) => state.error);
  const usage = useAgentStore((state) => state.usage);
  const pendingApproval = useAgentStore((state) => state.pendingApproval);
  const dismissApproval = useAgentStore((state) => state.dismissApproval);
  const document = useProjectStore((state) => state.document);
  const isDemo = useProjectStore((state) => state.isDemo);
  const selectedIds = useProjectStore((state) => state.selectedIds);
  const focusToken = useUiStore((state) => state.promptFocusToken);
  const promptFocusToken = useUiStore((state) => state.promptFocusToken);
  const config = useSettingsStore((state) => state.config);
  const hasKey = useSettingsStore((state) => state.hasKey);
  const [draft, setDraft] = useState('');
  const [composerFocus, setComposerFocus] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (promptFocusToken === 0) return;
    textareaRef.current?.focus();
    setComposerFocus((value) => value + 1);
  }, [promptFocusToken]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [items, running]);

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
      <div className="dock__scroll" ref={scrollRef}>
        <div className="chat">
          <div className="chat__day">
            <span>Session</span>
            <span style={{ marginLeft: 'auto' }}>{document.events.length} lines in scope</span>
          </div>
          {items.map((item) => (
            <ChatItem item={item} key={item.id} />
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
          {pendingApproval ? (
            <div className="form-note form-note--warn">
              <AlertTriangle />
              <span>
                A destructive batch was blocked. Nothing was applied.{' '}
                <button type="button" className="toast__action" onClick={dismissApproval}>
                  Dismiss
                </button>
              </span>
            </div>
          ) : null}
          {error ? (
            <div className="form-note form-note--warn">
              <AlertTriangle />
              <span>{error}</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="composer">
        <div className="templates">
          {PROMPT_TEMPLATES.map((template) => (
            <TemplateButton template={template} onPick={pickTemplate} key={template.id} />
          ))}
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
        <div className="msg__meta" style={{ marginTop: 5, justifyContent: 'space-between' }}>
          <span>
            {status === 'needs_approval' ? 'Paused · approval required' : running ? 'Running' : ready ? 'Vision + tools ready' : 'Read-only until a model is connected'}
          </span>
          <span>
            {usage?.totalTokens ? `${usage.totalTokens.toLocaleString()} tokens` : `${formatDuration(0)} · 0 tokens`}
          </span>
        </div>
      </div>
    </div>
  );
}
