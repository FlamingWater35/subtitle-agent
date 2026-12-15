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
import { CJK_FALLBACK_FAMILIES, cjkFallbackKind } from '../../lib/preview-fonts.js';

export type JassubStatus = 'loading' | 'ready' | 'fallback';

interface JassubPreviewProps {
  document: SubtitleDocument;
  currentMs: number;
  playing: boolean;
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
  currentMs,
  playing,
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
  const currentMsRef = useRef(currentMs);
  currentMsRef.current = currentMs;
  const [failed, setFailed] = useState(false);
  const [renderDoc, setRenderDoc] = useState(document);
  const [fallbackFamily, setFallbackFamily] = useState<string | null>(null);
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
    // JASSUB takes ownership of the canvas and removes it on destroy. Keep it outside
    // React's child list so StrictMode's double-effect teardown cannot fight the DOM.
    const canvas = globalThis.document.createElement('canvas');
    canvas.className = 'stage__jassub';
    canvas.width = renderDoc.scriptInfo.playResX;
    canvas.height = renderDoc.scriptInfo.playResY;
    canvas.setAttribute('aria-hidden', 'true');
    host.replaceChildren(canvas);
    let cancelled = false;
    let instance: JASSUB | null = null;

    setFailed(false);
    onStatus('loading');
    try {
      instance = new JASSUB({
        canvas,
        subContent: serializeAss(renderDoc),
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
          const render = () =>
            instance!.manualRender({
              expectedDisplayTime: performance.now(),
              width: renderDoc.scriptInfo.playResX,
              height: renderDoc.scriptInfo.playResY,
              mediaTime: currentMs / 1000,
            });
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
      instanceRef.current = null;
      void instance?.destroy().catch(() => undefined);
      canvas.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableFonts, fallbackFamily, fontBytes, synthetic, renderDoc]);

  useEffect(() => {
    if (!synthetic || failed) return;
    const instance = instanceRef.current;
    if (!instance) return;
    void instance
      .manualRender({
        expectedDisplayTime: performance.now(),
        width: renderDoc.scriptInfo.playResX,
        height: renderDoc.scriptInfo.playResY,
        mediaTime: currentMs / 1000,
      })
      .catch(() => {
        setFailed(true);
        onStatus('fallback');
      });
  }, [currentMs, failed, onStatus, renderDoc.scriptInfo.playResX, renderDoc.scriptInfo.playResY, synthetic]);

  useEffect(() => {
    if (synthetic || !videoReady) return;
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let instance: JASSUB | null = null;
    let animationFrame = 0;
    let loopRunning = false;
    let renderFailed = false;
    let ready = false;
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
    const renderNow = async () => {
      if (!instance || cancelled || !ready) return;
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!(width > 0 && height > 0)) return;
      if (video.readyState < 2) return;
      await instance.manualRender({
        expectedDisplayTime: performance.now(),
        width,
        height,
        mediaTime: video.currentTime,
      });
    };
    const requestRender = () => {
      void renderNow().catch(fail);
    };
    const tick = () => {
      if (cancelled || !loopRunning) return;
      requestRender();
      animationFrame = requestAnimationFrame(tick);
    };
    const startLoop = () => {
      if (loopRunning || cancelled) return;
      loopRunning = true;
      animationFrame = requestAnimationFrame(tick);
    };
    const stopLoop = () => {
      loopRunning = false;
      cancelAnimationFrame(animationFrame);
    };

    try {
      instance = new JASSUB({
        video,
        subContent: serializeAss(renderDoc),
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
      video.addEventListener('seeked', requestRender);
      video.addEventListener('loadeddata', requestRender);
      video.addEventListener('timeupdate', requestRender);
      video.addEventListener('pause', requestRender);
      video.addEventListener('play', startLoop);
      video.addEventListener('playing', startLoop);
      video.addEventListener('pause', stopLoop);
      video.addEventListener('ended', stopLoop);
      if (!video.paused) startLoop();
      void instance.ready
        .then(async () => {
          if (cancelled) return;
          ready = true;
          await renderNow();
          await new Promise((resolve) => setTimeout(resolve, 30));
          await renderNow();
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
      video.removeEventListener('loadeddata', requestRender);
      video.removeEventListener('timeupdate', requestRender);
      video.removeEventListener('pause', requestRender);
      video.removeEventListener('play', startLoop);
      video.removeEventListener('playing', startLoop);
      video.removeEventListener('pause', stopLoop);
      video.removeEventListener('ended', stopLoop);
      instanceRef.current = null;
      void instance?.destroy().catch(() => undefined);
    };
  }, [availableFonts, fallbackFamily, fontBytes, onStatus, renderDoc, synthetic, videoReady, videoRef]);

  useEffect(() => {
    if (!synthetic || failed || !playing) return;
    let frame = 0;
    const tick = () => {
      const instance = instanceRef.current;
      if (instance) {
        void instance
          .manualRender({
            expectedDisplayTime: performance.now(),
            width: renderDoc.scriptInfo.playResX,
            height: renderDoc.scriptInfo.playResY,
            mediaTime: currentMsRef.current / 1000,
          })
          .catch(() => undefined);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [failed, playing, renderDoc.scriptInfo.playResX, renderDoc.scriptInfo.playResY, synthetic]);

  if (synthetic) {
    return <div ref={hostRef} className="stage__jassub-host" data-jassub={failed ? 'fallback' : 'pending'} />;
  }
  return null;
}
