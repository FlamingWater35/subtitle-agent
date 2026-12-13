import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clipboard,
  Download,
  FileCode2,
  FileText,
  Film,
  Info,
  Layers,
  Plus,
  TriangleAlert,
  X,
} from 'lucide-react';
import {
  convertAssToSrt,
  convertSrtToAss,
  serializeAss,
  serializeSrt,
} from '@subtitle-agent/core-domain';
import type {
  FontAttachment,
  MediaStreams,
} from '@subtitle-agent/platform-ports';
import { usePlatform } from '../../di/PlatformContext.js';
import { useProjectStore } from '../../stores/projectStore.js';
import { useFontStore } from '../../stores/fontStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { Modal } from '../ui/Modal.js';
import { formatBytes, safeFilename } from '../../lib/format.js';
import {
  attachmentLabel,
  audioLabel,
  fontAttachmentName,
  isFontAttachment,
  subtitleLabel,
  usedFontFamilies,
} from '../../lib/media-export.js';

type ExportFormat = 'ass' | 'srt';
type ExportTab = 'subtitles' | 'video';
type VideoMode = 'softsub' | 'burn-in';

function toggleIndex(setter: (next: Set<number>) => void, current: Set<number>, index: number) {
  const next = new Set(current);
  if (next.has(index)) next.delete(index);
  else next.add(index);
  setter(next);
}

function TrackRow({
  checked,
  label,
  meta,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  label: string;
  meta?: string;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <label className={`track-row${disabled ? ' track-row--disabled' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
      <span className="track-row__body">
        <span className="track-row__label">{label}</span>
        {meta ? <span className="track-row__meta">{meta}</span> : null}
      </span>
    </label>
  );
}

export function ExportModal() {
  const platform = usePlatform();
  const document = useProjectStore((state) => state.document);
  const subtitleName = useProjectStore((state) => state.subtitleName);
  const projectName = useProjectStore((state) => state.projectName);
  const mediaFile = useProjectStore((state) => state.mediaFile);
  const media = useProjectStore((state) => state.media);
  const embeddedSubtitleIndex = useProjectStore((state) => state.embeddedSubtitleIndex);
  const openEmbeddedSubtitle = useProjectStore((state) => state.openEmbeddedSubtitle);
  const closeDialog = useUiStore((state) => state.closeDialog);
  const pushToast = useUiStore((state) => state.pushToast);
  const exportPreset = useUiStore((state) => state.videoExportPreset);

  const [tab, setTab] = useState<ExportTab>(exportPreset ? 'video' : 'subtitles');
  const [format, setFormat] = useState<ExportFormat>(document.format);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const initialBase = subtitleName.replace(/\.[^.]+$/, '') || safeFilename(projectName);
  const [baseName, setBaseName] = useState(initialBase);

  const [streams, setStreams] = useState<MediaStreams | null>(null);
  const [streamsLoading, setStreamsLoading] = useState(false);
  const [streamsError, setStreamsError] = useState<string | null>(null);
  const [mode, setMode] = useState<VideoMode>(exportPreset?.mode ?? 'softsub');
  const [replaceIndex, setReplaceIndex] = useState<number | null>(
    exportPreset?.replaceSubtitleIndex ?? embeddedSubtitleIndex,
  );
  const [keepSubtitles, setKeepSubtitles] = useState<Set<number>>(new Set());
  const [keepAttachments, setKeepAttachments] = useState<Set<number>>(new Set());
  const [audioIndex, setAudioIndex] = useState<number | null>(null);
  const [fonts, setFonts] = useState<FontAttachment[]>([]);
  const [fontBusy, setFontBusy] = useState(false);
  const [loadingTrack, setLoadingTrack] = useState(false);
  const [exporting, setExporting] = useState(false);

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

  const videoDocument = useMemo(
    () =>
      document.format === 'ass'
        ? document
        : convertSrtToAss(document, {
            width: media?.width ?? 1920,
            height: media?.height ?? 1080,
            title: document.scriptInfo.title,
          }),
    [document, media?.width, media?.height],
  );
  const videoText = useMemo(() => serializeAss(videoDocument), [videoDocument]);
  const videoBase = safeFilename(baseName) || 'subtitles';
  const videoExtension = mode === 'softsub' ? 'mkv' : 'mp4';
  const videoFileName = `${videoBase}-subtitled.${videoExtension}`;
  const subtitleTracks = streams?.streams.filter((stream) => stream.kind === 'subtitle') ?? [];
  const attachmentTracks = streams?.streams.filter((stream) => stream.kind === 'attachment') ?? [];
  const audioTracks = streams?.streams.filter((stream) => stream.kind === 'audio') ?? [];
  const usedFonts = useMemo(() => usedFontFamilies(document), [document]);
  const selectedSubtitle = subtitleTracks.find((stream) => stream.index === replaceIndex) ?? null;

  useEffect(() => {
    if (tab !== 'video' || !mediaFile || !platform.media.inspectStreams) return;
    let active = true;
    setStreamsLoading(true);
    setStreamsError(null);
    void platform.media
      .inspectStreams(mediaFile)
      .then((result) => {
        if (!active) return;
        const subtitles = result.streams.filter((stream) => stream.kind === 'subtitle');
        const attachments = result.streams.filter((stream) => stream.kind === 'attachment');
        const audio = result.streams.filter((stream) => stream.kind === 'audio');
        setStreams(result);
        const preferred =
          exportPreset?.replaceSubtitleIndex ?? embeddedSubtitleIndex;
        setReplaceIndex(
          preferred !== null && preferred !== undefined &&
            subtitles.some((stream) => stream.index === preferred)
            ? preferred
            : null,
        );
        setKeepSubtitles(
          new Set(
            subtitles
              .filter(
                (stream) =>
                  stream.index !==
                  (exportPreset?.replaceSubtitleIndex ?? embeddedSubtitleIndex),
              )
              .map((stream) => stream.index),
          ),
        );
        setKeepAttachments(new Set(attachments.map((stream) => stream.index)));
        setAudioIndex(
          audio.find((stream) => stream.default)?.index ?? audio[0]?.index ?? null,
        );
      })
      .catch((error) => {
        if (active) setStreamsError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (active) setStreamsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, mediaFile, platform, embeddedSubtitleIndex, exportPreset]);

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
      pushToast({
        title: 'Copied to clipboard',
        message: `${lineCount} lines · ${fileName}`,
        tone: 'success',
      });
    } catch (error) {
      pushToast({
        title: 'Clipboard unavailable',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    }
  };

  const ensureFontFamilies = async (families: string[]) => {
    if (families.length === 0) return;
    setFontBusy(true);
    const failures: string[] = [];
    try {
      for (const family of families) {
        if (fonts.some((font) => font.name.replace(/\.[^.]+$/, '').toLowerCase() === family.toLowerCase())) {
          continue;
        }
        const loaded = await useFontStore.getState().ensure(family, platform);
        if (!loaded) {
          failures.push(family);
          continue;
        }
        setFonts((current) => [
          ...current,
          {
            name: fontAttachmentName(family, loaded.bytes),
            bytes: loaded.bytes,
            source: loaded.source === 'google' ? 'google' : 'file',
          },
        ]);
      }
      if (failures.length > 0) {
        pushToast({
          title: 'Some fonts could not be downloaded',
          message: `${failures.join(', ')}. Install them or add the font files manually.`,
          tone: 'warning',
        });
      }
    } catch (error) {
      pushToast({
        title: 'Font attachment failed',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    } finally {
      setFontBusy(false);
    }
  };

  const attachUsedFonts = async () => {
    if (usedFonts.length === 0) {
      pushToast({
        title: 'No fonts to attach',
        message: 'The document has no referenced font families.',
        tone: 'info',
      });
      return;
    }
    await ensureFontFamilies(usedFonts);
  };

  useEffect(() => {
    if (!exportPreset?.fontFamilies?.length) return;
    const families = exportPreset.fontFamilies;
    let active = true;
    void (async () => {
      for (const family of families) {
        if (!active) return;
        const loaded = await useFontStore.getState().ensure(family, platform);
        if (!loaded) continue;
        setFonts((current) =>
          current.some(
            (font) =>
              font.name.replace(/\.[^.]+$/, '').toLowerCase() === family.toLowerCase(),
          )
            ? current
            : [
                ...current,
                {
                  name: fontAttachmentName(family, loaded.bytes),
                  bytes: loaded.bytes,
                  source: loaded.source === 'google' ? 'google' : 'file',
                },
              ],
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [exportPreset, platform]);

  const addFontFiles = async () => {
    try {
      const picked = await platform.files.pickFonts();
      if (picked.length === 0) return;
      setFonts((current) => [
        ...current,
        ...picked
          .filter((file) => !current.some((font) => font.file?.ref === file.ref))
          .map((file) => ({ name: file.name, file, source: 'file' as const })),
      ]);
    } catch (error) {
      pushToast({
        title: 'Could not add fonts',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    }
  };

  const loadTrack = async () => {
    if (replaceIndex === null) return;
    setLoadingTrack(true);
    try {
      await openEmbeddedSubtitle(replaceIndex);
    } finally {
      setLoadingTrack(false);
    }
  };

  const exportVideo = async () => {
    if (!mediaFile || !platform.media.exportVideo) {
      pushToast({
        title: 'Video export needs the desktop app',
        message: 'Open this project in Subtitle Agent for Windows or Linux.',
        tone: 'warning',
      });
      return;
    }
    setExporting(true);
    try {
      const result = await platform.media.exportVideo({
        file: mediaFile,
        subtitleText: videoText,
        subtitleFormat: 'ass',
        title: document.scriptInfo.title || projectName,
        mode,
        container: mode === 'softsub' ? 'mkv' : 'mp4',
        suggestedName: videoFileName,
        replaceSubtitleIndex: mode === 'softsub' ? replaceIndex : null,
        keepExistingSubtitles: keepSubtitles.size > 0,
        keepExistingAttachments: keepAttachments.size > 0,
        subtitleStreamIndices: [...keepSubtitles],
        attachmentStreamIndices: [...keepAttachments],
        subtitleLanguage:
          selectedSubtitle?.language ??
          subtitleTracks.find((stream) => stream.index === embeddedSubtitleIndex)?.language ??
          'und',
        fonts,
        audioStreamIndex: audioIndex,
      });
      if (!result.saved) return;
      pushToast({
        title: mode === 'softsub' ? 'Video exported' : 'Burned-in video exported',
        message: `${result.name} · ${formatBytes(result.bytes)}${
          result.warnings.length > 0 ? ` · ${result.warnings[0]}` : ''
        }`,
        tone: 'success',
      });
      closeDialog();
    } catch (error) {
      pushToast({
        title: 'Video export failed',
        message: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const videoPreview = [
    `Source: ${mediaFile?.name ?? 'no video linked'}`,
    `Output: ${videoFileName}`,
    `Mode: ${mode === 'softsub' ? 'Soft subtitles · stream copy' : 'Burned in · H.264 re-encode'}`,
    `Subtitle: ${videoDocument.events.length} lines · ASS`,
    `Audio: ${audioTracks.find((stream) => stream.index === audioIndex)?.codec.toUpperCase() ?? 'first track'}`,
    '',
    'Embedded subtitle tracks:',
    ...(subtitleTracks.length > 0
      ? subtitleTracks.map(
          (stream) =>
            `#${stream.index} ${subtitleLabel(stream)} ${
              stream.index === replaceIndex
                ? mode === 'softsub'
                  ? '→ replaced by this edit'
                  : '→ loaded for editing; not copied by burn-in'
                : keepSubtitles.has(stream.index)
                  ? '→ kept'
                  : '→ dropped'
            }`,
        )
      : ['none']),
    '',
    'Font attachments:',
    ...(attachmentTracks.length > 0
      ? attachmentTracks.map(
          (stream) =>
            `#${stream.index} ${attachmentLabel(stream)} ${
              keepAttachments.has(stream.index) ? '→ kept' : '→ dropped'
            }`,
        )
      : ['none']),
    ...fonts.map((font) => `+ ${font.name}`),
  ].join('\n');

  const footer =
    tab === 'subtitles' ? (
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
    ) : (
      <>
        <span className="modal__foot-note">
          <Film /> {formatBytes(new TextEncoder().encode(videoText).length)} subtitle payload ·{' '}
          {mode === 'softsub' ? 'MKV softsub' : 'MP4 burn-in'}
        </span>
        <span className="modal__foot-spacer" />
        <button type="button" className="btn btn--quiet" onClick={closeDialog}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void exportVideo()}
          disabled={
            exporting ||
            streamsLoading ||
            streamsError !== null ||
            !mediaFile ||
            !platform.media.exportVideo
          }
        >
          <Download /> {exporting ? 'Rendering…' : `Export ${videoExtension.toUpperCase()}`}
        </button>
      </>
    );

  return (
    <Modal
      title={tab === 'subtitles' ? 'Export subtitles' : 'Export video with subtitles'}
      description={
        tab === 'subtitles'
          ? 'Deterministic serialization from the document model. ASS stays lossless.'
          : 'Mux the edited document into a new video, with optional font attachments.'
      }
      onClose={closeDialog}
      wide
      footer={footer}
    >
      <div className="segmented modal-tabs" role="group" aria-label="Export target">
        <button type="button" aria-pressed={tab === 'subtitles'} onClick={() => setTab('subtitles')}>
          <FileCode2 size={12} style={{ marginRight: 5 }} /> Subtitle file
        </button>
        <button type="button" aria-pressed={tab === 'video'} onClick={() => setTab('video')}>
          <Film size={12} style={{ marginRight: 5 }} /> Video + subtitles
        </button>
      </div>

      {tab === 'subtitles' ? (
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
      ) : (
        <div className="export-layout">
          <div className="export-options">
            <div className="field">
              <span className="field-label">Output</span>
              <div className="segmented" role="group" aria-label="Video export mode">
                <button type="button" aria-pressed={mode === 'softsub'} onClick={() => setMode('softsub')}>
                  <Layers size={12} style={{ marginRight: 5 }} /> Soft subtitles · MKV
                </button>
                <button type="button" aria-pressed={mode === 'burn-in'} onClick={() => setMode('burn-in')}>
                  <Film size={12} style={{ marginRight: 5 }} /> Burned in · MP4
                </button>
              </div>
              <span className="faint" style={{ fontSize: 9 }}>
                {mode === 'softsub'
                  ? 'Video and audio are stream-copied. Styling and fonts stay editable in players.'
                  : 'Re-encodes the picture with libass. Slower and lossy, but plays everywhere.'}
              </span>
            </div>

            {!mediaFile ? (
              <div className="form-note form-note--warn">
                <TriangleAlert />
                <span>
                  No source video is linked. Open a video project to export a muxed file; the demo
                  stage is synthetic.
                </span>
              </div>
            ) : !platform.media.inspectStreams || !platform.media.exportVideo ? (
              <div className="form-note form-note--warn">
                <TriangleAlert />
                <span>Embedded track editing and video export need the desktop app.</span>
              </div>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="export-video-name">File name</label>
                  <input
                    id="export-video-name"
                    className="input input--mono"
                    value={baseName}
                    onChange={(event) => setBaseName(event.target.value)}
                    spellCheck={false}
                  />
                  <span className="faint" style={{ fontSize: 9 }}>
                    will export as {videoFileName}
                  </span>
                </div>

                {streamsLoading ? (
                  <div className="form-note">
                    <Info />
                    <span>Reading embedded tracks with FFprobe…</span>
                  </div>
                ) : null}
                {streamsError ? (
                  <div className="form-note form-note--warn">
                    <TriangleAlert />
                    <span>{streamsError}</span>
                  </div>
                ) : null}

                {audioTracks.length > 1 ? (
                  <div className="field">
                    <label htmlFor="export-audio">Audio track</label>
                    <select
                      id="export-audio"
                      className="input"
                      value={audioIndex ?? ''}
                      onChange={(event) =>
                        setAudioIndex(event.target.value ? Number(event.target.value) : null)
                      }
                    >
                      <option value="">All audio tracks</option>
                      {audioTracks.map((stream) => (
                        <option value={stream.index} key={stream.index}>
                          #{stream.index} · {audioLabel(stream)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {subtitleTracks.length > 0 ? (
                  <div className="field">
                    <label htmlFor="export-replace-track">
                      {mode === 'softsub' ? 'Edited subtitle track' : 'Embedded subtitle track'}
                    </label>
                    <div className="export-track-picker">
                      <select
                        id="export-replace-track"
                        className="input"
                        value={replaceIndex ?? ''}
                        onChange={(event) =>
                          setReplaceIndex(event.target.value ? Number(event.target.value) : null)
                        }
                      >
                        <option value="">
                          {mode === 'softsub'
                            ? 'Add as a new subtitle track'
                            : 'Select a track to load'}
                        </option>
                        {subtitleTracks.map((stream) => (
                          <option value={stream.index} key={stream.index}>
                            {mode === 'softsub' ? 'Replace' : 'Load'} #{stream.index} ·{' '}
                            {subtitleLabel(stream)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void loadTrack()}
                        disabled={replaceIndex === null || loadingTrack}
                      >
                        <FileCode2 />
                        {loadingTrack ? 'Loading…' : 'Load for editing'}
                      </button>
                    </div>
                    <span className="faint" style={{ fontSize: 9 }}>
                      Loading replaces the document and keeps a checkpoint. In softsub mode the
                      selected track is also the export replacement target.
                    </span>
                  </div>
                ) : null}

                {mode === 'softsub' ? (
                  <>
                    <div className="form-section">
                      <div className="form-section__title">
                        <Layers /> Keep other embedded subtitles
                        <span className="form-section__hint">{subtitleTracks.length} found</span>
                      </div>
                      <div className="track-list">
                        {subtitleTracks.length === 0 ? (
                          <span className="faint">No embedded subtitle tracks.</span>
                        ) : (
                          subtitleTracks.map((stream) => (
                            <TrackRow
                              key={stream.index}
                              checked={stream.index === replaceIndex || keepSubtitles.has(stream.index)}
                              disabled={stream.index === replaceIndex}
                              label={`#${stream.index} ${subtitleLabel(stream)}`}
                              meta={stream.index === replaceIndex ? 'Replaced by the current edit' : undefined}
                              onChange={() =>
                                toggleIndex(setKeepSubtitles, keepSubtitles, stream.index)
                              }
                            />
                          ))
                        )}
                      </div>
                    </div>

                    <div className="form-section">
                      <div className="form-section__title">
                        <FileText /> Attached files
                        <span className="form-section__hint">{attachmentTracks.length} found</span>
                      </div>
                      <div className="track-list">
                        {attachmentTracks.length === 0 ? (
                          <span className="faint">No attachments in this video.</span>
                        ) : (
                          attachmentTracks.map((stream) => (
                            <TrackRow
                              key={stream.index}
                              checked={keepAttachments.has(stream.index)}
                              label={`#${stream.index} ${attachmentLabel(stream)}`}
                              meta={isFontAttachment(stream) ? 'Font attachment' : stream.mimeType ?? 'Attachment'}
                              onChange={() =>
                                toggleIndex(setKeepAttachments, keepAttachments, stream.index)
                              }
                            />
                          ))
                        )}
                      </div>
                    </div>

                    <div className="form-section">
                      <div className="form-section__title">
                        <Plus /> Add font attachments
                        <span className="form-section__hint">{fonts.length} selected</span>
                      </div>
                      <div className="export-actions">
                        <button type="button" className="btn" onClick={() => void attachUsedFonts()} disabled={fontBusy}>
                          <Download /> {fontBusy ? 'Downloading…' : `Attach fonts used (${usedFonts.length})`}
                        </button>
                        <button type="button" className="btn" onClick={() => void addFontFiles()}>
                          <Plus /> Add font files
                        </button>
                      </div>
                      <div className="font-chip-list">
                        {usedFonts.map((family) => {
                          const attached = fonts.some(
                            (font) =>
                              font.name.replace(/\.[^.]+$/, '').toLowerCase() === family.toLowerCase(),
                          );
                          return (
                            <span className={`font-chip${attached ? ' font-chip--on' : ''}`} key={family}>
                              {family}
                            </span>
                          );
                        })}
                        {fonts.map((font, index) => (
                          <span className="font-chip font-chip--on" key={`${font.name}-${index}`}>
                            {font.name}
                            <button
                              type="button"
                              aria-label={`Remove ${font.name}`}
                              onClick={() =>
                                setFonts((current) => current.filter((_, position) => position !== index))
                              }
                            >
                              <X />
                            </button>
                          </span>
                        ))}
                      </div>
                      <span className="faint" style={{ fontSize: 9 }}>
                        Fonts used by styles and inline \fn tags. Attachments are embedded in MKV; burn-in
                        uses them for rendering.
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="form-note form-note--warn">
                    <TriangleAlert />
                    <span>
                      Burn-in re-encodes video. Existing subtitle tracks and attachments are not copied;
                      attach the fonts needed by your styles below so libass can render them.
                    </span>
                  </div>
                )}

                {mode === 'burn-in' ? (
                  <div className="form-section">
                    <div className="form-section__title">
                      <Plus /> Fonts for burn-in
                      <span className="form-section__hint">{fonts.length} selected</span>
                    </div>
                    <div className="export-actions">
                      <button type="button" className="btn" onClick={() => void attachUsedFonts()} disabled={fontBusy}>
                        <Download /> {fontBusy ? 'Downloading…' : `Attach fonts used (${usedFonts.length})`}
                      </button>
                      <button type="button" className="btn" onClick={() => void addFontFiles()}>
                        <Plus /> Add font files
                      </button>
                    </div>
                    <div className="font-chip-list">
                      {fonts.map((font, index) => (
                        <span className="font-chip font-chip--on" key={`${font.name}-${index}`}>
                          {font.name}
                          <button
                            type="button"
                            aria-label={`Remove ${font.name}`}
                            onClick={() =>
                              setFonts((current) => current.filter((_, position) => position !== index))
                            }
                          >
                            <X />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            )}

            {fonts.length > 0 && mode === 'softsub' ? (
              <div className="form-note">
                <Info />
                <span>
                  {fonts.length} font attachment{fonts.length === 1 ? '' : 's'} will be written into the
                  MKV. Players that honor attachments will resolve the typesetting.
                </span>
              </div>
            ) : null}
          </div>

          <div className="export-preview">
            <div className="export-preview__head">
              <Film size={11} /> export plan
            </div>
            <pre>{videoPreview}</pre>
          </div>
        </div>
      )}
    </Modal>
  );
}
