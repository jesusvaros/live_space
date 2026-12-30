import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventPage } from '../../services/event.service';

const mocks = vi.hoisted(() => ({
  getEventPage: vi.fn(),
  forEvent: vi.fn(),
  festivalForEvent: vi.fn(),
  refreshGoingCount: vi.fn(),
  inicio: null as { personal: unknown; updatedAt: number } | null,
  fresh: true,
}));

vi.mock('../../services/event.service', () => ({ eventService: { getEventPage: mocks.getEventPage } }));
vi.mock('../../services/merch.service', () => ({ merchService: { forEvent: mocks.forEvent } }));
vi.mock('../../services/festival.service', () => ({ festivalService: { forEvent: mocks.festivalForEvent } }));
vi.mock('./goingCounts', () => ({ primeGoingCount: vi.fn(), refreshGoingCount: mocks.refreshGoingCount }));
vi.mock('./hooks/useEventsList', () => ({ knownInicioPersonal: () => mocks.inicio }));
vi.mock('./attendanceSync', () => ({ attendanceVersion: () => 0, isFreshAttendanceRead: () => mocks.fresh }));

import { forgetViewerSnapshots } from '../../data/pageCache';
import { resetPersistentCacheForTests, setPersistViewer } from '../../lib/persistentCache';
import { readEventPageSnapshot, readRememberedEngagement, rememberEngagement } from './eventPageCache';
import { useEventPageData } from './useEventPageData';

const page = (overrides: Partial<EventPage> = {}): EventPage => ({
  setlist: [],
  schedule: null,
  canManage: false,
  saved: false,
  attendance: null,
  engagementKnown: true,
  momentCount: 0,
  friends: [],
  ...overrides,
});

const ana = { id: 'f1', name: 'Ana', username: 'ana', avatarUrl: null, subjectId: 's-f1', followsMe: false };

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const mount = (viewerId: string | null = 'u1', eventId = 'e1') =>
  renderHook(props => useEventPageData(props), {
    initialProps: { eventId, viewerId, viewerPending: false, festivalId: null as string | null | undefined },
  });

describe('useEventPageData', () => {
  beforeEach(() => {
    resetPersistentCacheForTests();
    setPersistViewer('u1');
    forgetViewerSnapshots();
    mocks.inicio = null;
    mocks.fresh = true;
    mocks.getEventPage.mockReset();
    mocks.forEvent.mockReset().mockResolvedValue([]);
    mocks.festivalForEvent.mockReset().mockResolvedValue(null);
    mocks.refreshGoingCount.mockReset().mockResolvedValue(7);
  });

  it('a concert never opened: nothing to draw and «Voy» unknown until the answer, then everything at once', async () => {
    const answer = deferred<EventPage>();
    mocks.getEventPage.mockReturnValue(answer.promise);
    const { result } = mount();
    expect(result.current.ready).toBe(false);
    expect(result.current.attendance).toBeUndefined();
    expect(result.current.saved).toBeUndefined();
    expect(result.current.engagementSettled).toBe(false);

    await act(async () => {
      answer.resolve(page({ attendance: 'going', saved: true, friends: [ana] }));
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.attendance).toBe('going');
    expect(result.current.saved).toBe(true);
    expect(result.current.friends).toEqual([ana]);
    // Kept for the next visit.
    expect(readEventPageSnapshot('u1', 'e1')).toMatchObject({ friends: [ana], going: 7, stands: [] });
    expect(readRememberedEngagement('u1', 'e1')).toMatchObject({ attendance: 'going', saved: true });
  });

  it('a concert seen before: as it was left from the first render, refreshed behind', async () => {
    mocks.getEventPage.mockResolvedValue(page({ attendance: 'going', friends: [ana] }));
    const first = mount();
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    first.unmount();

    const answer = deferred<EventPage>();
    mocks.getEventPage.mockReturnValue(answer.promise);
    const { result } = mount();
    expect(result.current.ready).toBe(true);
    expect(result.current.attendance).toBe('going');
    expect(result.current.saved).toBe(false);
    expect(result.current.friends).toEqual([ana]);

    // The server now says otherwise (changed on another device).
    await act(async () => {
      answer.resolve(page({ attendance: null, friends: [] }));
    });
    await waitFor(() => expect(result.current.attendance).toBeNull());
    expect(result.current.friends).toEqual([]);
  });

  it('knows «Voy» from the plans Inicio loaded before the page answers', () => {
    mocks.inicio = {
      personal: { attendance: [{ event_id: 'e1', status: 'going', created_at: '' }], saves: [] },
      updatedAt: Date.now(),
    };
    mocks.getEventPage.mockReturnValue(new Promise(() => undefined));
    const { result } = mount();
    expect(result.current.attendance).toBe('going');
    expect(result.current.saved).toBe(false);
    // The rest of the page is still on its way.
    expect(result.current.ready).toBe(false);
  });

  it('a visitor has nothing to wait for; a session being confirmed holds', () => {
    mocks.getEventPage.mockReturnValue(new Promise(() => undefined));
    const visitor = mount(null);
    expect(visitor.result.current.attendance).toBeNull();
    expect(visitor.result.current.saved).toBe(false);

    const pending = renderHook(() => useEventPageData({ eventId: 'e1', viewerId: null, viewerPending: true, festivalId: null }));
    expect(pending.result.current.attendance).toBeUndefined();
    expect(pending.result.current.ready).toBe(false);
  });

  it('a failed read keeps what was shown and what was known of «Voy»', async () => {
    mocks.getEventPage.mockResolvedValue(page({ attendance: 'going', friends: [ana] }));
    const first = mount();
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    first.unmount();

    mocks.getEventPage.mockRejectedValue(new TypeError('Failed to fetch'));
    const { result } = mount();
    await waitFor(() => expect(result.current.engagementSettled).toBe(true));
    expect(result.current.attendance).toBe('going');
    expect(result.current.friends).toEqual([ana]);
  });

  it('an answer that does not know the viewer’s state leaves it alone', async () => {
    rememberEngagement('u1', 'e1', { attendance: 'going', saved: true });
    mocks.getEventPage.mockResolvedValue(page({ engagementKnown: false }));
    const { result } = mount();
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.attendance).toBe('going');
    expect(result.current.saved).toBe(true);
  });

  it('a read from before a tap does not undo it («Voy» or the save)', async () => {
    const answer = deferred<EventPage>();
    mocks.getEventPage.mockReturnValue(answer.promise);
    rememberEngagement('u1', 'e1', { attendance: null, saved: false });
    const { result } = mount();
    expect(result.current.saved).toBe(false);
    // Tapped while the first read is on its way.
    act(() => result.current.setEngagement({ saved: true, attendance: 'going' }));
    mocks.fresh = false;
    await act(async () => {
      answer.resolve(page({ attendance: null, saved: false }));
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.saved).toBe(true);
    expect(result.current.attendance).toBe('going');
    expect(readRememberedEngagement('u1', 'e1').saved).toBe(true);
  });

  it('another concert on the same screen starts from its own page, never the previous one', async () => {
    mocks.getEventPage.mockResolvedValue(page({ attendance: 'going', friends: [ana] }));
    const { result, rerender } = mount();
    await waitFor(() => expect(result.current.ready).toBe(true));
    mocks.getEventPage.mockReturnValue(new Promise(() => undefined));
    rerender({ eventId: 'e2', viewerId: 'u1', viewerPending: false, festivalId: null });
    expect(result.current.ready).toBe(false);
    expect(result.current.attendance).toBeUndefined();
    expect(result.current.friends).toEqual([]);
  });

  it('holds the festival’s place until it is read, and keeps it with the page', async () => {
    mocks.getEventPage.mockResolvedValue(page());
    const festival = deferred<{ id: string; name: string } | null>();
    mocks.festivalForEvent.mockReturnValue(festival.promise);
    const { result } = renderHook(() => useEventPageData({ eventId: 'e1', viewerId: 'u1', viewerPending: false, festivalId: 'fest' }));
    expect(result.current.festival).toBeUndefined();
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      festival.resolve({ id: 'fest', name: 'Mad Cool' });
    });
    await waitFor(() => expect(result.current.festival).toEqual({ id: 'fest', name: 'Mad Cool' }));
    expect(readEventPageSnapshot('u1', 'e1')?.festival).toEqual({ id: 'fest', name: 'Mad Cool' });
  });
});
