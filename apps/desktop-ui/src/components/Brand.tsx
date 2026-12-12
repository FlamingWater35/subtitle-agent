export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <div className="brand__mark" aria-hidden="true">
        sa
      </div>
      {compact ? null : (
        <div className="brand__name">
          Subtitle Agent <span>/ studio</span>
        </div>
      )}
    </div>
  );
}