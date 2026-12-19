import type { PointerEvent as ReactPointerEvent } from 'react';

interface DragHandlers {
  onMove: (clientX: number) => void;
  onEnd: (clientX: number, cancelled: boolean) => void;
}

/**
 * One pointer drag session that keeps receiving moves after the pointer leaves
 * the control or the window. Capturing on the element alone is unreliable in
 * WebView2 when the pointer crosses a video surface, which is why the move/up
 * listeners live on the window and the body cursor is locked during the drag.
 *
 * Returns a cleanup function so an unmount in the middle of a drag cannot leave
 * document-level listeners behind.
 */
export function beginPointerDrag(
  event: ReactPointerEvent<HTMLElement>,
  handlers: DragHandlers,
): () => void {
  if (event.button !== 0 || !event.isPrimary) return () => undefined;
  event.preventDefault();

  const target = event.currentTarget;
  const pointerId = event.pointerId;
  let active = true;
  let lastClientX = event.clientX;

  document.body.classList.add('is-scrubbing');
  try {
    target.setPointerCapture(pointerId);
  } catch {
    // Window listeners below still carry the drag when capture is unavailable.
  }

  const move = (next: PointerEvent) => {
    if (!active || next.pointerId !== pointerId) return;
    next.preventDefault();
    lastClientX = next.clientX;
    handlers.onMove(lastClientX);
  };

  const finish = (cancelled: boolean, clientX: number) => {
    if (!active) return;
    lastClientX = clientX;
    cleanup();
    handlers.onEnd(lastClientX, cancelled);
  };

  const onPointerUp = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    finish(false, next.clientX);
  };
  const onPointerCancel = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    finish(true, lastClientX);
  };
  const onLostPointerCapture = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    finish(true, lastClientX);
  };
  const onMouseUp = (next: MouseEvent) => finish(false, next.clientX);
  const onKeyDown = (next: KeyboardEvent) => {
    if (next.key === 'Escape') finish(true, lastClientX);
  };
  const onWindowBlur = () => {
    if (!active) return;
    finish(true, lastClientX);
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') finish(true, lastClientX);
  };
  const onPageHide = () => finish(true, lastClientX);

  const cleanup = () => {
    if (!active) return;
    active = false;
    document.body.classList.remove('is-scrubbing');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
    window.removeEventListener('mouseup', onMouseUp, true);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    target.removeEventListener('lostpointercapture', onLostPointerCapture);
    try {
      target.releasePointerCapture(pointerId);
    } catch {
      // Capture is already gone if the browser cancelled the pointer.
    }
  };

  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerCancel, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibilityChange);
  target.addEventListener('lostpointercapture', onLostPointerCapture);

  return cleanup;
}
