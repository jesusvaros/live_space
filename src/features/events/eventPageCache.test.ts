import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ inicio: null as { personal: unknown; updatedAt: number } | null }));

vi.mock('./hooks/useEventsList', () => ({ knownInicioPersonal: () => mocks.inicio }));

import { forgetViewerSnapshots } from '../../data/pageCache';
import type { InicioPersonal } from '../../data/eventQueries';
import { resetPersistentCacheForTests, setPersistViewer } from '../../lib/persistentCache';
import {
  patchEventPageSnapshot,
  readEventPageSnapshot,
  readRememberedEngagement,
  rememberEngagement,
  writeEventPageSnapshot,
  type EventPageSnapshot,
} from './eventPageCache';
import { engagementFromInicio, readViewerEngagement } from './viewerEngagement';

const snapshot = (overrides: Partial<EventPageSnapshot> = {}): EventPageSnapshot => ({
  setlist: [],
  schedule: null,
  canManage: false,
  friends: [{ id: 'f1', name: 'Ana', username: 'ana', avatarUrl: null, subjectId: 's-f1', followsMe: false }],
  going: 12,
  stands: null,
  ...overrides,
});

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

const going = (eventId: string) => ({ event_id: eventId, status: 'going' as const, created_at: '2026-12-01T10:00:00Z' });

describe('eventPageCache', () => {
  beforeEach(() => {
    resetPersistentCacheForTests();
    setPersistViewer('u1');
    forgetViewerSnapshots();
    mocks.inicio = null;
  });

  it('keeps a concert page per viewer and concert', () => {
    expect(readEventPageSnapshot('u1', 'e1')).toBeNull();
    writeEventPageSnapshot('u1', 'e1', snapshot());
    expect(readEventPageSnapshot('u1', 'e1')?.going).toBe(12);
    expect(readEventPageSnapshot('u1', 'e2')).toBeNull();
    // Another account, and a visitor, never see it (it lists their friends).
    expect(readEventPageSnapshot('u2', 'e1')).toBeNull();
    expect(readEventPageSnapshot(null, 'e1')).toBeNull();
  });

  it('patches a saved page and leaves a concert never opened alone', () => {
    patchEventPageSnapshot('u1', 'e1', { festival: { id: 'f', name: 'Fest' } });
    expect(readEventPageSnapshot('u1', 'e1')).toBeNull();
    writeEventPageSnapshot('u1', 'e1', snapshot());
    patchEventPageSnapshot('u1', 'e1', { festival: { id: 'f', name: 'Fest' } });
    expect(readEventPageSnapshot('u1', 'e1')).toMatchObject({ going: 12, festival: { id: 'f', name: 'Fest' } });
  });

  it('is dropped after a block: the friends in it may no longer be visible', () => {
    writeEventPageSnapshot('u1', 'e1', snapshot());
    forgetViewerSnapshots();
    expect(readEventPageSnapshot('u1', 'e1')).toBeNull();
  });

  it('remembers «Voy» and the save apart, each with when it was learnt', () => {
    expect(readRememberedEngagement('u1', 'e1')).toEqual({});
    rememberEngagement('u1', 'e1', { attendance: 'going' }, 100);
    expect(readRememberedEngagement('u1', 'e1')).toEqual({ attendance: 'going', attendanceAt: 100 });
    rememberEngagement('u1', 'e1', { saved: true }, 200);
    expect(readRememberedEngagement('u1', 'e1')).toEqual({ attendance: 'going', attendanceAt: 100, saved: true, savedAt: 200 });
    // Taking «Voy» back is an answer too (null), not «unknown».
    rememberEngagement('u1', 'e1', { attendance: null }, 300);
    expect(readRememberedEngagement('u1', 'e1')).toMatchObject({ attendance: null, attendanceAt: 300, saved: true });
    // Nobody signed in: nothing to remember.
    rememberEngagement(null, 'e1', { attendance: 'going' });
    expect(readRememberedEngagement(null, 'e1')).toEqual({});
  });
});

describe('engagementFromInicio', () => {
  it('reads «Voy» and the save from the plans Inicio loaded', () => {
    const bundle = personal({ attendance: [going('e1')], saves: ['e2'] });
    expect(engagementFromInicio(bundle, 'e1')).toEqual({ attendance: 'going', saved: false });
    expect(engagementFromInicio(bundle, 'e2')).toEqual({ attendance: null, saved: true });
  });

  it('says nothing without the bundle, or about a concert missing from a list that may be cut', () => {
    expect(engagementFromInicio(null, 'e1')).toEqual({});
    const full = personal({
      attendance: Array.from({ length: 200 }, (_, index) => going(`x${index}`)),
      saves: Array.from({ length: 500 }, (_, index) => `s${index}`),
    });
    expect(engagementFromInicio(full, 'e1')).toEqual({ attendance: undefined, saved: undefined });
    expect(engagementFromInicio(full, 'x7').attendance).toBe('going');
  });
});

describe('readViewerEngagement', () => {
  beforeEach(() => {
    resetPersistentCacheForTests();
    setPersistViewer('u1');
    forgetViewerSnapshots();
    mocks.inicio = null;
  });

  it('is «not going, not saved» for a visitor, and unknown for someone signed in with nothing on the device', () => {
    expect(readViewerEngagement(null, 'e1')).toEqual({ attendance: null, saved: false });
    expect(readViewerEngagement('u1', 'e1')).toEqual({ attendance: undefined, saved: undefined });
  });

  it('knows it from Inicio before the concert was ever opened', () => {
    mocks.inicio = { personal: personal({ attendance: [going('e1')] }), updatedAt: 1000 };
    expect(readViewerEngagement('u1', 'e1')).toEqual({ attendance: 'going', saved: false });
    expect(readViewerEngagement('u1', 'e9')).toEqual({ attendance: null, saved: false });
  });

  it('takes whichever was learnt last: a tap after the bundle, or a bundle after the last visit', () => {
    mocks.inicio = { personal: personal({ attendance: [going('e1')] }), updatedAt: 1000 };
    // Taken back here after Inicio was read.
    rememberEngagement('u1', 'e1', { attendance: null }, 2000);
    expect(readViewerEngagement('u1', 'e1').attendance).toBeNull();
    // Inicio read again later (marked on another device).
    mocks.inicio = { personal: personal({ attendance: [going('e1')] }), updatedAt: 3000 };
    expect(readViewerEngagement('u1', 'e1').attendance).toBe('going');
    // The save was only ever learnt on the concert page.
    rememberEngagement('u1', 'e1', { saved: true }, 4000);
    expect(readViewerEngagement('u1', 'e1')).toEqual({ attendance: 'going', saved: true });
  });
});
