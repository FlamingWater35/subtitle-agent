import { BookOpen, MessageSquare, Shapes } from 'lucide-react';
import { useUiStore } from '../../stores/uiStore.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useAgentStore } from '../../stores/agentStore.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { AgentPanel } from '../agent/AgentPanel.js';
import { GlossaryPanel } from '../glossary/GlossaryPanel.js';
import { SourcePanel } from '../source/SourcePanel.js';

export function Dock() {
  const tab = useUiStore((state) => state.dockTab);
  const setTab = useUiStore((state) => state.setDockTab);
  const openDialog = useUiStore((state) => state.openDialog);
  const glossary = useProjectStore((state) => state.glossary);
  const sources = useProjectStore((state) => state.sources);
  const running = useAgentStore((state) => state.running);
  const config = useSettingsStore((state) => state.config);
  const hasKey = useSettingsStore((state) => state.hasKey);

  const providerLabel = config.capabilities.vision ? config.name : 'Vision required';

  return (
    <aside className="dock" aria-label="Agent, glossary, and source panels">
      <div className="dock__tabs" role="tablist" aria-label="Workspace side panels">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'agent'}
          className={`dock__tab${tab === 'agent' ? ' dock__tab--active' : ''}`}
          onClick={() => setTab('agent')}
        >
          <MessageSquare /> Agent
          {running ? <span className="dock__tab-badge">live</span> : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'glossary'}
          className={`dock__tab${tab === 'glossary' ? ' dock__tab--active' : ''}`}
          onClick={() => setTab('glossary')}
        >
          <Shapes /> Glossary
          <span className="dock__tab-badge">{glossary.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'source'}
          className={`dock__tab${tab === 'source' ? ' dock__tab--active' : ''}`}
          onClick={() => setTab('source')}
        >
          <BookOpen /> Source
          <span className="dock__tab-badge">{sources.length}</span>
        </button>
      </div>

      <div className="dock__body" role="tabpanel">
        {tab === 'agent' ? <AgentPanel /> : tab === 'glossary' ? <GlossaryPanel /> : <SourcePanel />}
      </div>

      <div className="dock__footer">
        <button
          type="button"
          className="provider-pill"
          onClick={() => openDialog('settings')}
          title="Provider settings"
        >
          <span className={`provider-pill__status${hasKey && config.capabilities.vision ? ' provider-pill__status--ready' : ''}`} />
          <strong>{providerLabel}</strong>
          <span style={{ color: '#5d6678' }}>· {config.modelId}</span>
        </button>
        <span className="dock__footer-meta">
          {config.capabilities.toolCalling ? 'tool calling' : 'no tools'} · local first
        </span>
      </div>
    </aside>
  );
}