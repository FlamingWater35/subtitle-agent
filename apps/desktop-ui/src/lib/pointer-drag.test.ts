// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { beginPointerDrag } from './pointer-drag.js';

function fire(type: string, props: Record<string, unknown>): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(event, key, { configurable: true, value });
  }
  window.dispatchEvent(event);
}

function startDrag(onMove = vi.fn(), onEnd = vi.fn()) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const event = {
    button: 0,
    isPrimary: true,
    pointerId: 1,
    clientX: 100,
    currentTarget: target,
    preventDefault: vi.fn(),
  } as unknown as ReactPointerEvent<HTMLDivElement>;
  const cleanup = beginPointerDrag(event, { onMove, onEnd });
  return { target, cleanup, onMove, onEnd };
}

afterEach(() => {
  document.body.classList.remove('is-scrubbing');
  document.body.innerHTML = '';
});

describe('beginPointerDrag', () => {
  it('locks the cursor during a drag and releases it on pointerup', () => {
    const { cleanup, onMove, onEnd } = startDrag();
    expect(document.body.classList.contains('is-scrubbing')).toBe(true);

    fire('pointermove', { pointerId: 1, clientX: 140, buttons: 1 });
    fire('pointerup', { pointerId: 1, clientX: 170 });

    expect(onMove).toHaveBeenCalledWith(140);
    expect(onEnd).toHaveBeenCalledWith(170, false);
    expect(document.body.classList.contains('is-scrubbing')).toBe(false);
    cleanup();
  });

  it('cancels when the window loses focus mid-drag', () => {
    const { onMove, onEnd } = startDrag();
    fire('blur', {});

    expect(onMove).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledWith(100, true);
    expect(document.body.classList.contains('is-scrubbing')).toBe(false);
  });

  it('cancels on Escape and ignores other pointers', () => {
    const { onEnd } = startDrag();
    fire('pointerup', { pointerId: 2, clientX: 999 });
    fire('keydown', { key: 'Escape' });

    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith(100, true);
    expect(document.body.classList.contains('is-scrubbing')).toBe(false);
  });
});
