import { useEffect, useMemo, useRef, useState } from 'react';
import JASSUB from 'jassub';
import workerUrl from 'jassub/dist/worker/worker.js?worker&url';
import wasmUrl from 'jassub/dist/wasm/jassub-worker.wasm?url';
import modernWasmUrl from 'jassub/dist/wasm/jassub-worker-modern.wasm?url';
import wasmWorkerUrl from 'jassub/dist/wasm/jassub-worker.js?url';
import modernWasmWorkerUrl from 'jassub/dist/wasm/jassub-worker-modern.js?url';
import { serializeAss, type SubtitleDocument } from '@subtitle-agent/core-domain';
import { usePlatform } from '../../di/PlatformContext.js';
import { useFontStore } from '../../stores/fontStore.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';
import { CJK_FALLBACK_FAMILIES, cjkFallbackKind } from '../../lib/preview-fonts.js';

export type JassubStatus = 'loading' | 'ready' | 'fallback';

interface JassubPreviewProps {
  document: SubtitleDocument;
  synthetic: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoReady: boolean;
  onStatus: (status: JassubStatus) => void;
}

/**
 * libass/WASM renderer. Video mode attaches to the native <video>; the synthetic demo
 * stage uses canvas-only manual rendering at the same PlayRes coordinates. If WebGL,
 * workers, or the WASM assets are unavailable we report a fallback so the DOM overlay
 * can take over.
 */
export function JassubPreview({
  document,
  synthetic,
  videoRef,
  videoReady,
  onStatus,
}: JassubPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const platform = usePlatform();
  const ensureFont = useFontStore((state) => state.ensure);
  const ensureBundled = useFontStore((state) => state.ensureBundled);
  const loadedFonts = useFontStore((state) => state.fonts);
  const instanceRef = useRef<JASSUB | null>(null);
  const [failed, setFailed] = useState(false);
  const [renderDoc, setRenderDoc] = useState(document);
  const [fallbackFamily, setFallbackFamily] = useState<string | null>(null);
  const latestDocRef = useRef(renderDoc);
  latestDocRef.current = renderDoc;
  const trackContent = useMemo(() => serializeAss(renderDoc), [renderDoc]);
  const needsFontFallback = cjkFallbackKind(renderDoc) !== null;
  const lastTrackRef = useRef<string | null>(null);
  const fontAssets = useMemo(() => Object.values(loadedFonts), [loadedFonts]);
  const fontBytes = useMemo(() => fontAssets.map((font) => font.bytes), [fontAssets]);
  const availableFonts = useMemo(
    () => Object.fromEntries(fontAssets.map((font) => [font.family, font.bytes])),
    [fontAssets],
  );

  useEffect(() => {
    if (renderDoc === document) return;
    const timer = window.setTimeout(() => setRenderDoc(document), 180);
    return () => window.clearTimeout(timer);
  }, [document, renderDoc]);

  useEffect(() => {
    const families = new Set(Object.values(renderDoc.styles).map((style) => style.fontName));
    for (const family of families) {
      void ensureFont(family, platform).catch(() => undefined);
    }
  }, [ensureFont, platform, renderDoc]);

  useEffect(() => {
    const kind = cjkFallbackKind(renderDoc);
    if (!kind) {
      setFallbackFamily(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const bundled = await ensureBundled(platform, kind).catch(() => null);
      if (cancelled) return;
      if (bundled) {
        setFallbackFamily(bundled.family);
        return;
      }
      for (const family of CJK_FALLBACK_FAMILIES) {
        const font = await ensureFont(family, platform).catch(() => null);
        if (cancelled) return;
        if (font) {
          setFallbackFamily(font.family);
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ensureBundled, ensureFont, platform, renderDoc]);

  useEffect(() => {
    if (!synthetic) return;
    const host = hostRef.current;
    if (!host) return;
    const initialDoc = latestDocRef.current;
    const initialContent = serializeAss(initialDoc);
    lastTrackRef.current = initialContent;
    // JASSUB takes ownership of the canvas and removes it on destroy. Keep it outside
    // React's child list so StrictMode's double-effect teardown cannot fight the DOM.
    const canvas = globalThis.document.createElement('canvas');
    canvas.className = 'stage__jassub';
    canvas.width = initialDoc.scriptInfo.playResX;
    canvas.height = initialDoc.scriptInfo.playResY;
    canvas.setAttribute('aria-hidden', 'true');
    host.replaceChildren(canvas);
    let cancelled = false;
    let instance: JASSUB | null = null;

    setFailed(false);
    onStatus('loading');
    try {
      instance = new JASSUB({
        canvas,
        subContent: initialContent,
        workerUrl,
        wasmUrl,
        modernWasmUrl,
        wasmWorkerUrl,
        modernWasmWorkerUrl,
        fonts: fontBytes,
        availableFonts,
        ...(fallbackFamily ? { defaultFont: fallbackFamily } : {}),
        queryFonts: false,
        debug: false,
      });
      instanceRef.current = instance;
      void instance.ready
        .then(async () => {
          if (cancelled || !instance) return;
          const render = () => {
            const doc = latestDocRef.current;
            return instance!.manualRender({
              expectedDisplayTime: performance.now(),
              width: doc.scriptInfo.playResX,
              height: doc.scriptInfo.playResY,
              mediaTime: usePlaybackStore.getState().currentMs / 1000,
            });
          };
          // The first call establishes the canvas dimensions and resizes the renderer;
          // the second paints the frame once that resize has settled.
          await render();
          await new Promise((resolve) => setTimeout(resolve, 30));
          await render();
          if (!cancelled) onStatus('ready');
        })
        .catch(() => {
          if (cancelled) return;
          setFailed(true);
          onStatus('fallback');
        });
    } catch {
      setFailed(true);
      onStatus('fallback');
    }

    return () => {
      cancelled = true;
      if (instanceRef.current === instance) instanceRef.current = null;
      lastTrackRef.current = null;
      void instance?.destroy().catch(() => undefined);
      canvas.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableFonts, fallbackFamily, fontBytes, synthetic]);

  useEffect(() => {
    if (!synthetic || failed) return;
    return usePlaybackStore.subscribe((state, previous) => {
      if (state.currentMs === previous.currentMs) return;
      // The demo playhead advances at ~22 Hz, so one paint per store change is
      // enough; there is no need to repaint at the display's full refresh rate.
      const instance = instanceRef.current;
      if (!instance) return;
      const doc = latestDocRef.current;
      void instance
        .manualRender({
          expectedDisplayTime: performance.now(),
          width: doc.scriptInfo.playResX,
          height: doc.scriptInfo.playResY,
          mediaTime: state.currentMs / 1000,
        })
        .catch(() => {
          setFailed(true);
          onStatus('fallback');
        });
    });
  }, [failed, onStatus, synthetic]);

  useEffect(() => {
    if (synthetic || !videoReady) return;
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let instance: JASSUB | null = null;
    let animationFrame = 0;
    let videoFrameCallback = 0;
    let loopRunning = false;
    let renderFailed = false;
    let ready = false;
    let lastRenderKey = '';
    let lastCompletedKey = '';
    let unsubscribeSeeking: () => void = () => undefined;
    const initialContent = serializeAss(latestDocRef.current);
    lastTrackRef.current = initialContent;
    setFailed(false);
    onStatus('loading');

    const fail = () => {
      if (cancelled || renderFailed) return;
      renderFailed = true;
      setFailed(true);
      onStatus('fallback');
    };

    // JASSUB's video mode normally waits for requestVideoFrameCallback, which does
    // not fire reliably for a paused/seeking WebView video. Drive the same manual
    // render path as the synthetic stage for every seek, document edit, and playback
    // frame so the paused preview always matches the current ASS document.
    const renderNow = async (force = false) => {
      if (!instance || cancelled || !ready) return;
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!(width > 0 && height > 0)) return;
      if (video.readyState < 2) return;
      const renderKey = `${width}x${height}@${video.currentTime.toFixed(3)}`;
      if (!force && renderKey === lastRenderKey) {
        maybeReveal();
        return;
      }
      lastRenderKey = renderKey;
      await instance.manualRender({
        expectedDisplayTime: performance.now(),
        width,
        height,
        mediaTime: video.currentTime,
      });
      lastCompletedKey = renderKey;
      maybeReveal();
    };
    const requestRender = () => {
      void renderNow().catch(fail);
    };
    const supportsVideoFrameCallback =
      typeof video.requestVideoFrameCallback === 'function';
    const tick = () => {
      if (cancelled || !loopRunning) return;
      requestRender();
      animationFrame = requestAnimationFrame(tick);
    };
    const onVideoFrame = () => {
      if (cancelled || !loopRunning || !supportsVideoFrameCallback) return;
      requestRender();
      videoFrameCallback = video.requestVideoFrameCallback(onVideoFrame);
    };
    const startLoop = () => {
      if (loopRunning || cancelled) return;
      loopRunning = true;
      if (supportsVideoFrameCallback) {
        videoFrameCallback = video.requestVideoFrameCallback(onVideoFrame);
      } else {
        animationFrame = requestAnimationFrame(tick);
      }
    };
    const stopLoop = () => {
      loopRunning = false;
      cancelAnimationFrame(animationFrame);
      if (supportsVideoFrameCallback && videoFrameCallback && video.cancelVideoFrameCallback) {
        video.cancelVideoFrameCallback(videoFrameCallback);
        videoFrameCallback = 0;
      }
    };
    const onSeeking = () => {
      // Hide the old libass frame while the decoder lands on the new time;
      // renderNow reveals it again only after the matching frame is drawn.
      lastRenderKey = '';
      lastCompletedKey = '';
      if (instance?._canvas) instance._canvas.style.opacity = '0';
    };
    const maybeReveal = () => {
      if (!instance || cancelled || !ready) return;
      if (video.seeking || usePlaybackStore.getState().seeking) return;
      if (!lastCompletedKey || lastCompletedKey !== lastRenderKey) return;
      instance._canvas.style.opacity = '1';
    };

    try {
      instance = new JASSUB({
        video,
        subContent: initialContent,
        workerUrl,
        wasmUrl,
        modernWasmUrl,
        wasmWorkerUrl,
        modernWasmWorkerUrl,
        fonts: fontBytes,
        availableFonts,
        ...(fallbackFamily ? { defaultFont: fallbackFamily } : {}),
        queryFonts: false,
      });
      instanceRef.current = instance;
      instance._canvas.style.opacity = '1';
      video.addEventListener('seeking', onSeeking);
      video.addEventListener('seeked', requestRender);
      video.addEventListener('loadeddata', requestRender);
      video.addEventListener('timeupdate', requestRender);
      video.addEventListener('pause', requestRender);
      video.addEventListener('play', startLoop);
      video.addEventListener('playing', startLoop);
      video.addEventListener('pause', stopLoop);
      video.addEventListener('ended', stopLoop);
      if (!video.paused) startLoop();
      unsubscribeSeeking = usePlaybackStore.subscribe((state) => {
        if (!state.seeking) maybeReveal();
      });
      void instance.ready
        .then(async () => {
          if (cancelled) return;
          ready = true;
          await renderNow(true);
          await new Promise((resolve) => setTimeout(resolve, 30));
          await renderNow(true);
          if (!cancelled) onStatus('ready');
        })
        .catch(fail);
    } catch {
      fail();
    }
    return () => {
      cancelled = true;
      stopLoop();
      video.removeEventListener('seeked', requestRender);
      video.removeEventListener('seeking', onSeeking);
      video.removeEventListener('loadeddata', requestRender);
      video.removeEventListener('timeupdate', requestRender);
      video.removeEventListener('pause', requestRender);
      video.removeEventListener('play', startLoop);
      video.removeEventListener('playing', startLoop);
      video.removeEventListener('pause', stopLoop);
      video.removeEventListener('ended', stopLoop);
      if (instanceRef.current === instance) instanceRef.current = null;
      lastTrackRef.current = null;
      unsubscribeSeeking();
      void instance?.destroy().catch(() => undefined);
    };
  }, [availableFonts, fallbackFamily, fontBytes, onStatus, synthetic, videoReady, videoRef]);

  useEffect(() => {
    if (failed) return;
    // Let the bundled fallback font load and rebuild the worker first; pushing a
    // CJK track into a worker with no CJK font only logs missing-glyph fallback noise.
    if (needsFontFallback && !fallbackFamily) return;
    const instance = instanceRef.current;
    if (!instance || lastTrackRef.current === trackContent) return;
    let cancelled = false;
    void instance.ready
      .then(async () => {
        if (cancelled || instanceRef.current !== instance || lastTrackRef.current === trackContent) {
          return;
        }
        // JASSUB's worker replaces its libass track in place. Reuse the warm
        // worker and loaded fonts instead of rebuilding the canvas on each edit.
        await instance.renderer.setTrack(trackContent);
        lastTrackRef.current = trackContent;
        if (synthetic) {
          const doc = latestDocRef.current;
          await instance.manualRender({
            expectedDisplayTime: performance.now(),
            width: doc.scriptInfo.playResX,
            height: doc.scriptInfo.playResY,
            mediaTime: usePlaybackStore.getState().currentMs / 1000,
          });
        } else {
          const video = videoRef.current;
          if (video && video.readyState >= 2 && video.videoWidth > 0) {
            await instance.manualRender({
              expectedDisplayTime: performance.now(),
              width: video.videoWidth,
              height: video.videoHeight,
              mediaTime: video.currentTime,
            });
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        onStatus('fallback');
      });
    return () => {
      cancelled = true;
    };
  }, [failed, fallbackFamily, needsFontFallback, onStatus, synthetic, trackContent, videoRef]);

  if (synthetic) {
    return <div ref={hostRef} className="stage__jassub-host" data-jassub={failed ? 'fallback' : 'pending'} />;
  }
  return null;
}
