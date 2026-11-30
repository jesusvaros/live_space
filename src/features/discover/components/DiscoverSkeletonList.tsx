import React from 'react';

type DiscoverSkeletonListProps = {
  rows?: number;
  /** `grid`: the artists' portrait grid; `list`: the venues' rows. */
  variant?: 'grid' | 'list';
};

// The shape of what is coming, so the screen does not jump when it lands.
const DiscoverSkeletonList: React.FC<DiscoverSkeletonListProps> = ({ rows = 6, variant = 'list' }) => {
  if (variant === 'grid') {
    return (
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="h-6 w-40 animate-pulse rounded-md bg-white/[0.06]" />
        <div className="grid grid-cols-3 gap-x-1.5 gap-y-2.5">
          {Array.from({ length: rows }).map((_, idx) => (
            <div key={idx} className="flex flex-col gap-1.5">
              <div className="aspect-square animate-pulse rounded-xl bg-white/[0.05]" />
              <div className="h-3 w-3/4 animate-pulse rounded bg-white/[0.05]" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div aria-hidden="true" className="space-y-3">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="h-[72px] animate-pulse rounded-2xl border border-white/10 bg-white/[0.03]"
        />
      ))}
    </div>
  );
};

export default DiscoverSkeletonList;
