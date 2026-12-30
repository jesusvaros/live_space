import { readCache, writeCache } from '../../data/pageCache';
import type { AttendanceStatus } from '../../lib/types';
import type { EventPage } from '../../services/event.service';
import type { EventMerchStand } from '../../services/merch.service';

// What a concert page showed the last time this viewer opened it, kept per
// viewer and concert (in memory and across restarts, see pageCache): opening
// it again paints the same page at once and the requests only refresh it.
//
// Two entries per concert:
// - the page around the card: setlist, cancelled / postponed, the friends who
//   are going, «N van», its festival and its merch;
// - the viewer's own answer («Voy» / «Fui», saved), which every tap on this
//   device also updates, whichever screen it happens on.

export type EventPageSnapshot = Pick<EventPage, 'setlist' | 'schedule' | 'canManage' | 'friends'> & {
  /** «N van»; null when it could not be read. */
  going: number | null;
  /** The festival it is a set of; undefined until asked. */
  festival?: { id: string; name: string } | null;
  /** Its merch stands; null when not read (reservations closed, or it failed). */
  stands: EventMerchStand[] | null;
};

export type Attendance = AttendanceStatus | null;

/** Each answer with when it was learnt; a field is missing until it is known. */
export type RememberedEngagement = {
  attendance?: Attendance;
  attendanceAt?: number;
  saved?: boolean;
  savedAt?: number;
};

const pageKey = (viewerId: string | null, eventId: string) => `eventpage:${viewerId ?? 'anon'}:${eventId}`;
const mineKey = (viewerId: string, eventId: string) => `eventme:${viewerId}:${eventId}`;

export const readEventPageSnapshot = (viewerId: string | null, eventId: string) =>
  (eventId ? readCache<EventPageSnapshot>(pageKey(viewerId, eventId)) : undefined) ?? null;

export const writeEventPageSnapshot = (viewerId: string | null, eventId: string, snapshot: EventPageSnapshot) => {
  if (eventId) writeCache(pageKey(viewerId, eventId), snapshot);
};

/** Changes part of a saved page (the festival read apart, a new setlist). Nothing saved, nothing done. */
export const patchEventPageSnapshot = (viewerId: string | null, eventId: string, patch: Partial<EventPageSnapshot>) => {
  const current = readEventPageSnapshot(viewerId, eventId);
  if (current) writeEventPageSnapshot(viewerId, eventId, { ...current, ...patch });
};

export const readRememberedEngagement = (viewerId: string | null, eventId: string): RememberedEngagement =>
  (viewerId && eventId ? readCache<RememberedEngagement>(mineKey(viewerId, eventId)) : undefined) ?? {};

/**
 * The viewer's «Voy» and/or save for a concert, as just read from the server
 * or just tapped here: what the concert page opens with next time.
 */
export const rememberEngagement = (
  viewerId: string | null,
  eventId: string,
  answer: { attendance?: Attendance; saved?: boolean },
  now = Date.now(),
) => {
  if (!viewerId || !eventId) return;
  const next: RememberedEngagement = { ...readRememberedEngagement(viewerId, eventId) };
  if (answer.attendance !== undefined) {
    next.attendance = answer.attendance;
    next.attendanceAt = now;
  }
  if (answer.saved !== undefined) {
    next.saved = answer.saved;
    next.savedAt = now;
  }
  writeCache(mineKey(viewerId, eventId), next);
};
