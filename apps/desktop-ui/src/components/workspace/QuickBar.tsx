import {
  AudioLines,
  ArrowLeftRight,
  CheckCheck,
  Eraser,
  FileUp,
  History,
  Plus,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import { getToolsForMode } from '@subtitle-agent/ai-orchestrator';
import { useProjectStore } from '../../stores/projectStore.js';
import { useUiStore } from '../../stores/uiStore.js';

export function QuickBar() {
  const document = useProjectStore((state) => state.document);
  const selectedIds = useProjectStore((state) => state.selectedIds);
  const shiftSelected = useProjectStore((state) => state.shiftSelected);
  const fixOverlaps = useProjectStore((state) => state.fixOverlaps);
  const snapToSpeech = useProjectStore((state) => state.snapToSpeech);
  const clearUnusedStyles = useProjectStore((state) => state.clearUnusedStyles);
  const convertToAss = useProjectStore((state) => state.convertToAss);
  const addLine = useProjectStore((state) => state.addLine);
  const importSubtitle = useProjectStore((state) => state.importSubtitle);
  const createCheckpoint = useProjectStore((state) => state.createCheckpoint);
  const sources = useProjectStore((state) => state.sources);
  const touched = useProjectStore((state) => state.touched);
  const media = useProjectStore((state) => state.media);
  const isDemo = useProjectStore((state) => state.isDemo);
  const setInspectorTab = useUiStore((state) => state.setInspectorTab);
  const openDialog = useUiStore((state) => state.openDialog);
  const setDockTab = useUiStore((state) => state.setDockTab);
  const pushToast = useUiStore((state) => state.pushToast);

  const changeCount = Object.keys(touched).length;
  const hasSelection = selectedIds.length > 0;
  const toolCount = getToolsForMode(document.format, sources.length > 0).length;

  return (
    <div className="quickbar">
      <span className="quickbar__label">Quick actions</span>
      <div className="quickbar__group">
        <button
          type="button"
          className="btn"
          disabled={!hasSelection}
          onClick={() => shiftSelected(-100)}
          title="Shift selected lines 100 ms earlier"
        >
          <ArrowLeftRight /> −100 ms
        </button>
        <button
          type="button"
          className="btn"
          disabled={!hasSelection}
          onClick={() => shiftSelected(100)}
          title="Shift selected lines 100 ms later"
        >
          +100 ms
        </button>
        <button
          type="button"
          className="btn"
          onClick={fixOverlaps}
          title="Resolve overlapping dialogue cues. Layered signs and drawings keep their timing."
        >
          <CheckCheck /> Fix overlaps
        </button>
        <button
          type="button"
          className="btn"
          disabled={!media || isDemo}
          onClick={() => void snapToSpeech()}
          title="Align selected cues (or all cues) to detected speech edges. Local, no AI tokens."
        >
          <AudioLines /> Snap to speech
        </button>
      </div>
      <div className="quickbar__divider" />
      <div className="quickbar__group">
        <button
          type="button"
          className="btn"
          onClick={() => {
            addLine();
            setInspectorTab('line');
          }}
        >
          <Plus /> Add line
        </button>
        <button type="button" className="btn" onClick={() => void importSubtitle()}>
          <FileUp /> Import
        </button>
        <button
          type="button"
          className="btn"
          disabled={document.format !== 'ass'}
          onClick={clearUnusedStyles}
        >
          <Eraser /> Clean styles
        </button>
        {document.format === 'srt' ? (
          <button type="button" className="btn btn--primary" style={{ height: 27 }} onClick={convertToAss}>
            <Zap /> Convert to ASS
          </button>
        ) : null}
      </div>
      <div className="quickbar__divider" />
      <div className="quickbar__group">
        <button
          type="button"
          className="btn"
          onClick={() => {
            createCheckpoint('Manual checkpoint');
            openDialog('history');
          }}
        >
          <History /> Checkpoint
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setDockTab('agent');
            pushToast({
              title: 'Agent tools are mode-aware',
              message:
                document.format === 'ass'
                  ? `ASS mode exposes ${toolCount} tools, including shapes and sign typesetting.`
                  : 'SRT mode hides typesetting tools until you convert.',
              tone: 'info',
            });
          }}
        >
          <Sparkles /> {toolCount} tools
        </button>
      </div>
      <span className="quickbar__spacer" />
      {changeCount > 0 ? (
        <button
          type="button"
          className="btn quickbar__changes"
          onClick={() => {
            const first = Object.keys(touched)[0];
            if (first) useProjectStore.getState().focusEvent(first);
            setInspectorTab('diff');
          }}
        >
          <Wand2 /> Review {changeCount} change{changeCount === 1 ? '' : 's'}
        </button>
      ) : null}
      {document.format === 'srt' ? (
        <span className="chip chip--active">
          <Zap /> Lossy SRT mode
        </span>
      ) : null}
    </div>
  );
}
