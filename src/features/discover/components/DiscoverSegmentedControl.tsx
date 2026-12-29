import React from 'react';
import { DiscoverTabKey } from '../types';

type DiscoverSegmentedControlProps = {
  value: DiscoverTabKey;
  onChange: (next: DiscoverTabKey) => void;
  // Extra control at the end of the row (Explorar: the «Estilo ▾» dropdown).
  trailing?: React.ReactNode;
};

const OPTIONS: { key: DiscoverTabKey; label: string }[] = [
  { key: 'all', label: 'Todo' },
  { key: 'artists', label: 'Artistas' },
  { key: 'venues', label: 'Salas' },
  { key: 'events', label: 'Conciertos' },
  { key: 'people', label: 'Personas' },
];

// Five pills do not fit a phone: the row scrolls sideways, edge to edge.
const DiscoverSegmentedControl: React.FC<DiscoverSegmentedControlProps> = ({ value, onChange, trailing }) => (
  <div
    role="tablist"
    aria-label="Qué buscar"
    className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
  >
    {OPTIONS.map(option => (
      <button
        key={option.key}
        type="button"
        role="tab"
        aria-selected={value === option.key}
        onClick={() => onChange(option.key)}
        className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition-colors ${
          value === option.key ? 'bg-app-ink text-app-bg' : 'border border-app-line text-[#c9c5bd]'
        }`}
      >
        {option.label}
      </button>
    ))}
    {trailing ? <span className="shrink-0">{trailing}</span> : null}
  </div>
);

export default DiscoverSegmentedControl;
