import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mapOpenedRecently, rememberMapOpened } from './mapVisits';
import { shouldSkipPrefetch } from './prefetchTabs';
import { stubLocalStorage } from '../test/memoryStorage';

vi.mock('../lib/queryClient', () => ({ fetchQuery: vi.fn(), getQuerySnapshot: vi.fn(), serializeQueryKey: vi.fn() }));
vi.mock('../features/events/hooks/useEventsList', () => ({ eventsListQuery: vi.fn(), upcomingCitiesQuery: vi.fn() }));
vi.mock('../hooks/useMapFilters', () => ({ mapEventsQuery: vi.fn() }));
vi.mock('../features/discover/hooks/useDiscoverResults', () => ({ suggestedArtistsQuery: vi.fn() }));

const nav = (props: Record<string, unknown>) => props as unknown as Navigator;

describe('shouldSkipPrefetch', () => {
  it('skips offline, with data saver and on 2G-class links', () => {
    expect(shouldSkipPrefetch(nav({ onLine: false }))).toBe(true);
    expect(shouldSkipPrefetch(nav({ onLine: true, connection: { saveData: true } }))).toBe(true);
    expect(shouldSkipPrefetch(nav({ onLine: true, connection: { effectiveType: '2g' } }))).toBe(true);
    expect(shouldSkipPrefetch(nav({ onLine: true, connection: { effectiveType: 'slow-2g' } }))).toBe(true);
  });

  it('warms on 3G/4G or when the browser does not say', () => {
    expect(shouldSkipPrefetch(nav({ onLine: true, connection: { effectiveType: '3g' } }))).toBe(false);
    expect(shouldSkipPrefetch(nav({ onLine: true }))).toBe(false);
    expect(shouldSkipPrefetch(undefined)).toBe(false);
  });
});

describe('mapOpenedRecently', () => {
  beforeEach(() => {
    stubLocalStorage();
  });

  it('only within a week of opening the Map', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    expect(mapOpenedRecently(now)).toBe(false);
    rememberMapOpened(now - 6 * 24 * 60 * 60 * 1000);
    expect(mapOpenedRecently(now)).toBe(true);
    rememberMapOpened(now - 8 * 24 * 60 * 60 * 1000);
    expect(mapOpenedRecently(now)).toBe(false);
  });
});
