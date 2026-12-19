// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Timeline } from './Timeline.js';
import { usePlaybackStore } from '../../stores/playbackStore.js';

afterEach(() => {
  usePlaybackStore.getState().setWaveform([]);
});

describe('Timeline waveform', () => {
  it('caps long waveforms so the cue map keeps a small DOM', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    usePlaybackStore
      .getState()
      .setWaveform(Array.from({ length: 100_000 }, (_, index) => (index % 10) / 10));
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | null = null;
    act(() => {
      root = createRoot(container);
      root.render(<Timeline />);
    });
    expect(container.querySelectorAll('.wave__bar')).toHaveLength(200);
    act(() => root?.unmount());
    container.remove();
  });
});
