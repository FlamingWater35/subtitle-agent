import { useEffect, useRef, useState } from 'react';
import { usePlaybackStore } from '../../stores/playbackStore.js';
import { beginPointerDrag } from '../../lib/pointer-drag.js';
import { formatDuration } from '../../lib/format.js';

/**
 * Small playback-time subscribers. Keeping these components separate from
 * PlayerStage means 22 Hz store updates only re-render the time readout and
 * scrubber instead of the video stage, subtitle canvas, and timeline.
 */
export function TransportTime({ durationMs }: { durationMs: number }) {
  const currentMs = usePlaybackStore((state) => state.currentMs);
  return (
    <span className="transport__time mono">
      {formatDuration(currentMs)} <span>/ {formatDuration(durationMs)}</span>
    </span>
  );
}

interface VideoScrubberProps {
  durationMs: number;
  frameMs: number;
  onPreviewSeek: (ms: number) => void;
  onSeek: (ms: number, resume: boolean) => void;
}

export function VideoScrubber({
  durationMs,
  frameMs,
  onPreviewSeek,
  onSeek,
}: VideoScrubberProps) {
  const currentMs = usePlaybackStore((state) => state.currentMs);
  const [dragMs, setDragMs] = useState<number | null>(null);
  const dragMsRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const resumeAfterScrubRef = useRef(false);

  useEffect(() => {
    return () => dragCleanupRef.current?.();
  }, []);

  const displayMs = dragMs ?? currentMs;
  const progress = durationMs > 0 ? Math.min(100, (displayMs / durationMs) * 100) : 0;

  const timeFromPointer = (clientX: number, element: HTMLElement): number | null => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return fraction * durationMs;
  };

  return (
    <div
      className="scrub"
      role="slider"
      aria-label="Playhead"
      aria-valuemin={0}
      aria-valuemax={durationMs}
      aria-valuenow={Math.round(displayMs)}
      aria-valuetext={formatDuration(displayMs)}
      tabIndex={0}
      onPointerDown={(event) => {
        resumeAfterScrubRef.current = usePlaybackStore.getState().playing;
        const rail = event.currentTarget;
        dragCleanupRef.current?.();
        dragCleanupRef.current = beginPointerDrag(event, {
          onMove(clientX) {
            const next = timeFromPointer(clientX, rail);
            if (next === null) return;
            dragMsRef.current = next;
            setDragMs(next);
            onPreviewSeek(next);
          },
          onEnd(clientX, cancelled) {
            dragCleanupRef.current = null;
            const next = dragMsRef.current ?? timeFromPointer(clientX, rail);
            dragMsRef.current = null;
            setDragMs(null);
            if (cancelled) usePlaybackStore.getState().pause();
            if (next !== null) onSeek(next, cancelled ? false : resumeAfterScrubRef.current);
          },
        });
        const next = timeFromPointer(event.clientX, rail);
        dragMsRef.current = next;
        setDragMs(next);
        if (next !== null) onPreviewSeek(next);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const now = usePlaybackStore.getState().currentMs;
        onSeek(now + (event.key === 'ArrowLeft' ? -frameMs : frameMs), false);
      }}
    >
      <div className="scrub__rail">
        <div className="scrub__fill" style={{ width: `${progress}%` }} />
      </div>
      <div className="scrub__knob" style={{ left: `${progress}%` }} />
    </div>
  );
}
