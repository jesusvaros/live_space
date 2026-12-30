import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ searchAll: vi.fn() }));

vi.mock('../services/discoverSearch.service', async importOriginal => ({
  ...(await importOriginal<typeof import('../services/discoverSearch.service')>()),
  searchAll: mocks.searchAll,
}));

import type { SearchHit, SearchKind } from '../services/discoverSearch.service';
import { useNearMatches, useSearch } from './useSearch';

const hit = (kind: SearchKind, id: string): SearchHit => ({
  kind,
  id,
  title: id,
  subtitle: null,
  city: null,
  imageUrl: null,
  startsAt: null,
  upcoming: null,
  score: 80,
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

type Props = { query: string; kind: SearchKind | null };
const render = (initial: Props) => renderHook(({ query, kind }: Props) => useSearch(query, kind), { initialProps: initial });

describe('useSearch', () => {
  beforeEach(() => mocks.searchAll.mockReset());
  afterEach(cleanup);

  it('keeps the newest text’s results when an older answer arrives last', async () => {
    const ros = deferred<SearchHit[]>();
    const rosa = deferred<SearchHit[]>();
    mocks.searchAll.mockImplementation((query: string) => (query === 'ros' ? ros.promise : rosa.promise));

    const { result, rerender } = render({ query: 'ros', kind: null });
    expect(result.current.loading).toBe(true);
    rerender({ query: 'rosa', kind: null });

    await act(async () => rosa.resolve([hit('artist', 'rosa-1')]));
    await waitFor(() => expect(result.current.hits.map(item => item.id)).toEqual(['rosa-1']));
    await act(async () => ros.resolve([hit('artist', 'ros-1'), hit('artist', 'ros-2')]));

    expect(result.current.hits.map(item => item.id)).toEqual(['rosa-1']);
    expect(result.current.loading).toBe(false);
  });

  it('leaves the last results on screen while the next ones arrive', async () => {
    const next = deferred<SearchHit[]>();
    mocks.searchAll.mockImplementation((query: string) => (query === 'ros' ? Promise.resolve([hit('artist', 'a')]) : next.promise));
    const { result, rerender } = render({ query: 'ros', kind: null });
    await waitFor(() => expect(result.current.hits).toHaveLength(1));

    rerender({ query: 'rosa', kind: null });
    expect(result.current.hits.map(item => item.id)).toEqual(['a']);
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(true);

    await act(async () => next.resolve([]));
    await waitFor(() => expect(result.current.refreshing).toBe(false));
    expect(result.current.hits).toEqual([]);
  });

  it('opens a kind’s tab with «Todo»’s hits of that kind until its own list arrives', async () => {
    const people = deferred<SearchHit[]>();
    mocks.searchAll.mockImplementation((_query: string, kind: SearchKind | null) =>
      kind === null ? Promise.resolve([hit('artist', 'a'), hit('profile', 'p1')]) : people.promise,
    );
    const { result, rerender } = render({ query: 'rosa', kind: null });
    await waitFor(() => expect(result.current.hits).toHaveLength(2));

    rerender({ query: 'rosa', kind: 'profile' });
    expect(result.current.hits.map(item => item.id)).toEqual(['p1']);

    await act(async () => people.resolve([hit('profile', 'p1'), hit('profile', 'p2')]));
    await waitFor(() => expect(result.current.hits.map(item => item.id)).toEqual(['p1', 'p2']));
  });

  it('asks nothing for an empty box or one letter, and forgets what was on its way', async () => {
    const pending = deferred<SearchHit[]>();
    mocks.searchAll.mockReturnValue(pending.promise);
    const { result, rerender } = render({ query: 'r', kind: null });
    expect(result.current.active).toBe(false);
    expect(mocks.searchAll).not.toHaveBeenCalled();

    rerender({ query: 'rosa', kind: null });
    rerender({ query: '', kind: null });
    await act(async () => pending.resolve([hit('artist', 'late')]));
    expect(result.current.active).toBe(false);
    expect(result.current.hits).toEqual([]);

    // Typing the same text again must not show the dropped answer as current.
    rerender({ query: 'rosa', kind: null });
    expect(result.current.loading).toBe(true);
  });

  it('says it failed and asks again on retry', async () => {
    mocks.searchAll.mockRejectedValueOnce(new Error('sin red')).mockResolvedValueOnce([hit('venue', 'v')]);
    const { result } = render({ query: 'sala', kind: null });
    await waitFor(() => expect(result.current.failed).toBe(true));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.hits.map(item => item.id)).toEqual(['v']));
    expect(result.current.failed).toBe(false);
  });
});

describe('useNearMatches', () => {
  // (Braces: a function returned from beforeEach is run as its teardown.)
  beforeEach(() => {
    mocks.searchAll.mockReset();
  });
  afterEach(cleanup);

  type NearProps = { query: string; kind: SearchKind | null; enabled: boolean };
  const renderNear = (initial: NearProps) =>
    renderHook(({ query, kind, enabled }: NearProps) => useNearMatches(query, kind, enabled), { initialProps: initial });

  it('asks «Todo» only once the kind came back empty, and leaves that kind out', async () => {
    mocks.searchAll.mockResolvedValue([
      { ...hit('artist', 'a1'), score: 30 },
      { ...hit('venue', 'v1'), score: 40 },
      { ...hit('event', 'e1'), score: 35 },
      { ...hit('event', 'e2'), score: 20 },
      { ...hit('profile', 'p1'), score: 10 },
    ]);
    const { result, rerender } = renderNear({ query: 'rosa', kind: 'artist', enabled: false });
    expect(mocks.searchAll).not.toHaveBeenCalled();
    expect(result.current).toEqual([]);

    rerender({ query: 'rosa', kind: 'artist', enabled: true });
    await waitFor(() => expect(result.current.map(item => item.id)).toEqual(['v1', 'e1', 'e2']));
    expect(mocks.searchAll).toHaveBeenCalledTimes(1);
    expect(mocks.searchAll).toHaveBeenCalledWith('rosa', null);
  });

  it('«Todo» has nothing to add to itself, and a failure is just no matches', async () => {
    mocks.searchAll.mockRejectedValue(new Error('sin red'));
    const all = renderNear({ query: 'rosa', kind: null, enabled: true });
    expect(mocks.searchAll).not.toHaveBeenCalled();
    expect(all.result.current).toEqual([]);

    const venues = renderNear({ query: 'rosa', kind: 'venue', enabled: true });
    await waitFor(() => expect(mocks.searchAll).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(venues.result.current).toEqual([]);
  });
});
