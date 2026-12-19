import { useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../../stores/projectStore.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';
import { formatDuration } from '../../lib/format.js';
import { demoWaveform } from '../../lib/demo.js';
import { beginPointerDrag } from '../../lib/pointer-drag.js';
import { downsampleWaveform } from '../../lib/waveform.js';

interface TimelineProps {
  onPreviewSeek?: (ms: number) => void;
  onSeek?: (ms: number, resume: boolean) => void;
}

export function Timeline({ onPreviewSeek, onSeek }: TimelineProps) {
  const document = useProjectStore((state) => state.document);
  const durationMs = usePlaybackStore((state) => state.durationMs);
  const playing = usePlaybackStore((state) => state.playing);
  const storedWaveform = usePlaybackStore((state) => state.waveform);
  const storeSeek = usePlaybackStore((state) => state.seek);
  const storePlay = usePlaybackStore((state) => state.play);
  const storePause = usePlaybackStore((state) => state.pause);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const resumeRef = useRef(false);
  const previewFrameRef = useRef<number | null>(null);
  const pendingMsRef = useRef<number | null>(null);
  const [dragMs, setDragMs] = useState<number | null>(null);

  useEffect(() => {
    return () => {
      if (previewFrameRef.current !== null) cancelAnimationFrame(previewFrameRef.current);
      dragCleanupRef.current?.();
    };
  }, []);

  const waveform = useMemo(
    () => downsampleWaveform(storedWaveform.length > 0 ? storedWaveform : demoWaveform(190)),
    [storedWaveform],
  );
  const span = Math.max(1, durationMs);
  // Selecting the active cue id makes this component re-render only at cue
  // boundaries, not on every 22 Hz playhead update.
  const activeId = usePlaybackStore((state) => {
    const active = document.events.find(
      (event) => event.startMs <= state.currentMs && event.endMs > state.currentMs,
    );
    return active?.id ?? null;
  });
  const bars = useMemo(
    () =>
      waveform.map((value, index) => {
        const height = Math.max(2, value * 34);
        const speaking = value > 0.25;
        return (
          <span
            className={`wave__bar${speaking ? ' wave__bar--speech' : ''}`}
            key={index}
            style={{ height: `${height}px` }}
          />
        );
      }),
    [waveform],
  );
  const cues = useMemo(
    () =>
      document.events.map((event) => (
        <div
          className={`wave__cue${event.id === activeId ? ' wave__cue--active' : ''}`}
          key={event.id}
          style={{
            left: `${(event.startMs / span) * 100}%`,
            width: `${Math.max(0.18, ((event.endMs - event.startMs) / span) * 100)}%`,
          }}
        />
      )),
    [activeId, document.events, span],
  );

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
          resumeRef.current = playing;
          dragCleanupRef.current?.();
          dragCleanupRef.current = beginPointerDrag(event, {
            onMove(clientX) {
              const next = msAt(clientX);
              if (next === null) return;
              pendingMsRef.current = next;
              if (previewFrameRef.current !== null) return;
              previewFrameRef.current = requestAnimationFrame(() => {
                previewFrameRef.current = null;
                const pending = pendingMsRef.current;
                if (pending === null) return;
                preview(pending);
              });
            },
            onEnd(clientX, cancelled) {
              dragCleanupRef.current = null;
              const next = pendingMsRef.current ?? msAt(clientX);
              if (cancelled) {
                resumeRef.current = false;
                storePause();
              }
              commit(next);
            },
          });
          const next = msAt(event.clientX);
          if (next !== null) preview(next);
        }}
      >
        {cues}
        <div className="wave__bars">{bars}</div>
        <WavePlayhead span={span} dragMs={dragMs} />
        <span className="wave__label">AUDIO PEAKS · 8 kHz MONO</span>
      </div>
    </div>
  );
}

function WavePlayhead({ span, dragMs }: { span: number; dragMs: number | null }) {
  const currentMs = usePlaybackStore((state) => state.currentMs);
  const displayMs = dragMs ?? currentMs;
  return (
    <div
      className="wave__playhead"
      style={{ left: `${Math.min(100, (displayMs / span) * 100)}%` }}
    />
  );
}
