import { useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../../stores/projectStore.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';
import { formatDuration } from '../../lib/format.js';
import { demoWaveform } from '../../lib/demo.js';

interface TimelineProps {
  onPreviewSeek?: (ms: number) => void;
  onSeek?: (ms: number, resume: boolean) => void;
}

export function Timeline({ onPreviewSeek, onSeek }: TimelineProps) {
  const document = useProjectStore((state) => state.document);
  const currentMs = usePlaybackStore((state) => state.currentMs);
  const durationMs = usePlaybackStore((state) => state.durationMs);
  const playing = usePlaybackStore((state) => state.playing);
  const storedWaveform = usePlaybackStore((state) => state.waveform);
  const storeSeek = usePlaybackStore((state) => state.seek);
  const storePlay = usePlaybackStore((state) => state.play);
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const resumeRef = useRef(false);
  const previewFrameRef = useRef<number | null>(null);
  const pendingMsRef = useRef<number | null>(null);
  const [dragMs, setDragMs] = useState<number | null>(null);

  useEffect(() => {
    return () => {
      if (previewFrameRef.current !== null) cancelAnimationFrame(previewFrameRef.current);
    };
  }, []);

  const waveform = storedWaveform.length > 0 ? storedWaveform : demoWaveform(190);
  const displayMs = dragMs ?? currentMs;
  const span = Math.max(1, durationMs);
  const activeId = useMemo(() => {
    const active = document.events.find(
      (event) => event.startMs <= displayMs && event.endMs > displayMs,
    );
    return active?.id ?? null;
  }, [document.events, displayMs]);

  const msAt = (clientX: number): number | null => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return fraction * durationMs;
  };

  const preview = (ms: number) => {
    setDragMs(ms);
    pendingMsRef.current = ms;
    if (onPreviewSeek) {
      onPreviewSeek(ms);
      return;
    }
    storeSeek(ms);
  };

  const commit = (ms: number | null) => {
    if (previewFrameRef.current !== null) {
      cancelAnimationFrame(previewFrameRef.current);
      previewFrameRef.current = null;
    }
    pendingMsRef.current = null;
    setDragMs(null);
    if (ms === null) return;
    if (onSeek) {
      onSeek(ms, resumeRef.current);
      return;
    }
    storeSeek(ms);
    if (resumeRef.current) storePlay();
  };

  return (
    <div className="timeline" aria-label="Audio waveform and subtitle cues">
      <div className="timeline__head">
        <span className="timeline__title">Waveform / cue map</span>
        <span className="timeline__hint">
          {document.events.length} cues · {formatDuration(durationMs)} · click or drag to seek
        </span>
      </div>
      <div
        className="wave"
        ref={trackRef}
        onPointerDown={(event) => {
          draggingRef.current = true;
          resumeRef.current = playing;
          event.currentTarget.setPointerCapture(event.pointerId);
          const next = msAt(event.clientX);
          if (next !== null) preview(next);
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current) return;
          const next = msAt(event.clientX);
          if (next === null) return;
          pendingMsRef.current = next;
          if (previewFrameRef.current !== null) return;
          previewFrameRef.current = requestAnimationFrame(() => {
            previewFrameRef.current = null;
            const pending = pendingMsRef.current;
            if (pending === null) return;
            preview(pending);
          });
        }}
        onPointerUp={(event) => {
          const next = pendingMsRef.current;
          draggingRef.current = false;
          try {
            event.currentTarget.releasePointerCapture(event.pointerId);
          } catch {
            // Capture can already be gone when the pointer leaves the window.
          }
          commit(next);
        }}
        onPointerCancel={() => {
          const next = pendingMsRef.current;
          draggingRef.current = false;
          commit(next);
        }}
        onLostPointerCapture={() => {
          if (!draggingRef.current) return;
          const next = pendingMsRef.current;
          draggingRef.current = false;
          commit(next);
        }}
      >
        {document.events.map((event) => (
          <div
            className={`wave__cue${event.id === activeId ? ' wave__cue--active' : ''}`}
            key={event.id}
            style={{
              left: `${(event.startMs / span) * 100}%`,
              width: `${Math.max(0.18, ((event.endMs - event.startMs) / span) * 100)}%`,
            }}
          />
        ))}
        <div className="wave__bars">
          {waveform.map((value, index) => {
            const height = Math.max(2, value * 34);
            const speaking = value > 0.25;
            return (
              <span
                className={`wave__bar${speaking ? ' wave__bar--speech' : ''}`}
                key={index}
                style={{ height: `${height}px` }}
              />
            );
          })}
        </div>
        <div
          className="wave__playhead"
          style={{ left: `${Math.min(100, (displayMs / span) * 100)}%` }}
        />
        <span className="wave__label">AUDIO PEAKS · 8 kHz MONO</span>
      </div>
    </div>
  );
}
