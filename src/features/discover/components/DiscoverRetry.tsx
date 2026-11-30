import React from 'react';
import { RotateCw, WifiOff } from 'lucide-react';

type DiscoverRetryProps = {
  /** True when there is nothing on screen; false when older data stays visible below. */
  empty: boolean;
  onRetry: () => void;
};

// A slow or dropped connection, not a broken app: one quiet line with an
// icon and «Reintentar», never a full-screen error.
const DiscoverRetry: React.FC<DiscoverRetryProps> = ({ empty, onRetry }) => (
  <div role="status" className="flex min-h-11 items-center gap-2.5 rounded-2xl border border-app-line px-3.5 py-2 text-sm text-[#c9c5bd]">
    <WifiOff size={16} strokeWidth={2} aria-hidden="true" className="shrink-0" />
    <span className="min-w-0 flex-1">{empty ? 'No se pudo cargar. La conexión va lenta.' : 'Sin actualizar: la conexión va lenta.'}</span>
    <button
      type="button"
      onClick={onRetry}
      className="inline-flex min-h-10 shrink-0 items-center gap-1.5 font-semibold text-app-ink"
    >
      <RotateCw size={14} strokeWidth={2.2} aria-hidden="true" />
      Reintentar
    </button>
  </div>
);

export default DiscoverRetry;
