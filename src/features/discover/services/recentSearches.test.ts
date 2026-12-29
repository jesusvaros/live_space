import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSearches, readRecentSearches, rememberSearch, type RecentSearch } from './recentSearches';

const item = (kind: RecentSearch['kind'], id: string): RecentSearch => ({
  kind,
  id,
  title: `t-${id}`,
  subtitle: null,
  city: null,
  imageUrl: null,
  startsAt: null,
});

describe('recent searches', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    // Node's own (file-less) localStorage can shadow jsdom's: use a plain one.
    store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps the newest first, each thing once, eight at most', () => {
    rememberSearch(item('artist', 'a'));
    rememberSearch(item('event', 'b'));
    expect(rememberSearch(item('artist', 'a')).map(entry => entry.id)).toEqual(['a', 'b']);
    for (let n = 0; n < 10; n += 1) rememberSearch(item('venue', `v${n}`));
    const list = readRecentSearches();
    expect(list).toHaveLength(8);
    expect(list[0].id).toBe('v9');
  });

  it('keeps only what a row needs', () => {
    rememberSearch({ ...item('profile', 'p'), score: 99, upcoming: 3 } as RecentSearch);
    expect(JSON.parse(store.get('live_space.search.recent') as string)).toEqual([item('profile', 'p')]);
  });

  it('forgets everything', () => {
    rememberSearch(item('artist', 'a'));
    expect(forgetSearches()).toEqual([]);
    expect(readRecentSearches()).toEqual([]);
  });

  it('ignores what it cannot read', () => {
    store.set('live_space.search.recent', '{not json');
    expect(readRecentSearches()).toEqual([]);
    store.set('live_space.search.recent', JSON.stringify([{ kind: 'festival', id: 'x', title: 'X' }, item('artist', 'ok'), 7]));
    expect(readRecentSearches().map(entry => entry.id)).toEqual(['ok']);
  });

  it('works without storage (private mode)', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    });
    expect(readRecentSearches()).toEqual([]);
    expect(rememberSearch(item('artist', 'a')).map(entry => entry.id)).toEqual(['a']);
    expect(forgetSearches()).toEqual([]);
  });
});
