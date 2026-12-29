import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import type { NavigationKind } from './useGoBack';

// Where each screen was scrolled to, so «Volver» lands on the row you left
// instead of the top of a 200-concert list. Kept in memory for the session:
// by history entry (back and forward) and by tab (the bottom bar returns to a
// tab as it was left; tapping the tab you are on goes to the top).

const MAX_ENTRIES = 60;
/** How long a restore waits for the page to grow back to its height. */
const RESTORE_WAIT_MS = 3000;
const RESTORE_STEP_MS = 50;

const byEntry = new Map<string, number>();
const byTab = new Map<string, number>();

/** The screens of the bottom bar that scroll as one page. */
export const isTabRoot = (pathname: string) => /^\/tabs\/(events|discover|profile)\/?$/.test(pathname);

/** `state` of a bottom-bar link: come back to the tab as it was left. */
export const TAB_LINK_STATE = { restoreScroll: true } as const;

export const rememberScroll = (key: string, pathname: string, top: number) => {
  // Re-inserted so the oldest entry is the first one out.
  byEntry.delete(key);
  byEntry.set(key, top);
  if (byEntry.size > MAX_ENTRIES) byEntry.delete(byEntry.keys().next().value as string);
  if (isTabRoot(pathname)) byTab.set(pathname, top);
};

type Arrival = { kind: NavigationKind; key: string; pathname: string; state?: unknown };

/**
 * Where a screen should be scrolled to on arrival, or null to leave it alone.
 * Back/forward → where that entry was; a bottom-bar tap → where the tab was;
 * a link to somewhere new starts at the top.
 */
export const scrollTargetFor = ({ kind, key, pathname, state }: Arrival): number | null => {
  if (kind === 'POP') return byEntry.get(key) ?? null;
  if (kind === 'REPLACE') return null;
  const fromTabBar = Boolean((state as { restoreScroll?: boolean } | null)?.restoreScroll);
  if (fromTabBar && isTabRoot(pathname)) return byTab.get(pathname) ?? 0;
  return 0;
};

/** The key React Router gave the entry the browser is on. */
const historyKey = (): string => (window.history.state as { key?: string } | null)?.key ?? 'default';

/** Test helper. */
export const resetScrollMemory = () => {
  byEntry.clear();
  byTab.clear();
};

export const SCROLL_ROOT_ATTRIBUTE = 'data-scroll-root';

/** The bottom bar's tap on the tab already open: back to the top. */
export const scrollPageToTop = () => {
  const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll<HTMLElement>(`[${SCROLL_ROOT_ATTRIBUTE}]`).forEach(root => {
    if (typeof root.scrollTo === 'function') root.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
    else root.scrollTop = 0;
  });
};

/**
 * Remembers the scroll of a page's scroller and puts it back on arrival.
 * A page that paints from its cache is tall enough at once; one that is still
 * loading is retried for a moment, and dropped as soon as the visitor touches
 * the screen.
 */
export const useScrollMemory = (scrollerRef: React.RefObject<HTMLElement | null>) => {
  const location = useLocation();
  const kind = useNavigationType();
  const entryRef = useRef({ key: location.key, pathname: location.pathname });
  const restoringRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    const onScroll = () => {
      // The page shrinking while it loads is not the visitor scrolling.
      if (restoringRef.current) return;
      // Nor is this page being put away: the address has moved on already
      // (the router keeps the old screen up while the next one's code loads).
      if (historyKey() !== entryRef.current.key) return;
      rememberScroll(entryRef.current.key, entryRef.current.pathname, scroller.scrollTop);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [scrollerRef]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const first = !mountedRef.current;
    const samePath = entryRef.current.pathname === location.pathname;
    mountedRef.current = true;
    entryRef.current = { key: location.key, pathname: location.pathname };
    if (!scroller) return undefined;

    const target = scrollTargetFor({ kind, key: location.key, pathname: location.pathname, state: location.state });
    // The same screen with other state or query (a sheet, a filter) stays put.
    if (target === null || (!first && samePath && kind !== 'POP')) return undefined;
    if (target === 0) {
      // A page that has just mounted is at the top already.
      if (!first) scroller.scrollTop = 0;
      return undefined;
    }

    restoringRef.current = true;
    let timer = 0;
    const stop = () => {
      if (!restoringRef.current) return;
      restoringRef.current = false;
      window.clearInterval(timer);
      scroller.removeEventListener('touchstart', stop);
      scroller.removeEventListener('wheel', stop);
      window.removeEventListener('keydown', stop);
    };
    const attempt = () => {
      scroller.scrollTop = target;
      return scroller.scrollTop >= target - 1;
    };
    if (attempt()) {
      stop();
      return undefined;
    }
    const startedAt = Date.now();
    timer = window.setInterval(() => {
      if (attempt() || Date.now() - startedAt > RESTORE_WAIT_MS) stop();
    }, RESTORE_STEP_MS);
    scroller.addEventListener('touchstart', stop, { passive: true });
    scroller.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('keydown', stop);
    return stop;
  }, [kind, location.key, location.pathname, location.state, scrollerRef]);
};
