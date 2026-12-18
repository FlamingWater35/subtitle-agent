import { useEffect, useMemo, useRef, useState } from 'react';
import { Move } from 'lucide-react';
import { readAssPosition, writeAssPosition } from '@subtitle-agent/core-domain';
import { useProjectStore } from '../../stores/projectStore.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';

interface Size {
  width: number;
  height: number;
}

/** Content box of an `object-fit: contain` video inside the stage. */
export function contentBox(stage: Size, media: Size | null): { left: number; top: number; width: number; height: number } {
  if (stage.width <= 0 || stage.height <= 0) return { left: 0, top: 0, width: 0, height: 0 };
  if (!media || media.width <= 0 || media.height <= 0) {
    return { left: 0, top: 0, width: stage.width, height: stage.height };
  }
  const scale = Math.min(stage.width / media.width, stage.height / media.height);
  const width = media.width * scale;
  const height = media.height * scale;
  return { left: (stage.width - width) / 2, top: (stage.height - height) / 2, width, height };
}

export function PositionEditor({ stageWidth, stageHeight }: { stageWidth: number; stageHeight: number }) {
  const document = useProjectStore((state) => state.document);
  const media = useProjectStore((state) => state.media);
  const activeId = useProjectStore((state) => state.activeId);
  const seeking = usePlaybackStore((state) => state.seeking);
  const updateEvent = useProjectStore((state) => state.updateEvent);
  const event = useMemo(
    () => document.events.find((candidate) => candidate.id === activeId) ?? null,
    [document.events, activeId],
  );
  const stored = event ? readAssPosition(event.rawText) : null;
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setDrag(null);
    dragRef.current = null;
  }, [activeId, document.format]);

  if (seeking || document.format !== 'ass' || !event || event.isComment) return null;
  const position = drag ?? stored;
  if (!position) return null;

  const playResX = document.scriptInfo.playResX || 1920;
  const playResY = document.scriptInfo.playResY || 1080;
  const box = contentBox(
    { width: stageWidth, height: stageHeight },
    media ? { width: media.width, height: media.height } : null,
  );
  if (box.width <= 0 || box.height <= 0) return null;
  const left = box.left + (position.x / playResX) * box.width;
  const top = box.top + (position.y / playResY) * box.height;

  const pointerPosition = (clientX: number, clientY: number) => {
    const stage = globalThis.document.querySelector('.stage')?.getBoundingClientRect();
    if (!stage) return { x: position.x, y: position.y };
    const x = Math.max(0, Math.min(playResX, ((clientX - stage.left - box.left) / box.width) * playResX));
    const y = Math.max(0, Math.min(playResY, ((clientY - stage.top - box.top) / box.height) * playResY));
    return { x: Math.round(x), y: Math.round(y) };
  };

  const commit = () => {
    const next = dragRef.current;
    if (next && event) {
      updateEvent(
        event.id,
        { rawText: writeAssPosition(event.rawText, next) },
        `position:${event.id}`,
      );
    }
    dragRef.current = null;
    setDrag(null);
  };

  return (
    <div className="pos-editor" aria-label="Position editor">
      <div
        className="pos-editor__handle"
        style={{ left, top }}
        role="slider"
        aria-label="Subtitle position"
        aria-valuetext={`${position.x}, ${position.y}`}
        aria-valuenow={position.x}
        tabIndex={0}
        onPointerDown={(pointer) => {
          pointer.currentTarget.setPointerCapture(pointer.pointerId);
          dragRef.current = position;
          setDrag(position);
        }}
        onPointerMove={(pointer) => {
          if (!dragRef.current) return;
          const next = pointerPosition(pointer.clientX, pointer.clientY);
          dragRef.current = next;
          setDrag(next);
        }}
        onPointerUp={(pointer) => {
          pointer.currentTarget.releasePointerCapture(pointer.pointerId);
          commit();
        }}
        onPointerCancel={commit}
        onKeyDown={(keyboard) => {
          const step = keyboard.shiftKey ? 10 : 1;
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(keyboard.key)) return;
          keyboard.preventDefault();
          const next = {
            x: position.x + (keyboard.key === 'ArrowLeft' ? -step : keyboard.key === 'ArrowRight' ? step : 0),
            y: position.y + (keyboard.key === 'ArrowUp' ? -step : keyboard.key === 'ArrowDown' ? step : 0),
          };
          dragRef.current = next;
          setDrag(next);
          updateEvent(
            event.id,
            { rawText: writeAssPosition(event.rawText, next) },
            `position:${event.id}`,
          );
        }}
      >
        <span className="pos-editor__crosshair" />
        <span className="pos-editor__label mono">
          <Move /> {position.x}, {position.y}
        </span>
      </div>
    </div>
  );
}
