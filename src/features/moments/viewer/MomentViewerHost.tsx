import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { closeMomentViewer, removeFromMomentViewer, useMomentViewerSession } from './viewerStore';

const MomentViewer = React.lazy(() => import('./MomentViewer'));

// Mounted once (App.tsx). Shows the moment viewer over whatever page asked
// for it (viewerStore.ts) and takes it away when the page underneath changes:
// a link inside it, a notification, a deep link.
const MomentViewerHost: React.FC = () => {
  const session = useMomentViewerSession();
  const { pathname } = useLocation();
  const openedAt = useRef(pathname);

  useEffect(() => {
    if (session) openedAt.current = pathname;
    // Only when it opens.
  }, [Boolean(session)]);

  useEffect(() => {
    if (session && pathname !== openedAt.current) closeMomentViewer();
  }, [pathname, session]);

  useEffect(() => closeMomentViewer, []);

  if (!session) return null;
  return (
    <React.Suspense fallback={<div className="fixed inset-0 z-[2500] bg-black/75" />}>
      <MomentViewer
        moments={session.moments}
        startIndex={session.index}
        onClose={closeMomentViewer}
        onRemoved={removeFromMomentViewer}
      />
    </React.Suspense>
  );
};

export default MomentViewerHost;
