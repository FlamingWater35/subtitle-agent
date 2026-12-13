import { BrandMark } from './BrandMark.js';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <div className="brand__mark" aria-hidden="true">
        <BrandMark />
      </div>
      {compact ? null : (
        <div className="brand__name">
          Subtitle Agent <span>/ studio</span>
        </div>
      )}
    </div>
  );
}
