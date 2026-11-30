import React from 'react';
import { Skeleton, SkeletonRegion } from '../../components/ui/Skeleton';

// A profile tab while its first page loads: the moments as their concert
// blocks (header and three tiles), the concerts as the wall of posters.
const ProfileTabSkeleton: React.FC<{ variant: 'moments' | 'concerts' }> = ({ variant }) =>
  variant === 'concerts' ? (
    <SkeletonRegion label="Cargando conciertos" className="flex flex-col gap-2.5 px-4">
      <Skeleton className="h-3 w-24" />
      <div className="grid grid-cols-3 gap-2">
        {[0, 1, 2, 3, 4, 5].map(index => (
          <Skeleton key={index} className="aspect-[4/5]" />
        ))}
      </div>
    </SkeletonRegion>
  ) : (
    <SkeletonRegion label="Cargando momentos" className="flex flex-col gap-6 px-4">
      {[0, 1].map(group => (
        <div key={group} className="flex flex-col gap-2.5">
          <div className="flex items-center gap-3">
            <Skeleton className="h-[52px] w-[42px] shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="h-3 w-2/5" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[0, 1, 2].map(index => (
              <Skeleton key={index} className="aspect-[3/4]" />
            ))}
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );

export default ProfileTabSkeleton;
