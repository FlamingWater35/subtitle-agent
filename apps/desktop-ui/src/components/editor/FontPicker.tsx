import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Download, Loader2, Search, Type } from 'lucide-react';
import { usePlatform } from '../../di/PlatformContext.js';
import { GOOGLE_FONTS, searchGoogleFonts } from '../../lib/google-fonts.js';
import { useFontStore } from '../../stores/fontStore.js';

interface FontPickerProps {
  value: string;
  onChange: (family: string) => void;
}

interface SystemFont {
  family: string;
  styles: string[];
}

type Candidate =
  | { kind: 'system'; family: string; detail: string }
  | { kind: 'google'; family: string; detail: string };

export function FontPicker({ value, onChange }: FontPickerProps) {
  const platform = usePlatform();
  const ensureFont = useFontStore((state) => state.ensure);
  const loading = useFontStore((state) => state.loading);
  const errors = useFontStore((state) => state.errors);
  const [system, setSystem] = useState<SystemFont[]>([]);
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failedFamily, setFailedFamily] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [menuRect, setMenuRect] = useState<{
    left: number;
    top: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    let cancelled = false;
    void platform.fonts
      .listInstalled()
      .then((fonts) => {
        if (!cancelled) setSystem(fonts);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [platform]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuRect(null);
      return;
    }
    const place = () => {
      const rect = inputRef.current?.getBoundingClientRect();
      if (!rect) return;
      const below = window.innerHeight - rect.bottom - 16;
      const above = rect.top - 16;
      const maxHeight = Math.max(100, Math.min(286, Math.max(below, above)));
      const top = below < 180 && above > below
        ? rect.top - Math.min(286, maxHeight) - 4
        : rect.bottom + 4;
      setMenuRect({
        left: Math.max(8, rect.left),
        top: Math.max(8, top),
        width: rect.width,
        maxHeight,
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  const candidates = useMemo<Candidate[]>(() => {
    const needle = query.trim().toLowerCase();
    const systemMatches = system
      .filter((font) => !needle || font.family.toLowerCase().includes(needle))
      .slice(0, 8)
      .map((font) => ({
        kind: 'system' as const,
        family: font.family,
        detail: `System · ${font.styles.join(', ')}`,
      }));
    const googleMatches = searchGoogleFonts(query, 18).map((font) => ({
      kind: 'google' as const,
      family: font.family,
      detail: `Google Fonts · ${font.category}`,
    }));
    return [...systemMatches, ...googleMatches];
  }, [query, system]);

  const choose = async (candidate: Candidate) => {
    setOpen(false);
    setQuery(candidate.family);
    if (candidate.kind === 'system') {
      onChange(candidate.family);
      void ensureFont(candidate.family, platform).catch(() => undefined);
      return;
    }
    setBusy(candidate.family);
    setFailedFamily(null);
    const font = await ensureFont(candidate.family, platform);
    setBusy(null);
    if (font) onChange(candidate.family);
    else setFailedFamily(candidate.family);
  };

  const currentError = errors[failedFamily ?? value];
  const isLoadingCurrent = Boolean(loading[value]);

  return (
    <div className="font-picker">
      <label htmlFor="style-font">Font family</label>
      <div className="font-picker__control">
        <Type size={13} />
        <input
          ref={inputRef}
          id="style-font"
          className="input font-picker__input"
          role="combobox"
          aria-expanded={open}
          aria-controls="font-picker-list"
          aria-autocomplete="list"
          placeholder="Search system and Google Fonts…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            window.setTimeout(() => {
              setOpen(false);
              setQuery(value);
            }, 140);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
              setQuery(value);
            }
            if (event.key === 'Enter' && candidates[0]) {
              event.preventDefault();
              void choose(candidates[0]);
            }
          }}
        />
        {isLoadingCurrent || busy ? <Loader2 className="font-picker__spin" size={13} /> : null}
      </div>

      {open && menuRect
        ? createPortal(
            <div
              className="font-picker__menu font-picker__menu--portal"
              id="font-picker-list"
              role="listbox"
              style={{
                left: menuRect.left,
                top: menuRect.top,
                width: menuRect.width,
                maxHeight: menuRect.maxHeight,
              }}
              onMouseDown={(event) => event.preventDefault()}
            >
              {candidates.length === 0 ? (
                <div className="font-picker__empty">
                  <Search size={13} /> No downloadable or installed family matches.
                </div>
              ) : (
                candidates.map((candidate) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={candidate.family === value}
                    className="font-picker__option"
                    key={`${candidate.kind}-${candidate.family}`}
                    onClick={() => void choose(candidate)}
                  >
                    <span className="font-picker__option-main">
                      <strong style={{ fontFamily: candidate.family }}>{candidate.family}</strong>
                      <small>{candidate.detail}</small>
                    </span>
                    {candidate.kind === 'google' ? <Download size={12} /> : null}
                    {candidate.family === value ? <Check size={13} /> : null}
                  </button>
                ))
              )}
              <div className="font-picker__footer">
                {GOOGLE_FONTS.length.toLocaleString()} downloadable Google families · full TTF
              </div>
            </div>,
            document.body,
          )
        : null}

      {currentError ? (
        <span className="font-picker__error">
          <AlertTriangle size={12} /> {currentError}
        </span>
      ) : null}
    </div>
  );
}
