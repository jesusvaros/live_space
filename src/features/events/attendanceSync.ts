import { supabase } from '../../lib/supabase';
import type { AttendanceStatus } from '../../lib/types';
import type { InicioPersonal } from '../../data/eventQueries';
import { eventCacheKey, readCache } from '../../data/pageCache';
import type { EventListItem } from './types';
import { enableMomentNudges } from '../moments/momentNudge';
import { track } from '../analytics/analytics';
import { adjustGoingCount } from './goingCounts';
import { refreshInicioPersonal } from './hooks/useEventsList';
import { rememberEngagement } from './eventPageCache';

// The viewer's «Voy» / «Fui», changed on this device. A tap shows at once
// (optimistic), the writes for one concert go out one after the other (fast
// taps collapse into the last one) and every screen reads the same answer:
// the concert page, Inicio's sections (patched over the personal bundle,
// which may still hold a copy read before the tap) and the «N van» count.
// It is also remembered for the concert page (eventPageCache): opened later,
// it starts with this answer instead of asking first.
//
// A server read that started before the last change here is older than it:
// `attendanceVersion` before reading and `isFreshAttendanceRead` after tell.

export type Attendance = AttendanceStatus | null;
export type AttendanceSource = 'event' | 'suggestion' | 'qr' | 'upload' | 'activity';

type Entry = {
  /** What the screens show. */
  status: Attendance;
  /** What the server has (as far as we know). */
  confirmed: Attendance;
  /** The status still to be written, when a tap came in during a write. */
  wanted?: Attendance;
  writing: boolean;
  /** Bumped by every tap and every finished write. */
  version: number;
  /** When the last write landed. */
  settledAt: number;
  source: AttendanceSource;
  waiters: Array<(result: AttendanceResult) => void>;
  lastError: unknown;
};

export type AttendanceResult = { ok: boolean; status: Attendance; error?: unknown };

/**
 * How long the local answer wins over server copies once written: long
 * enough for every copy read before the write (a shared request, a slow
 * bundle) to be replaced by one read after it.
 */
export const LOCAL_WINS_MS = 2 * 60 * 1000;

type Writer = (eventId: string, profileId: string, status: Attendance) => Promise<void>;

const writeRow: Writer = async (eventId, profileId, status) => {
  if (status === null) {
    const { error } = await supabase.from('event_attendance').delete().eq('event_id', eventId).eq('profile_id', profileId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase
    .from('event_attendance')
    .upsert({ event_id: eventId, profile_id: profileId, status }, { onConflict: 'event_id,profile_id' });
  if (error) throw error;
};

let writer: Writer = writeRow;
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let storeVersion = 0;

const notify = () => {
  storeVersion += 1;
  for (const listener of Array.from(listeners)) listener();
};

const goingDelta = (from: Attendance, to: Attendance) => (to === 'going' ? 1 : 0) - (from === 'going' ? 1 : 0);

const show = (eventId: string, entry: Entry, next: Attendance) => {
  const delta = goingDelta(entry.status, next);
  entry.status = next;
  if (delta) adjustGoingCount(eventId, delta);
};

const flush = async (eventId: string, profileId: string, entry: Entry) => {
  entry.writing = true;
  let failed = false;
  while (entry.wanted !== undefined) {
    const target = entry.wanted;
    entry.wanted = undefined;
    if (target === entry.confirmed) continue;
    try {
      await writer(eventId, profileId, target);
      entry.confirmed = target;
      track('attendance_mark', { status: target ?? 'none', source: entry.source });
      if (target === 'going') void enableMomentNudges(profileId);
      failed = false;
    } catch (error) {
      entry.lastError = error;
      failed = true;
    }
  }
  entry.writing = false;
  entry.version += 1;
  entry.settledAt = Date.now();
  // A write that failed with nothing after it: back to what the server has.
  if (failed) {
    show(eventId, entry, entry.confirmed);
    rememberEngagement(profileId, eventId, { attendance: entry.confirmed });
  }
  notify();
  const result: AttendanceResult = failed
    ? { ok: false, status: entry.status, error: entry.lastError }
    : { ok: true, status: entry.status };
  const waiters = entry.waiters.splice(0);
  for (const resolve of waiters) resolve(result);
  // Inicio's bundle read again, now that the server has it.
  if (!failed) void refreshInicioPersonal(profileId);
};

/**
 * Sets the viewer's attendance for a concert: shown at once everywhere,
 * written behind. `current` is what the screen showed before the tap (the
 * server's answer the first time). Resolves once every write for the concert
 * has landed, with what ends up shown (the previous status after a failure).
 */
export const setAttendance = (
  eventId: string,
  profileId: string,
  next: Attendance,
  options: { current?: Attendance; source?: AttendanceSource } = {},
): Promise<AttendanceResult> => {
  let entry = entries.get(eventId);
  if (!entry) {
    const current = options.current ?? null;
    entry = {
      status: current,
      confirmed: current,
      writing: false,
      version: 0,
      settledAt: 0,
      source: options.source ?? 'event',
      waiters: [],
      lastError: null,
    };
    entries.set(eventId, entry);
  } else if (!entry.writing && options.current !== undefined && Date.now() - entry.settledAt > LOCAL_WINS_MS) {
    // Long after the last write the screen's copy is the newer one.
    entry.status = options.current;
    entry.confirmed = options.current;
  }
  entry.source = options.source ?? 'event';
  entry.version += 1;
  show(eventId, entry, next);
  rememberEngagement(profileId, eventId, { attendance: next });
  entry.wanted = next;
  const done = new Promise<AttendanceResult>(resolve => entry.waiters.push(resolve));
  notify();
  if (!entry.writing) void flush(eventId, profileId, entry);
  return done;
};

/** Token for a server read starting now. */
export const attendanceVersion = (eventId: string) => entries.get(eventId)?.version ?? 0;

/**
 * A server read's answer may be shown: nothing changed here since it
 * started (`version` from attendanceVersion) and no write is on its way.
 */
export const isFreshAttendanceRead = (eventId: string, version: number) => {
  const entry = entries.get(eventId);
  return !entry || (!entry.writing && entry.version === version);
};

const isRecent = (entry: Entry, now: number) => entry.writing || now - entry.settledAt < LOCAL_WINS_MS;

/** What this device set for the concert lately, if anything (it wins over server copies). */
export const localAttendance = (eventId: string, now = Date.now()): { status: Attendance } | null => {
  const entry = entries.get(eventId);
  return entry && isRecent(entry, now) ? { status: entry.status } : null;
};

/** Changes whenever a local attendance changes (for useSyncExternalStore). */
export const attendanceStoreVersion = () => storeVersion;

export const subscribeAttendance = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Inicio's personal bundle with this device's recent changes on top: a
 * bundle read before a tap would otherwise put the old «Voy» back.
 */
export const withLocalAttendance = (personal: InicioPersonal, now = Date.now()): InicioPersonal => {
  const recent = Array.from(entries.entries()).filter(([, entry]) => isRecent(entry, now));
  if (recent.length === 0) return personal;
  let attendance = personal.attendance;
  let events = personal.events;
  let changed = false;
  for (const [eventId, entry] of recent) {
    const row = attendance.find(item => item.event_id === eventId);
    if ((row?.status ?? null) === entry.status) continue;
    changed = true;
    attendance = attendance.filter(item => item.event_id !== eventId);
    if (entry.status === null) continue;
    attendance = [{ event_id: eventId, status: entry.status, created_at: row?.created_at || new Date(now).toISOString() }, ...attendance];
    if (!events.some(event => event.id === eventId)) {
      const card = readCache<EventListItem>(eventCacheKey(eventId));
      if (card?.id && card.starts_at) {
        events = [...events, card].sort(
          (left, right) => left.starts_at.localeCompare(right.starts_at) || left.id.localeCompare(right.id),
        );
      }
    }
  }
  return changed ? { ...personal, attendance, events } : personal;
};

/** Tests only. */
export const resetAttendanceSync = (options: { writer?: Writer } = {}) => {
  entries.clear();
  listeners.clear();
  writer = options.writer ?? writeRow;
  storeVersion = 0;
};
