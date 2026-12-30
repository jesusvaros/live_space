import { useCallback, useEffect, useRef, useState } from 'react';
import { eventCacheKey, readCache } from '../../data/pageCache';
import { eventService } from '../../services/event.service';
import { festivalService } from '../../services/festival.service';
import { merchService } from '../../services/merch.service';
import { reservationsClosed } from '../merch/merchRules';
import { attendanceVersion, isFreshAttendanceRead } from './attendanceSync';
import {
  patchEventPageSnapshot,
  readEventPageSnapshot,
  rememberEngagement,
  writeEventPageSnapshot,
  type Attendance,
  type EventPageSnapshot,
} from './eventPageCache';
import { primeGoingCount, refreshGoingCount } from './goingCounts';
import { readViewerEngagement } from './viewerEngagement';

// Everything a concert page shows besides its card and its moments, for one
// viewer: setlist, cancelled / postponed, whether they manage it, the friends
// who are going, «N van», its festival, its merch, and their own «Voy» /
// save. Stale-while-revalidate:
//
// - A concert opened before starts with the page as it was left (in memory,
//   or saved on an earlier session) and the requests only refresh it.
// - One never opened has nothing to show yet: `ready` is false until every
//   request has answered, so the page draws one holder and then everything at
//   once, instead of rows arriving one by one and pushing the rest down.
// - The viewer's own state comes first from what the device already knows
//   (viewerEngagement). While nothing knows it, it is undefined: a holder,
//   never «not going» by default.

/** Without an answer after this long the page is drawn with what there is. */
const GIVE_UP_MS = 6000;

type State = {
  key: string;
  snapshot: EventPageSnapshot | null;
  /** The requests answered (or failed, or took too long). */
  settled: boolean;
  attendance: Attendance | undefined;
  saved: boolean | undefined;
};

type Festival = { id: string; name: string };

const cardOf = (eventId: string) => readCache<{ starts_at?: string; ends_at?: string | null }>(eventCacheKey(eventId));

const PAST_AFTER_MS = 6 * 60 * 60 * 1000;
/** Over (as the page decides it): «N van» is not shown, so not asked for. */
const isOver = (card: { starts_at?: string; ends_at?: string | null } | undefined, now = Date.now()) => {
  if (!card?.starts_at) return false;
  const end = card.ends_at ? Date.parse(card.ends_at) : Date.parse(card.starts_at) + PAST_AFTER_MS;
  return Number.isFinite(end) && now > end;
};

export const useEventPageData = (options: {
  eventId: string;
  viewerId: string | null;
  /** A stored session not confirmed yet: whose page this is is not known. */
  viewerPending: boolean;
  /** From the concert's card: the festival it belongs to (undefined: card not loaded). */
  festivalId: string | null | undefined;
}) => {
  const { eventId, viewerId, viewerPending, festivalId } = options;
  const key = `${viewerPending ? '?' : viewerId ?? ''}:${eventId}`;

  const stateFor = (): State => {
    const snapshot = viewerPending ? null : readEventPageSnapshot(viewerId, eventId);
    const engagement = viewerPending ? {} : readViewerEngagement(viewerId, eventId);
    // Before the first render that reads it (useGoingCounts).
    primeGoingCount(eventId, snapshot?.going);
    return { key, snapshot, settled: false, attendance: engagement.attendance, saved: engagement.saved };
  };
  const [state, setState] = useState<State>(stateFor);
  // Another concert (or another viewer) on the same screen: its own page from
  // this render on, never a frame of the previous one.
  const current = state.key === key ? state : stateFor();
  if (state.key !== key) setState(current);

  const keyRef = useRef(key);
  keyRef.current = key;
  // Bumped when the save is tapped and when its write lands: an answer read
  // before either is older than what the screen shows.
  const saveVersion = useRef(0);
  const festivalRef = useRef<Festival | null | undefined>(current.snapshot?.festival);

  const patch = useCallback((forKey: string, change: (previous: State) => Partial<State>) => {
    setState(previous => (previous.key === forKey ? { ...previous, ...change(previous) } : previous));
  }, []);

  /**
   * Reads the page again. `withEngagement` false leaves the viewer's «Voy» /
   * save alone (a refresh must not undo a tap in flight); a «Voy» read before
   * the last tap never replaces it either way.
   */
  const load = useCallback(
    async (withEngagement: boolean) => {
      if (!eventId || viewerPending) return;
      const requestedKey = key;
      const attendanceRead = attendanceVersion(eventId);
      const saveRead = saveVersion.current;
      const card = cardOf(eventId);
      const merchClosed = card?.starts_at ? reservationsClosed(card.starts_at) : false;
      const [page, going, stands] = await Promise.all([
        eventService.getEventPage(eventId, viewerId).catch(() => null),
        isOver(card) ? Promise.resolve(null) : refreshGoingCount(eventId).catch(() => null),
        merchClosed ? Promise.resolve(null) : merchService.forEvent(eventId).catch(() => null),
      ]);
      if (!page) {
        // Offline or failing: what was on screen stays.
        patch(requestedKey, () => ({ settled: true }));
        return;
      }
      const previous = readEventPageSnapshot(viewerId, eventId);
      const snapshot: EventPageSnapshot = {
        setlist: page.setlist,
        schedule: page.schedule,
        canManage: page.canManage,
        friends: page.friends,
        going: going ?? previous?.going ?? null,
        festival: keyRef.current === requestedKey ? festivalRef.current : previous?.festival,
        stands: merchClosed ? null : stands ?? previous?.stands ?? null,
      };
      writeEventPageSnapshot(viewerId, eventId, snapshot);
      const engagement: { attendance?: Attendance; saved?: boolean } = {};
      if (viewerId && page.engagementKnown) {
        if (withEngagement && saveVersion.current === saveRead) engagement.saved = page.saved === true;
        if (withEngagement && isFreshAttendanceRead(eventId, attendanceRead)) engagement.attendance = page.attendance;
        rememberEngagement(viewerId, eventId, engagement);
      }
      patch(requestedKey, () => ({ snapshot, settled: true, ...engagement }));
    },
    [eventId, key, patch, viewerId, viewerPending],
  );

  useEffect(() => {
    if (!eventId || viewerPending) return undefined;
    void load(true);
    const timer = setTimeout(() => patch(key, () => ({ settled: true })), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [eventId, key, load, patch, viewerPending]);

  // A festival set links back to its festival: read apart (the card says
  // whether there is one), kept with the page.
  const [festivalRead, setFestivalRead] = useState<{ key: string; festival: Festival | null } | null>(null);
  const festival: Festival | null | undefined = !festivalId
    ? festivalId === undefined
      ? current.snapshot?.festival ?? undefined
      : null
    : festivalRead && festivalRead.key === key
      ? festivalRead.festival
      : current.snapshot?.festival;
  festivalRef.current = festival;
  useEffect(() => {
    if (!eventId || !festivalId || viewerPending) return undefined;
    let cancelled = false;
    const requestedKey = key;
    void festivalService.forEvent(eventId).then(next => {
      patchEventPageSnapshot(viewerId, eventId, { festival: next });
      if (!cancelled) setFestivalRead({ key: requestedKey, festival: next });
    });
    return () => {
      cancelled = true;
    };
  }, [eventId, festivalId, key, viewerId, viewerPending]);

  /**
   * The viewer's answer as just set on this device (a tap, a suggestion
   * accepted, a failed write put back). «Voy» is remembered by attendanceSync;
   * the save, here.
   */
  const setEngagement = useCallback(
    (answer: { attendance?: Attendance; saved?: boolean }) => {
      if (answer.saved !== undefined) {
        saveVersion.current += 1;
        rememberEngagement(viewerId, eventId, { saved: answer.saved });
      }
      patch(key, () => answer);
    },
    [eventId, key, patch, viewerId],
  );
  /** The save's write has landed: reads from before it are stale. */
  const saveWritten = useCallback(() => {
    saveVersion.current += 1;
  }, []);

  const snapshot = current.snapshot;
  return {
    setlist: snapshot?.setlist ?? EMPTY_SETLIST,
    schedule: snapshot?.schedule ?? null,
    canManage: snapshot?.canManage ?? false,
    friends: snapshot?.friends ?? EMPTY_FRIENDS,
    /** Null: not read (the merch section then reads them itself). */
    stands: snapshot?.stands ?? null,
    /** Undefined while the card says there is one and it has not been read. */
    festival,
    /** Something to draw: the page as it was left, or the answers just in. */
    ready: !viewerPending && (snapshot !== null || current.settled),
    /** Undefined while not known: draw a holder. */
    attendance: current.attendance,
    saved: current.saved,
    /** Nothing more is coming that could tell: stop holding. */
    engagementSettled: !viewerPending && current.settled,
    setEngagement,
    saveWritten,
    reload: load,
  };
};

const EMPTY_SETLIST: EventPageSnapshot['setlist'] = [];
const EMPTY_FRIENDS: EventPageSnapshot['friends'] = [];
