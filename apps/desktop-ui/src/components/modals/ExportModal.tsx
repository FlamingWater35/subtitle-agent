import { useMemo, useState } from 'react';
import { Check, Clipboard, Download, FileCode2, FileText, Info, TriangleAlert } from 'lucide-react';
import {
  convertAssToSrt,
  serializeAss,
  serializeSrt,
} from '@subtitle-agent/core-domain';
import { usePlatform } from '../../di/PlatformContext.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { Modal } from '../ui/Modal.js';
import { formatBytes, safeFilename } from '../../lib/format.js';

type ExportFormat = 'ass' | 'srt';

export function ExportModal() {
  const platform = usePlatform();
  const document = useProjectStore((state) => state.document);
  const subtitleName = useProjectStore((state) => state.subtitleName);
  const projectName = useProjectStore((state) => state.projectName);
  const closeDialog = useUiStore((state) => state.closeDialog);
  const pushToast = useUiStore((state) => state.pushToast);
  const [format, setFormat] = useState<ExportFormat>(document.format);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const initialBase = subtitleName.replace(/\.[^.]+$/, '') || safeFilename(projectName);
  const [baseName, setBaseName] = useState(initialBase);

  const output = useMemo(() => {
    if (format === 'ass') return serializeAss(document);
    return serializeSrt(convertAssToSrt(document));
  }, [document, format]);

  const srt = format === 'srt';
  const lineCount = srt
    ? document.events.filter((event) => !event.isComment).length
    : document.events.length;
  const bytes = new TextEncoder().encode(output).length;
  const preview = output.split('\n').slice(0, 72).join('\n');
  const warnings = srt
    ? [
        'SRT cannot carry styles, \\pos, layers, or override tags. Typeset signs will fall back to plain text.',
        'Comment lines are omitted; ASS animation and vector drawings are dropped.',
      ]
    : [
        document.preservedSections && Object.keys(document.preservedSections).length > 0
          ? `${Object.keys(document.preservedSections).length} unknown ASS section(s) are preserved verbatim.`
          : 'Every section is known; no preserved metadata to carry.',
      ];
  const fileName = `${safeFilename(baseName) || 'subtitles'}.${format}`;

  const save = async () => {
    setSaving(true);
    try {
      const result = await platform.files.saveText({
        suggestedName: fileName,
        extensions: [format],
        text: output,
      });
      if (result.saved) {
        pushToast({ title: 'Export ready', message: result.name, tone: 'success' });
        closeDialog();
      }
    } catch (error) {
      pushToast({
        title: 'Export failed',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    try {
      await platform.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      pushToast({ title: 'Copied to clipboard', message: `${lineCount} lines · ${fileName}`, tone: 'success' });
    } catch (error) {
      pushToast({
        title: 'Clipboard unavailable',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    }
  };

  return (
    <Modal
      title="Export subtitles"
      description="Deterministic serialization from the document model. ASS stays lossless."
      onClose={closeDialog}
      wide
      footer={
        <>
          <span className="modal__foot-note">
            <Info /> {formatBytes(bytes)} · {lineCount} lines · UTF-8
          </span>
          <span className="modal__foot-spacer" />
          <button type="button" className="btn btn--quiet" onClick={closeDialog}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={() => void copy()}>
            {copied ? <Check /> : <Clipboard />} {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={saving}>
            <Download /> {saving ? 'Exporting…' : `Export .${format}`}
          </button>
        </>
      }
    >
      <div className="export-layout">
        <div className="export-options">
          <div className="field">
            <span className="field-label">Format</span>
            <div className="segmented" role="group" aria-label="Export format">
              <button
                type="button"
                aria-pressed={format === 'ass'}
                onClick={() => {
                  setFormat('ass');
                  setBaseName((name) => name.replace(/\.srt$/i, ''));
                }}
              >
                <FileCode2 size={12} style={{ marginRight: 5 }} /> ASS
              </button>
              <button
                type="button"
                aria-pressed={format === 'srt'}
                onClick={() => {
                  setFormat('srt');
                  setBaseName((name) => name.replace(/\.ass$/i, ''));
                }}
              >
                <FileText size={12} style={{ marginRight: 5 }} /> SRT
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="export-name">File name</label>
            <input
              id="export-name"
              className="input input--mono"
              value={baseName}
              onChange={(event) => setBaseName(event.target.value)}
              spellCheck={false}
            />
            <span className="faint" style={{ fontSize: 9 }}>
              will export as {fileName}
            </span>
          </div>

          <div className="stats">
            <div className="stat">
              <div className="stat__value">{lineCount}</div>
              <div className="stat__label">Lines</div>
            </div>
            <div className="stat">
              <div className="stat__value">{formatBytes(bytes).replace(' KB', '')}</div>
              <div className="stat__label">{bytes >= 1024 ? 'KB size' : 'Bytes'}</div>
            </div>
            <div className="stat">
              <div className="stat__value">{Object.keys(document.styles).length}</div>
              <div className="stat__label">Styles</div>
            </div>
          </div>

          {warnings.map((warning) => (
            <div
              className={`form-note${srt ? ' form-note--warn' : ''}`}
              key={warning}
              style={{ marginTop: 2 }}
            >
              {srt ? <TriangleAlert /> : <Check />}
              <span>{warning}</span>
            </div>
          ))}

          <div className="form-note">
            <Info />
            <span>
              {format === 'ass'
                ? 'Script Info, styles, layers, tags, and preserved sections round-trip through the lossless parser.'
                : 'Converting to SRT is explicitly lossy. Keep the .ass export as your source of truth.'}
            </span>
          </div>
        </div>

        <div className="export-preview">
          <div className="export-preview__head">
            <FileCode2 size={11} /> {fileName} · first 72 lines
          </div>
          <pre>{preview || '— empty document —'}</pre>
        </div>
      </div>
    </Modal>
  );
}