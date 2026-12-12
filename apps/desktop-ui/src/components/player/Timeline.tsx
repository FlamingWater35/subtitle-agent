import { useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../../stores/projectStore.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';
import { formatDuration } from '../../lib/format.js';
import { demoWaveform } from '../../lib/demo.js';

export function Timeline() {
  const document = useProjectStore((state) => state.document);
  const currentMs = usePlaybackStore((state) => state.currentMs);
  const durationMs = usePlaybackStore((state) => state.durationMs);
  const storedWaveform = usePlaybackStore((state) => state.waveform);
  const seek = usePlaybackStore((state) => state.seek);
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const waveform = storedWaveform.length > 0 ? storedWaveform : demoWaveform(190);
  const activeId = useMemo(() => {
    const active = document.events.find(
      (event) => event.startMs <= currentMs && event.endMs > currentMs,
    );
    return active?.id ?? null;
  }, [document.events, currentMs]);

  const seekAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    seek(((clientX - rect.left) / rect.width) * durationMs);
  };

  return (
    <div className="timeline" aria-label="Audio waveform and subtitle cues">
      <div className="timeline__head">
        <span className="timeline__title">Waveform / cue map</span>
        <span className="timeline__hint">
          {document.events.length} cues · {formatDuration(durationMs)} · click to seek
        </span>
      </div>
      <div
        className="wave"
        ref={trackRef}
        onPointerDown={(event) => {
          setDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
          seekAt(event.clientX);
        }}
        onPointerMove={(event) => {
          if (dragging) seekAt(event.clientX);
        }}
        onPointerUp={(event) => {
          setDragging(false);
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
      >
        {document.events.map((event) => (
          <div
            className={`wave__cue${event.id === activeId ? ' wave__cue--active' : ''}`}
            key={event.id}
            style={{
              left: `${(event.startMs / durationMs) * 100}%`,
              width: `${Math.max(0.18, ((event.endMs - event.startMs) / durationMs) * 100)}%`,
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
          style={{ left: `${Math.min(100, (currentMs / durationMs) * 100)}%` }}
        />
        <span className="wave__label">AUDIO PEAKS · 8 kHz MONO</span>
      </div>
    </div>
  );
}