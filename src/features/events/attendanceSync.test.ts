import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refreshInicioPersonal: vi.fn(),
  track: vi.fn(),
  readCache: vi.fn(),
  rememberEngagement: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('./hooks/useEventsList', () => ({ refreshInicioPersonal: mocks.refreshInicioPersonal }));
vi.mock('../analytics/analytics', () => ({ track: mocks.track }));
vi.mock('../moments/momentNudge', () => ({ enableMomentNudges: vi.fn() }));
vi.mock('./eventPageCache', () => ({ rememberEngagement: mocks.rememberEngagement }));
vi.mock('../../data/pageCache', () => ({ eventCacheKey: (id: string) => `event:${id}`, readCache: mocks.readCache }));

import {
  LOCAL_WINS_MS,
  attendanceVersion,
  isFreshAttendanceRead,
  localAttendance,
  resetAttendanceSync,
  setAttendance,
  withLocalAttendance,
  type Attendance,
} from './attendanceSync';
import { fetchGoingCounts, resetGoingCountsCache } from './goingCounts';
import type { InicioPersonal } from '../../data/eventQueries';

type Deferred = { resolve: () => void; reject: (error: unknown) => void };

const controlledWriter = () => {
  const calls: { status: Attendance; deferred: Deferred }[] = [];
  const writer = vi.fn(
    (_eventId: string, _profileId: string, status: Attendance) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ status, deferred: { resolve, reject } });
      }),
  );
  return { writer, calls };
};

const flushPromises = () => new Promise(resolve => setTimeout(resolve, 0));

const personal = (overrides: Partial<InicioPersonal> = {}): InicioPersonal => ({
  attendance: [],
  saves: [],
  follows: [],
  entities: [],
  people: [],
  friendsGoing: [],
  postEventIds: [],
  followedEventIds: [],
  events: [],
  ...overrides,
});

describe('attendanceSync', () => {
  beforeEach(() => {
    resetGoingCountsCache();
    mocks.refreshInicioPersonal.mockReset();
    mocks.track.mockReset();
    mocks.readCache.mockReset();
    mocks.rememberEngagement.mockReset();
  });

  it('shows the tap at once, before the write lands', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    const done = setAttendance('e1', 'u1', 'going', { current: null });
    expect(localAttendance('e1')).toEqual({ status: 'going' });
    expect(calls).toHaveLength(1);
    calls[0].deferred.resolve();
    await expect(done).resolves.toEqual({ ok: true, status: 'going' });
    expect(localAttendance('e1')).toEqual({ status: 'going' });
    expect(mocks.refreshInicioPersonal).toHaveBeenCalledWith('u1');
    expect(mocks.track).toHaveBeenCalledWith('attendance_mark', { status: 'going', source: 'event' });
    // Remembered for the concert page: opened later, it starts with «Voy» on.
    expect(mocks.rememberEngagement.mock.calls).toEqual([['u1', 'e1', { attendance: 'going' }]]);
  });

  it('a page read started before the tap does not undo it, even if it answers after the write', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    // The concert page starts reading (the server still says «no»)…
    const token = attendanceVersion('e1');
    // …the viewer taps «Voy» and the write lands…
    const done = setAttendance('e1', 'u1', 'going', { current: null });
    calls[0].deferred.resolve();
    await done;
    // …and only then the old answer arrives: it must be dropped.
    expect(isFreshAttendanceRead('e1', token)).toBe(false);
    // A read started after the write is good.
    expect(isFreshAttendanceRead('e1', attendanceVersion('e1'))).toBe(true);
  });

  it('a read that started during the write is stale too', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    const done = setAttendance('e1', 'u1', 'going', { current: null });
    const token = attendanceVersion('e1');
    expect(isFreshAttendanceRead('e1', token)).toBe(false);
    calls[0].deferred.resolve();
    await done;
    expect(isFreshAttendanceRead('e1', token)).toBe(false);
  });

  it('fast taps collapse: writes go one at a time and only the last state is sent', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    const first = setAttendance('e1', 'u1', 'going', { current: null });
    setAttendance('e1', 'u1', null, { current: 'going' });
    const last = setAttendance('e1', 'u1', 'going', { current: null });
    expect(localAttendance('e1')).toEqual({ status: 'going' });
    // Only the first write is out while it runs.
    expect(calls).toHaveLength(1);
    calls[0].deferred.resolve();
    await flushPromises();
    // going → null → going ends where the server already is: nothing more to send.
    expect(calls).toHaveLength(1);
    await expect(first).resolves.toEqual({ ok: true, status: 'going' });
    await expect(last).resolves.toEqual({ ok: true, status: 'going' });
  });

  it('a tap during a write is sent after it, in order', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    setAttendance('e1', 'u1', 'going', { current: null });
    const undo = setAttendance('e1', 'u1', null, { current: 'going' });
    calls[0].deferred.resolve();
    await flushPromises();
    expect(calls.map(call => call.status)).toEqual(['going', null]);
    calls[1].deferred.resolve();
    await expect(undo).resolves.toEqual({ ok: true, status: null });
    expect(localAttendance('e1')).toEqual({ status: null });
  });

  it('a failed write puts the previous state back', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    const done = setAttendance('e1', 'u1', 'going', { current: null });
    const error = new Error('offline');
    calls[0].deferred.reject(error);
    await expect(done).resolves.toEqual({ ok: false, status: null, error });
    expect(localAttendance('e1')).toEqual({ status: null });
    expect(mocks.refreshInicioPersonal).not.toHaveBeenCalled();
    // What the concert page will open with goes back too.
    expect(mocks.rememberEngagement.mock.calls).toEqual([
      ['u1', 'e1', { attendance: 'going' }],
      ['u1', 'e1', { attendance: null }],
    ]);
  });

  it('the local answer stops winning a while after the write', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    const done = setAttendance('e1', 'u1', 'going', { current: null });
    calls[0].deferred.resolve();
    await done;
    expect(localAttendance('e1', Date.now() + LOCAL_WINS_MS + 1)).toBeNull();
  });

  it('patches an Inicio bundle read before the tap', async () => {
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });
    const card = { id: 'e2', starts_at: '2027-01-01T20:00:00Z', name: 'Nuevo' };
    mocks.readCache.mockImplementation((key: string) => (key === 'event:e2' ? card : undefined));
    const stale = personal({
      attendance: [{ event_id: 'e1', status: 'going', created_at: '2026-11-01T00:00:00Z' }],
      events: [{ id: 'e1', starts_at: '2026-12-20T20:00:00Z' } as InicioPersonal['events'][number]],
    });
    // Untouched while nothing changed here.
    expect(withLocalAttendance(stale)).toBe(stale);

    setAttendance('e1', 'u1', null, { current: 'going' });
    setAttendance('e2', 'u1', 'going', { current: null });
    const patched = withLocalAttendance(stale);
    expect(patched.attendance.map(row => [row.event_id, row.status])).toEqual([['e2', 'going']]);
    expect(patched.events.map(event => event.id)).toEqual(['e1', 'e2']);

    // Once the server agrees the bundle stays as it is.
    calls.forEach(call => call.deferred.resolve());
    await flushPromises();
    expect(withLocalAttendance(patched)).toBe(patched);
  });

  it('moves the «N van» count with the tap and back on failure', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ event_id: 'e1', going: 4 }], error: null });
    const { supabase } = await import('../../lib/supabase');
    (supabase as unknown as { rpc: typeof rpc }).rpc = rpc;
    await fetchGoingCounts(['e1']);
    const { writer, calls } = controlledWriter();
    resetAttendanceSync({ writer });

    const done = setAttendance('e1', 'u1', 'going', { current: null });
    expect((await fetchGoingCounts(['e1'])).get('e1')).toBe(5);
    calls[0].deferred.reject(new Error('offline'));
    await done;
    expect((await fetchGoingCounts(['e1'])).get('e1')).toBe(4);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
