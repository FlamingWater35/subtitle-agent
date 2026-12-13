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

  const finish = (cancelled: boolean) => (next: PointerEvent) => {
    if (!active || next.pointerId !== pointerId) return;
    lastClientX = next.clientX;
    cleanup();
    handlers.onEnd(lastClientX, cancelled);
  };

  const onPointerUp = finish(false);
  const onPointerCancel = finish(true);
  const onWindowBlur = () => {
    if (!active) return;
    cleanup();
    handlers.onEnd(lastClientX, true);
  };

  const cleanup = () => {
    if (!active) return;
    active = false;
    document.body.classList.remove('is-scrubbing');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('blur', onWindowBlur);
    try {
      target.releasePointerCapture(pointerId);
    } catch {
      // Capture is already gone if the browser cancelled the pointer.
    }
  };

  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('blur', onWindowBlur);

  return cleanup;
}
