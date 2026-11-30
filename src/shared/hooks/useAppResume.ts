import { useEffect, useRef, useSyncExternalStore } from 'react';
import { whenRequestsSettle } from '../../lib/requestCache';

// One shared "the app came back" counter. focus, pageshow, visibilitychange
// and Capacitor's resume all fire together when the app returns, so they
// collapse into a single tick, and only after the app was away a while.
const MIN_AWAY_MS = 30_000;

let tick = 0;
// The tick a pull-to-refresh produced: listeners that skip a resume when
// their data is recent still reload on it.
let forcedTick = -1;
let hiddenAt: number | null = null;
const listeners = new Set<() => void>();

const bump = () => {
  tick += 1;
  listeners.forEach(listener => listener());
};

const onHide = () => {
  if (hiddenAt === null) hiddenAt = Date.now();
};

const onShow = () => {
  if (document.visibilityState && document.visibilityState !== 'visible') {
    onHide();
    return;
  }
  if (hiddenAt === null) return;
  const away = Date.now() - hiddenAt;
  hiddenAt = null;
  if (away >= MIN_AWAY_MS) bump();
};

let attached = false;
const attach = () => {
  if (attached || typeof window === 'undefined') return;
  attached = true;
  window.addEventListener('blur', onHide);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('pause', onHide);
  window.addEventListener('focus', onShow);
  window.addEventListener('pageshow', onShow);
  document.addEventListener('visibilitychange', onShow);
  document.addEventListener('resume', onShow);
};

const subscribe = (listener: () => void) => {
  attach();
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = () => tick;

/**
 * Pull-to-refresh on a screen built from useQuery: every mounted query (and
 * every screen that listens to useAppResume) reloads as if the app had just
 * come back. Resolves once the requests it started have answered.
 */
export const requestAppRefresh = async () => {
  forcedTick = tick + 1;
  bump();
  // The forced refetches start in effects, after React renders the tick.
  await new Promise(resolve => setTimeout(resolve, 50));
  await whenRequestsSettle();
};

/** The tick came from requestAppRefresh (the person asked), not a plain resume. */
export const isForcedResume = (resumeTick: number) => resumeTick === forcedTick;

export const useAppResume = () => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

/**
 * Runs `task` when the app comes back (one tick for focus, pageshow,
 * visibilitychange and resume together), at most once per `minIntervalMs`
 * counted from mount or the last run. Pull-to-refresh always runs it.
 */
export const useOnResume = (task: () => void, minIntervalMs = 0) => {
  const resumeTick = useAppResume();
  const taskRef = useRef(task);
  taskRef.current = task;
  const lastTick = useRef(resumeTick);
  const lastRun = useRef(Date.now());
  useEffect(() => {
    if (lastTick.current === resumeTick) return;
    lastTick.current = resumeTick;
    if (!isForcedResume(resumeTick) && Date.now() - lastRun.current < minIntervalMs) return;
    lastRun.current = Date.now();
    taskRef.current();
  }, [resumeTick, minIntervalMs]);
};
