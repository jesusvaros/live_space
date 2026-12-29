import { useSyncExternalStore } from 'react';
import type { ViewerMoment } from './viewerMoments';

// The moment viewer opens over the page it was called from (MomentViewerHost
// in App.tsx): that page stays mounted underneath, so closing lands exactly
// where the person was, scroll and all. Any screen opens it with the list it
// is showing; this store is the only link between the two.

export type ViewerSession = {
  moments: ViewerMoment[];
  index: number;
  // The caller drops the moment from its own list (a deleted one).
  onRemoved?: (id: string) => void;
};

// A long list is cut around the moment opened: nobody swipes through
// hundreds, and every slide is a DOM node.
export const VIEWER_MAX = 120;

/** The slice of `list` to show and where the opened moment sits in it. */
export const viewerWindow = <T>(list: readonly T[], index: number, max = VIEWER_MAX): { items: T[]; index: number } => {
  const at = Math.min(Math.max(0, index), Math.max(0, list.length - 1));
  if (list.length <= max) return { items: [...list], index: at };
  const start = Math.min(Math.max(0, at - Math.floor(max / 2)), list.length - max);
  return { items: list.slice(start, start + max), index: at - start };
};

let session: ViewerSession | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(listener => listener());

const preload = () => import('./MomentViewer');

/** Fetches the viewer's code ahead of the first tap (a screen with moments mounted). */
export const preloadMomentViewer = () => {
  void preload().catch(() => undefined);
};

export const openMomentViewer = (options: { moments: readonly ViewerMoment[]; index: number; onRemoved?: (id: string) => void }) => {
  if (options.moments.length === 0) return;
  const { items, index } = viewerWindow(options.moments, options.index);
  session = { moments: items, index, onRemoved: options.onRemoved };
  emit();
};

export const closeMomentViewer = () => {
  if (!session) return;
  session = null;
  emit();
};

/** A moment is gone (deleted): out of the open list; the viewer closes with the last one. */
export const removeFromMomentViewer = (id: string) => {
  if (!session) return;
  session.onRemoved?.(id);
  const moments = session.moments.filter(moment => moment.id !== id);
  session = moments.length ? { ...session, moments } : null;
  emit();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getMomentViewerSession = () => session;

export const useMomentViewerSession = () => useSyncExternalStore(subscribe, getMomentViewerSession, getMomentViewerSession);
