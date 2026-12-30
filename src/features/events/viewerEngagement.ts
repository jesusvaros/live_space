import type { InicioPersonal } from '../../data/eventQueries';
import { readRememberedEngagement, type Attendance } from './eventPageCache';
import { knownInicioPersonal } from './hooks/useEventsList';

// The viewer's own state on a concert («Voy» / «Fui», saved) before its page
// has asked for anything: what the page showed or a tap set the last time
// (eventPageCache) and what Inicio already loaded about them (their plans and
// saved concerts, one bundle), whichever is newer. A field stays undefined
// while nothing on the device knows it: the page then draws a holder instead
// of guessing «not going».

export type ViewerEngagement = { attendance?: Attendance; saved?: boolean };

// get_inicio_personal lists up to this many of each: a full list may be cut,
// so a concert missing from it says nothing.
const ATTENDANCE_LIMIT = 200;
const SAVES_LIMIT = 500;

/** What Inicio's bundle says about one concert. */
export const engagementFromInicio = (personal: InicioPersonal | null | undefined, eventId: string): ViewerEngagement => {
  if (!personal) return {};
  const row = personal.attendance.find(item => item.event_id === eventId);
  const saved = personal.saves.includes(eventId);
  return {
    attendance: row ? row.status : personal.attendance.length < ATTENDANCE_LIMIT ? null : undefined,
    saved: saved ? true : personal.saves.length < SAVES_LIMIT ? false : undefined,
  };
};

type Dated<T> = { value: T | undefined; at: number };

const newer = <T>(left: Dated<T>, right: Dated<T>) => {
  if (left.value === undefined) return right.value;
  if (right.value === undefined) return left.value;
  return right.at > left.at ? right.value : left.value;
};

/**
 * What is known right now, without a request. Signed out there is nothing to
 * wait for: not going, not saved.
 */
export const readViewerEngagement = (viewerId: string | null, eventId: string): ViewerEngagement => {
  if (!viewerId) return { attendance: null, saved: false };
  const remembered = readRememberedEngagement(viewerId, eventId);
  const inicio = knownInicioPersonal(viewerId);
  const listed = engagementFromInicio(inicio?.personal, eventId);
  const listedAt = inicio?.updatedAt ?? 0;
  return {
    attendance: newer(
      { value: remembered.attendance, at: remembered.attendanceAt ?? 0 },
      { value: listed.attendance, at: listedAt },
    ),
    saved: newer({ value: remembered.saved, at: remembered.savedAt ?? 0 }, { value: listed.saved, at: listedAt }),
  };
};
