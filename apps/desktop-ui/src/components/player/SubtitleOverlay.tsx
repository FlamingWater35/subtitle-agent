import { useMemo } from 'react';
import { activeCues, alignmentTransform, type PreviewCue } from '../../lib/preview.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';
import { useProjectStore } from '../../stores/projectStore.js';

function spanStyle(
  span: PreviewCue['spans'][number],
  fallbackSize: number,
  playResY: number,
  stageHeight: number,
) {
  const fontSize = Math.max(
    7,
    ((span.fontSize ?? fallbackSize) / (playResY || 1080)) * stageHeight * 1.03,
  );
  return {
    color: span.color,
    fontSize: `${fontSize}px`,
    fontWeight: span.bold ? 700 : 400,
    fontStyle: span.italic ? 'italic' : 'normal',
    textDecoration: span.underline ? 'underline' : 'none',
    transform: `scaleX(${span.scaleX})`,
    transformOrigin: 'left center',
  } as const;
}

function Cue({
  cue,
  stageHeight,
  playResX,
  playResY,
}: {
  cue: PreviewCue;
  stageHeight: number;
  playResX: number;
  playResY: number;
}) {
  const style = cue.style;
  const fontSize = Math.max(7, (style.fontSize / (playResY || 1080)) * stageHeight * 1.03);
  const outlineWidth = Math.max(0.6, (cue.outlineWidth / (playResY || 1080)) * stageHeight);
  const transform = alignmentTransform(cue.alignment);
  const placed = Boolean(cue.position);
  const x = cue.position ? (cue.position.x / (playResX || 1920)) * 100 : 50;
  const y = cue.position ? (cue.position.y / (playResY || 1080)) * 100 : 92;
  const rotation = cue.rotation ? `rotate(${-cue.rotation}deg)` : 'none';
  const baseStyle = {
    color: cue.color,
    fontFamily: `"${style.fontName}", "Inter Variable", sans-serif`,
    fontSize: `${fontSize}px`,
    fontWeight: style.bold ? 700 : 400,
    fontStyle: style.italic ? 'italic' : 'normal',
    letterSpacing: `${(style.spacing / (playResX || 1920)) * stageHeight}px`,
    lineHeight: 1.18,
    WebkitTextStrokeWidth: `${outlineWidth}px`,
    WebkitTextStrokeColor: cue.outlineColor,
    paintOrder: 'stroke fill',
    background: cue.backgroundColor ?? undefined,
    padding: cue.backgroundColor ? '3px 6px' : undefined,
    transform: placed
      ? `translate(${transform.translateX}, ${transform.translateY}) ${rotation}`
      : rotation,
    textAlign: (cue.alignment % 3 === 1 ? 'left' : cue.alignment % 3 === 3 ? 'right' : 'center') as
      | 'left'
      | 'center'
      | 'right',
  };

  return (
    <div
      className={placed ? 'subs__sign' : 'subs__dialogue'}
      style={placed ? { left: `${x}%`, top: `${y}%`, ...baseStyle } : baseStyle}
    >
      {cue.spans.map((span, index) => (
        <span
          className="subs__line"
          key={`${cue.event.id}-${index}`}
          style={spanStyle(span, style.fontSize, playResY, stageHeight)}
        >
          {span.text}
        </span>
      ))}
    </div>
  );
}

export function SubtitleOverlay({ stageHeight }: { stageHeight: number }) {
  const document = useProjectStore((state) => state.document);
  const currentMs = usePlaybackStore((state) => state.currentMs);
  const show = usePlaybackStore((state) => state.showSubtitles);

  const cues = useMemo(
    () => (show ? activeCues(document, currentMs) : []),
    [document, currentMs, show],
  );

  if (cues.length === 0) return null;

  return (
    <div className="subs" aria-hidden="true">
      {cues.map((cue) => (
        <Cue
          cue={cue}
          key={cue.event.id}
          stageHeight={stageHeight}
          playResX={document.scriptInfo.playResX}
          playResY={document.scriptInfo.playResY}
        />
      ))}
    </div>
  );
}