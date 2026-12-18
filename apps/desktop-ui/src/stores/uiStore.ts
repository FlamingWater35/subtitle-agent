import { create } from 'zustand';

export type DockTab = 'agent' | 'glossary' | 'source';
export type InspectorTab = 'line' | 'style' | 'diff';
export type Dialog = 'settings' | 'export' | 'history' | null;
export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface VideoExportPreset {
  replaceSubtitleIndex?: number | null;
  fontFamilies?: string[];
}

export interface ToastInput {
  title: string;
  message?: string;
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastItem extends ToastInput {
  id: string;
  tone: ToastTone;
  createdAt: number;
}

interface UiState {
  dialog: Dialog;
  dockTab: DockTab;
  inspectorTab: InspectorTab;
  settingsPresetHint: string | null;
  videoExportPreset: VideoExportPreset | null;
  toasts: ToastItem[];
  promptFocusToken: number;
  quickPromptsOpen: boolean;
  openDialog(dialog: Exclude<Dialog, null>, presetHint?: string): void;
  openVideoExport(preset: VideoExportPreset): void;
  closeDialog(): void;
  setDockTab(tab: DockTab): void;
  setInspectorTab(tab: InspectorTab): void;
  pushToast(input: ToastInput): string;
  dismissToast(id: string): void;
  focusPrompt(): void;
  toggleQuickPrompts(): void;
}

function toastId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export const useUiStore = create<UiState>((set, get) => ({
  dialog: null,
  dockTab: 'agent',
  inspectorTab: 'line',
  settingsPresetHint: null,
  videoExportPreset: null,
  toasts: [],
  promptFocusToken: 0,
  quickPromptsOpen: true,

  openDialog(dialog, presetHint) {
    set({ dialog, settingsPresetHint: presetHint ?? null, videoExportPreset: null });
  },

  openVideoExport(preset) {
    set({ dialog: 'export', videoExportPreset: preset });
  },

  closeDialog() {
    set({ dialog: null });
  },

  setDockTab(dockTab) {
    set({ dockTab });
  },

  setInspectorTab(inspectorTab) {
    set({ inspectorTab });
  },

  pushToast(input) {
    const item: ToastItem = {
      ...input,
      id: toastId(),
      tone: input.tone ?? 'info',
      createdAt: Date.now(),
    };
    set({ toasts: [...get().toasts.slice(-3), item] });
    setTimeout(() => get().dismissToast(item.id), input.tone === 'error' ? 9000 : 5200);
    return item.id;
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((toast) => toast.id !== id) });
  },

  focusPrompt() {
    set({ promptFocusToken: get().promptFocusToken + 1, dockTab: 'agent' });
  },

  toggleQuickPrompts() {
    set({ quickPromptsOpen: !get().quickPromptsOpen });
  },
}));
