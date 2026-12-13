interface OpeningOverlayProps {
  label: string;
}

/**
 * Covers the brief gap between choosing a video and the workspace being ready.
 * Probing, font extraction, and a proxy remux can each take seconds, so this is
 * deliberately indeterminate: a fake percentage would be worse than no bar.
 */
export function OpeningOverlay({ label }: OpeningOverlayProps) {
  return (
    <div className="opening" role="status" aria-live="polite" aria-busy="true">
      <div className="opening__card">
        <span className="opening__mark" aria-hidden="true">
          sa
        </span>
        <div className="opening__copy">
          <span className="eyebrow">Opening video</span>
          <strong>{label}</strong>
          <span className="opening__hint">
            Probing tracks and fonts, then preparing a seekable playback source.
          </span>
        </div>
        <div className="opening__rail" aria-hidden="true">
          <span />
        </div>
      </div>
    </div>
  );
}