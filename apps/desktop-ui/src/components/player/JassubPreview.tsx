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
  const loadedFonts = useFontStore((state) => state.fonts);
  const instanceRef = useRef<JASSUB | null>(null);
  const currentMsRef = useRef(currentMs);
  currentMsRef.current = currentMs;
  const [failed, setFailed] = useState(false);
  const [renderDoc, setRenderDoc] = useState(document);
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
  }, [availableFonts, fontBytes, synthetic, renderDoc]);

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
    if (synthetic || !videoReady || !videoRef.current) return;
    let cancelled = false;
    let instance: JASSUB | null = null;
    setFailed(false);
    onStatus('loading');
    try {
      instance = new JASSUB({
        video: videoRef.current,
        subContent: serializeAss(renderDoc),
        workerUrl,
        wasmUrl,
        modernWasmUrl,
        wasmWorkerUrl,
        modernWasmWorkerUrl,
        fonts: fontBytes,
        availableFonts,
      });
      instanceRef.current = instance;
      void instance.ready
        .then(() => {
          if (!cancelled) onStatus('ready');
        })
        .catch(() => {
          if (!cancelled) {
            setFailed(true);
            onStatus('fallback');
          }
        });
    } catch {
      setFailed(true);
      onStatus('fallback');
    }
    return () => {
      cancelled = true;
      instanceRef.current = null;
      void instance?.destroy().catch(() => undefined);
    };
  }, [availableFonts, fontBytes, onStatus, renderDoc, synthetic, videoReady, videoRef]);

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
