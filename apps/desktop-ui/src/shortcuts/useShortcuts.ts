import { useEffect } from 'react';
import { useProjectStore } from '../stores/projectStore.js';
import { usePlaybackStore } from '../stores/playbackStore.js';
import { useUiStore } from '../stores/uiStore.js';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const dialog = useUiStore.getState().dialog;
      const modifier = event.metaKey || event.ctrlKey;
      const typing = isTypingTarget(event.target);

      if (event.key === 'Escape' && dialog) {
        event.preventDefault();
        useUiStore.getState().closeDialog();
        return;
      }

      if (modifier && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        useUiStore.getState().focusPrompt();
        return;
      }
      if (modifier && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void useProjectStore.getState().saveProject();
        return;
      }
      if (modifier && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        useUiStore.getState().openDialog('export');
        return;
      }
      if (modifier && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) useProjectStore.getState().redo();
        else useProjectStore.getState().undo();
        return;
      }

      if (typing || dialog) return;
      if (!useProjectStore.getState().loaded) return;

      const playback = usePlaybackStore.getState();
      const fps = useProjectStore.getState().media?.fps || 24;
      const frameMs = 1000 / fps;

      if (event.code === 'Space' || event.key === 'k') {
        event.preventDefault();
        playback.toggle();
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === ',' || event.key === 'j') {
        event.preventDefault();
        playback.pause();
        playback.seek(playback.currentMs - (event.shiftKey || event.key === 'j' ? 1000 : frameMs));
        return;
      }
      if (event.key === 'ArrowRight' || event.key === '.' || event.key === 'l') {
        event.preventDefault();
        playback.pause();
        playback.seek(playback.currentMs + (event.shiftKey ? 1000 : frameMs));
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        playback.seek(0);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        playback.seek(playback.durationMs);
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}