import { useMemo, useRef, useState } from 'react';
import {
  drawingPoints,
  drawingToSvgPath,
  moveDrawingPoint,
  parseAssDrawing,
  readAssPosition,
  type DrawingPoint,
} from '@subtitle-agent/core-domain';
import { useProjectStore } from '../../stores/projectStore.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';

interface DragPoint {
  index: number;
  x: number;
  y: number;
}

/** Shows the selected vector path in PlayRes space; points are draggable. */
export function DrawingOverlay() {
  const document = useProjectStore((state) => state.document);
  const activeId = useProjectStore((state) => state.activeId);
  const seeking = usePlaybackStore((state) => state.seeking);
  const updateEvent = useProjectStore((state) => state.updateEvent);
  const event = useMemo(
    () => document.events.find((candidate) => candidate.id === activeId) ?? null,
    [document.events, activeId],
  );
  const drawing = event ? parseAssDrawing(event.rawText) : null;
  const basePoints = useMemo(() => (drawing ? drawingPoints(drawing) : []), [drawing]);
  const [drag, setDrag] = useState<DragPoint | null>(null);
  const dragRef = useRef<DragPoint | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  if (seeking || document.format !== 'ass' || !event || !drawing) return null;
  const position = readAssPosition(event.rawText);
  const playResX = document.scriptInfo.playResX || 1920;
  const playResY = document.scriptInfo.playResY || 1080;
  const points: DrawingPoint[] = basePoints.map((point) =>
    drag && drag.index === point.index ? { ...point, x: drag.x, y: drag.y } : point,
  );

  const pointerToDrawing = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(matrix.inverse());
    return {
      x: Math.max(0, Math.min(playResX, local.x - (position?.x ?? 0))),
      y: Math.max(0, Math.min(playResY, local.y - (position?.y ?? 0))),
    };
  };

  const commit = () => {
    const current = dragRef.current;
    if (current && event) {
      updateEvent(
        event.id,
        { rawText: moveDrawingPoint(event.rawText, current.index, current.x, current.y) },
        `drawing:${event.id}`,
      );
    }
    dragRef.current = null;
    setDrag(null);
  };

  return (
    <svg
      ref={svgRef}
      className="drawing-overlay"
      viewBox={`0 0 ${playResX} ${playResY}`}
      preserveAspectRatio="xMidYMid meet"
      aria-label="Vector drawing editor"
    >
      <g transform={position ? `translate(${position.x} ${position.y})` : undefined}>
        <path
          d={drawingToSvgPath(drawing)}
          fill="rgba(250,204,21,.16)"
          stroke="rgba(250,204,21,.85)"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        {points.slice(0, 120).map((point) => (
          <circle
            key={point.index}
            className="drawing-overlay__point"
            cx={point.x}
            cy={point.y}
            r={6}
            vectorEffect="non-scaling-stroke"
            onPointerDown={(pointer) => {
              pointer.stopPropagation();
              pointer.currentTarget.setPointerCapture(pointer.pointerId);
              dragRef.current = { index: point.index, x: point.x, y: point.y };
              setDrag(dragRef.current);
            }}
            onPointerMove={(pointer) => {
              if (!dragRef.current || dragRef.current.index !== point.index) return;
              const next = pointerToDrawing(pointer.clientX, pointer.clientY);
              if (!next) return;
              dragRef.current = { index: point.index, ...next };
              setDrag(dragRef.current);
            }}
            onPointerUp={(pointer) => {
              pointer.currentTarget.releasePointerCapture(pointer.pointerId);
              commit();
            }}
            onPointerCancel={commit}
          />
        ))}
      </g>
    </svg>
  );
}
