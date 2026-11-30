import React from 'react';
import { Skeleton, SkeletonRegion } from '../../../components/ui/Skeleton';

// The shape of a home section while its data arrives: the same header (icon
// box, kicker, title), the same paddings and the rows or tiles it will show,
// so nothing jumps when the content lands.

export const HomeSectionHeaderSkeleton: React.FC = () => (
  <div className="flex items-center gap-3">
    <Skeleton className="h-11 w-11 shrink-0" />
    <div className="flex min-w-0 flex-col gap-1.5">
      <Skeleton className="h-2.5 w-24" />
      <Skeleton className="h-[26px] w-40" />
    </div>
  </div>
);

/** A 140px poster tile (EventPosterTile): 4:5 poster, date, title, venue. */
export const PosterTileSkeleton: React.FC<{ className?: string }> = ({ className = 'w-[140px] shrink-0' }) => (
  <div className={className}>
    <Skeleton className="aspect-[4/5] w-full" />
    <Skeleton className="mt-2 h-3 w-16" />
    <Skeleton className="mt-1.5 h-4 w-4/5" />
    <Skeleton className="mt-1.5 h-3 w-3/5" />
  </div>
);

/** A concert row: poster thumb on the left, three lines of text. */
export const ConcertRowSkeleton: React.FC<{ height?: number }> = ({ height = 82 }) => (
  <div className="flex items-center gap-3 border border-app-line p-2" style={{ height }}>
    <Skeleton className="h-full w-[52px] shrink-0" />
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <Skeleton className="h-2.5 w-20" />
      <Skeleton className="h-4 w-3/5" />
      <Skeleton className="h-3 w-2/5" />
    </div>
  </div>
);

type HomeSectionSkeletonProps = {
  /** What the section shows: poster tiles, rows of concerts, or faces then rows. */
  variant: 'posters' | 'rows' | 'avatars';
  label?: string;
  /** Wide tiles (festivals) instead of 140px posters. */
  wide?: boolean;
};

const HomeSectionSkeleton: React.FC<HomeSectionSkeletonProps> = ({ variant, label = 'Cargando', wide = false }) => (
  <SkeletonRegion label={label} className="flex flex-col gap-3.5 px-4 pt-8">
    <HomeSectionHeaderSkeleton />
    {variant === 'posters' ? (
      <div className="-mr-4 flex gap-3 overflow-hidden pr-4">
        {wide
          ? [0, 1].map(index => (
              <div key={index} className="w-[220px] shrink-0">
                <Skeleton className="h-[140px] w-[220px]" />
                <Skeleton className="mt-2 h-3 w-28" />
                <Skeleton className="mt-1.5 h-4 w-40" />
              </div>
            ))
          : [0, 1, 2].map(index => <PosterTileSkeleton key={index} />)}
      </div>
    ) : null}
    {variant === 'avatars' ? (
      <div className="-mr-4 flex gap-3.5 overflow-hidden pr-4">
        {[0, 1, 2, 3, 4].map(index => (
          <div key={index} className="flex w-[68px] shrink-0 flex-col items-center gap-1.5">
            <Skeleton className="h-16 w-16" />
            <Skeleton className="h-3 w-12" />
          </div>
        ))}
      </div>
    ) : null}
    {variant === 'rows' || variant === 'avatars' ? (
      <div className="flex flex-col gap-2">
        {[0, 1, 2].map(index => (
          <ConcertRowSkeleton key={index} height={variant === 'avatars' ? 64 : 82} />
        ))}
      </div>
    ) : null}
  </SkeletonRegion>
);

export default HomeSectionSkeleton;
