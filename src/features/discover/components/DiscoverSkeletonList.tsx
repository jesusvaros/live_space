import React from 'react';
import { Skeleton, SkeletonRegion } from '../../../components/ui/Skeleton';

type DiscoverSkeletonListProps = {
  rows?: number;
  /** `grid`: the artists' portrait grid; `list`: the venues' rows. */
  variant?: 'grid' | 'list';
  label?: string;
};

// The shape of what is coming, so the screen does not jump when it lands.
const DiscoverSkeletonList: React.FC<DiscoverSkeletonListProps> = ({ rows = 6, variant = 'list', label }) => {
  if (variant === 'grid') {
    return (
      <SkeletonRegion label={label ?? 'Cargando artistas'} className="flex flex-col gap-3">
        <Skeleton className="h-6 w-40" />
        <div className="grid grid-cols-3 gap-x-1.5 gap-y-2.5">
          {Array.from({ length: rows }).map((_, idx) => (
            <div key={idx} className="flex flex-col gap-1.5">
              <Skeleton className="aspect-square" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          ))}
        </div>
      </SkeletonRegion>
    );
  }
  return (
    <SkeletonRegion label={label ?? 'Cargando salas'} className="space-y-3">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="flex h-[72px] items-center gap-3 border border-app-line p-2.5">
          <Skeleton className="h-[50px] w-[50px] shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
};

export default DiscoverSkeletonList;
