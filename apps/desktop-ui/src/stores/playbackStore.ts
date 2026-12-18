import { create } from 'zustand';

export type PlaybackRate = 0.25 | 0.5 | 1 | 1.5 | 2;

interface PlaybackState {
  currentMs: number;
  durationMs: number;
  playing: boolean;
  /** True while a seek drag is active or the video is catching up to a seek. */
  seeking: boolean;
  rate: PlaybackRate;
  muted: boolean;
  showSubtitles: boolean;
  waveform: number[];
  setDuration(durationMs: number): void;
  seek(ms: number): void;
  setSeeking(seeking: boolean): void;
  tick(deltaMs: number): void;
  play(): void;
  pause(): void;
  toggle(): void;
  setRate(rate: PlaybackRate): void;
  setMuted(muted: boolean): void;
  toggleMuted(): void;
  setShowSubtitles(show: boolean): void;
  toggleSubtitles(): void;
  setWaveform(waveform: number[]): void;
  reset(): void;
}

export const usePlaybackStore = create<PlaybackState>((set, get) => ({
  currentMs: 0,
  durationMs: 41_500,
  playing: false,
  seeking: false,
  rate: 1,
  muted: true,
  showSubtitles: true,
  waveform: [],

  setDuration(durationMs) {
    set({ durationMs: Math.max(1000, Math.round(durationMs)) });
  },

  seek(ms) {
    const duration = get().durationMs;
    set({ currentMs: Math.max(0, Math.min(duration, Math.round(ms))) });
  },

  setSeeking(seeking) {
    if (get().seeking === seeking) return;
    set({ seeking });
  },

  tick(deltaMs) {
    const { currentMs, durationMs, playing, rate } = get();
    if (!playing) return;
    const next = currentMs + deltaMs * rate;
    if (next >= durationMs) {
      set({ currentMs: durationMs, playing: false });
      return;
    }
    set({ currentMs: Math.round(next) });
  },

  play() {
    const { currentMs, durationMs } = get();
    if (currentMs >= durationMs) set({ currentMs: 0 });
    set({ playing: true });
  },

  pause() {
    set({ playing: false });
  },

  toggle() {
    if (get().playing) get().pause();
    else get().play();
  },

  setRate(rate) {
    set({ rate });
  },

  setMuted(muted) {
    set({ muted });
  },

  toggleMuted() {
    set({ muted: !get().muted });
  },

  setShowSubtitles(showSubtitles) {
    set({ showSubtitles });
  },

  toggleSubtitles() {
    set({ showSubtitles: !get().showSubtitles });
  },

  setWaveform(waveform) {
    set({ waveform: waveform.map((value) => Math.max(0, Math.min(1, Number(value) || 0))) });
  },

  reset() {
    set({ currentMs: 0, playing: false, seeking: false, waveform: [] });
  },
}));
