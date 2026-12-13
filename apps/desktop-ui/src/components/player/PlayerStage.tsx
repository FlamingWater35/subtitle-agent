import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useProjectStore } from '../../stores/projectStore.js';
import { usePlaybackStore, type PlaybackRate } from '../../stores/playbackStore.js';
import { formatDuration, formatDurationLong } from '../../lib/format.js';
import { SubtitleOverlay } from './SubtitleOverlay.js';
import { PositionEditor } from './PositionEditor.js';
import { DrawingOverlay } from './DrawingOverlay.js';
import { JassubPreview, type JassubStatus } from './JassubPreview.js';
import { Timeline } from './Timeline.js';

function DemoScene() {
  return (
    <div className="stage__scene" aria-hidden="true">
      <div className="scene__glow" />
      <div className="scene__canopy" />
      <div className="scene__light scene__light--a" />
      <div className="scene__light scene__light--b" />
      <div className="scene__light scene__light--c" />
      <div className="scene__train">
        <div className="scene__train-door" />
      </div>
      <div className="scene__floor" />
      <div className="scene__platform" />
      <div className="scene__rain" />
      <div className="scene__vignette" />
      <div className="scene__grain" />
    </div>
  );
}

export function PlayerStage() {
  const media = useProjectStore((state) => state.media);
  const document = useProjectStore((state) => state.document);
  const playbackUrl = useProjectStore((state) => state.playbackUrl);
  const fileName = useProjectStore((state) => state.fileName);
  const currentMs = usePlaybackStore((state) => state.currentMs);
  const durationMs = usePlaybackStore((state) => state.durationMs);
  const playing = usePlaybackStore((state) => state.playing);
  const rate = usePlaybackStore((state) => state.rate);
  const muted = usePlaybackStore((state) => state.muted);
  const showSubtitles = usePlaybackStore((state) => state.showSubtitles);
  const seek = usePlaybackStore((state) => state.seek);
  const toggle = usePlaybackStore((state) => state.toggle);
  const setRate = usePlaybackStore((state) => state.setRate);
  const toggleMuted = usePlaybackStore((state) => state.toggleMuted);
  const toggleSubtitles = usePlaybackStore((state) => state.toggleSubtitles);

  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const seekTargetRef = useRef<number | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const resumeAfterScrubRef = useRef(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 380 });
  const [dragMs, setDragMs] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const dragMsRef = useRef<number | null>(null);
  const [jassubStatus, setJassubStatus] = useState<JassubStatus>('loading');
  const [videoReady, setVideoReady] = useState(false);
  const synthetic = !playbackUrl;

  const clearSeekTarget = () => {
    seekTargetRef.current = null;
    if (seekTimerRef.current !== null) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }
  };

  const settleSeek = () => {
    clearSeekTarget();
    const video = videoRef.current;
    if (video && usePlaybackStore.getState().playing) {
      void video.play().catch(() => usePlaybackStore.getState().pause());
    }
  };

  const seekTo = (ms: number, resume: boolean) => {
    const next = Math.max(0, Math.min(durationMs, Math.round(ms)));
    seekTargetRef.current = next;
    seek(next);
    const video = videoRef.current;
    if (!video || synthetic) {
      seekTargetRef.current = null;
      return;
    }
    try {
      video.currentTime = next / 1000;
    } catch {
      // The next metadata/frame event retries; keep the store value.
    }
    if (resume) {
      void video.play().catch(() => usePlaybackStore.getState().pause());
    }
    if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
    seekTimerRef.current = window.setTimeout(settleSeek, 1500);
  };

  useEffect(() => {
    clearSeekTarget();
    return clearSeekTarget;
  }, [playbackUrl]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setStageSize({
          width: Math.max(0, entry.contentRect.width),
          height: Math.max(120, entry.contentRect.height),
        });
      }
    });
    observer.observe(element);
    setStageSize({
      width: Math.max(0, element.clientWidth),
      height: Math.max(120, element.clientHeight),
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastEmit = 0;
    const loop = (now: number) => {
      const delta = Math.min(120, now - last);
      last = now;
      const state = usePlaybackStore.getState();
      if (synthetic) {
        if (state.playing) state.tick(delta);
      } else {
        const video = videoRef.current;
        if (video) {
          if (state.playing && video.paused) {
            void video.play().catch(() => state.pause());
          } else if (!state.playing && !video.paused) {
            video.pause();
          }
          if (now - lastEmit > 45) {
            if (seekTargetRef.current === null && !video.seeking) {
              const next = Math.round(video.currentTime * 1000);
              if (Number.isFinite(next)) {
                usePlaybackStore.setState({ currentMs: Math.max(0, Math.min(state.durationMs, next)) });
              }
            }
            lastEmit = now;
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [synthetic]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || synthetic) return;
    if (seekTargetRef.current !== null) return;
    const target = currentMs / 1000;
    if (Number.isFinite(target) && Math.abs(video.currentTime - target) > 0.22) {
      seekTargetRef.current = currentMs;
      try {
        video.currentTime = target;
      } catch {
        // Some formats reject a seek before metadata; the next frame retries.
      }
      if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = window.setTimeout(settleSeek, 1500);
    }
  }, [currentMs, synthetic, playbackUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    video.muted = muted;
  }, [rate, muted, playbackUrl]);

  const fps = media?.fps || 24;
  const frameMs = 1000 / fps;

  const timeFromPointer = (clientX: number, element: HTMLElement): number | null => {
    const rect = element.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return fraction * durationMs;
  };

  const resolution = media ? `${media.width} × ${media.height}` : '1920 × 1080';
  const fpsLabel = media?.fps ? media.fps.toFixed(3) : '23.976';
  const displayMs = dragMs ?? currentMs;
  const progress = durationMs > 0 ? Math.min(100, (displayMs / durationMs) * 100) : 0;

  const ticks = useMemo(() => [0, 0.25, 0.5, 0.75, 1], []);

  return (
    <section className="stage-card" aria-label="Video preview">
      <div className="stage" ref={stageRef}>
        {synthetic ? (
          <DemoScene />
        ) : (
          <video
            ref={videoRef}
            className="stage__video"
            src={playbackUrl}
            playsInline
            preload="metadata"
            onSeeked={() => {
              settleSeek();
            }}
            onLoadedMetadata={(event) => {
              const duration = event.currentTarget.duration;
              if (Number.isFinite(duration) && duration > 0) {
                usePlaybackStore.getState().setDuration(duration * 1000);
              }
              const pending = usePlaybackStore.getState().currentMs;
              if (pending > 0 && Number.isFinite(pending)) {
                try {
                  event.currentTarget.currentTime = pending / 1000;
                } catch {
                  // Keep the store position; the next seek effect retries.
                }
              }
              setVideoReady(true);
            }}
            onEnded={() => usePlaybackStore.getState().pause()}
          />
        )}

        <div className="stage__meta">
          <span className="stage__meta-tag stage__meta-tag--cue">SCENE 04 / PLATFORM</span>
          <span className="stage__meta-tag">{synthetic ? 'SYNTHETIC DEMO STAGE' : 'SOURCE PREVIEW'}</span>
        </div>
        <div className="stage__topright">
          <span className="stage__badge">{resolution}</span>
          <span className="stage__badge">{fpsLabel} FPS</span>
          <span className="stage__badge">
            <Subtitles /> {jassubStatus === 'ready' ? 'LIBASS' : synthetic ? 'ASS OVERLAY' : 'PREVIEW'}
          </span>
        </div>

        <JassubPreview
          document={document}
          currentMs={currentMs}
          playing={playing}
          synthetic={synthetic}
          videoRef={videoRef}
          videoReady={videoReady}
          onStatus={setJassubStatus}
        />
        {jassubStatus !== 'ready' ? <SubtitleOverlay stageHeight={stageSize.height} /> : null}
        <DrawingOverlay />
        <PositionEditor stageWidth={stageSize.width} stageHeight={stageSize.height} />

        {synthetic ? <div className="stage__demo-note">Demo stage · synthetic playback · no media upload</div> : null}

        <div className="stage__controls">
          <div className="transport">
            <button
              type="button"
              className="transport__btn"
              aria-label="Step back one frame"
              onClick={() => {
                usePlaybackStore.getState().pause();
                seekTo(currentMs - frameMs, false);
              }}
            >
              <SkipBack />
            </button>
            <button
              type="button"
              className="transport__btn transport__play"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={toggle}
            >
              {playing ? <Pause /> : <Play />}
            </button>
            <button
              type="button"
              className="transport__btn"
              aria-label="Step forward one frame"
              onClick={() => {
                usePlaybackStore.getState().pause();
                seekTo(currentMs + frameMs, false);
              }}
            >
              <SkipForward />
            </button>
            <span className="transport__time mono">
              {formatDuration(displayMs)} <span>/ {formatDuration(durationMs)}</span>
            </span>
            <span className="transport__spacer" />
            <button
              type="button"
              className="transport__btn"
              aria-label={showSubtitles ? 'Hide subtitles' : 'Show subtitles'}
              aria-pressed={showSubtitles}
              onClick={toggleSubtitles}
              style={{ color: showSubtitles ? 'var(--cue)' : undefined }}
            >
              <Subtitles />
            </button>
            <button
              type="button"
              className="transport__btn"
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={toggleMuted}
            >
              {muted ? <VolumeX /> : <Volume2 />}
            </button>
            <select
              className="transport__select"
              aria-label="Playback speed"
              value={rate}
              onChange={(event) => setRate(Number(event.target.value) as PlaybackRate)}
            >
              <option value={0.25}>0.25×</option>
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={1.5}>1.5×</option>
              <option value={2}>2×</option>
            </select>
            <button
              type="button"
              className="transport__btn"
              aria-label="Full screen preview"
              onClick={() => void stageRef.current?.requestFullscreen?.()}
            >
              <Maximize2 />
            </button>
          </div>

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
              draggingRef.current = true;
              resumeAfterScrubRef.current = usePlaybackStore.getState().playing;
              event.currentTarget.setPointerCapture(event.pointerId);
              const next = timeFromPointer(event.clientX, event.currentTarget);
              dragMsRef.current = next;
              setDragMs(next);
            }}
            onPointerMove={(event) => {
              if (!draggingRef.current) return;
              const next = timeFromPointer(event.clientX, event.currentTarget);
              if (next === null) return;
              dragMsRef.current = next;
              setDragMs(next);
            }}
            onPointerUp={(event) => {
              const next = dragMsRef.current;
              draggingRef.current = false;
              dragMsRef.current = null;
              setDragMs(null);
              event.currentTarget.releasePointerCapture(event.pointerId);
              if (next !== null) seekTo(next, resumeAfterScrubRef.current);
            }}
            onPointerCancel={() => {
              const next = dragMsRef.current;
              draggingRef.current = false;
              dragMsRef.current = null;
              setDragMs(null);
              if (next !== null) seekTo(next, resumeAfterScrubRef.current);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') seekTo(currentMs - frameMs, false);
              if (event.key === 'ArrowRight') seekTo(currentMs + frameMs, false);
            }}
          >
            <div className="scrub__rail">
              <div className="scrub__fill" style={{ width: `${progress}%` }} />
            </div>
            <div className="scrub__knob" style={{ left: `${progress}%` }} />
          </div>
          <div className="transport__time" style={{ fontSize: 8, marginLeft: 0, color: '#566072' }}>
            {ticks.map((tick) => (
              <span
                key={tick}
                style={{
                  display: 'inline-block',
                  width: '20%',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                {formatDuration(durationMs * tick)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <Timeline />
      <div className="save-state" style={{ padding: '5px 11px', borderTop: '1px solid var(--hairline)', background: '#101319' }}>
        <span className="dot" style={{ color: synthetic ? 'var(--cue)' : 'var(--good)' }} />
        {synthetic ? 'Synthetic demo stage' : fileName || 'Local media'} · {formatDurationLong(durationMs)} ·{' '}
        {jassubStatus === 'ready' ? 'JASSUB / libass' : 'typographic fallback'} preview
      </div>
    </section>
  );
}
