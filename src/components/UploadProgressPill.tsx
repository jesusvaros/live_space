import React from 'react';
import { useUploadQueueActive } from '../media/uploadQueuePresence';

// The pill itself (and the whole upload queue behind it) loads only once
// something is uploading this session or uploads were left from the last
// one: most launches never need it, so it stays out of the main chunk.
const UploadQueuePill = React.lazy(() => import('./UploadQueuePill'));

type UploadProgressPillProps = {
  className?: string;
};

/**
 * Status pill for the background upload queue, mounted by AppShell. Renders
 * nothing while there is nothing to upload; once it loads, mounting it also
 * resumes the uploads saved before the app was closed.
 */
const UploadProgressPill = ({ className }: UploadProgressPillProps) => {
  const active = useUploadQueueActive();
  if (!active) return null;
  return (
    <React.Suspense fallback={null}>
      <UploadQueuePill className={className} />
    </React.Suspense>
  );
};

export default UploadProgressPill;
