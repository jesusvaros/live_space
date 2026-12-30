import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: [] as { table: string; ops: [string, unknown[]][] }[],
  rows: {} as Record<string, unknown[]>,
}));

const from = (table: string) => {
  const request = { table, ops: [] as [string, unknown[]][] };
  mocks.tables.push(request);
  const builder: any = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
            Promise.resolve({ data: mocks.rows[table] ?? [], error: null }).then(resolve, reject);
        }
        return (...args: unknown[]) => {
          request.ops.push([String(prop), args]);
          return builder;
        };
      },
    },
  );
  return builder;
};

vi.mock('../../../lib/supabase', () => ({ supabase: { from: (table: string) => from(table), rpc: mocks.rpc } }));

import { clearCached } from '../../../lib/requestCache';
import {
  SearchHit,
  cleanSearchQuery,
  createLatest,
  groupHits,
  mapSearchRows,
  matchTier,
  searchAll,
} from './discoverSearch.service';

const hit = (kind: SearchHit['kind'], id: string, score: number): SearchHit => ({
  kind,
  id,
  title: id,
  subtitle: null,
  city: null,
  imageUrl: null,
  startsAt: null,
  upcoming: null,
  score,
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

beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.tables.length = 0;
  mocks.rows = {};
  clearCached();
});

describe('cleanSearchQuery', () => {
  it('keeps letters, digits and single spaces only', () => {
    expect(cleanSearchQuery('  Rosalía,  (Madrid) ')).toBe('rosalía madrid');
    expect(cleanSearchQuery('name.ilike.%,id.neq.0)')).toBe('name ilike id neq 0');
    expect(cleanSearchQuery('@ana_rock')).toBe('ana rock');
    expect(cleanSearchQuery('%%')).toBe('');
  });
});

describe('createLatest', () => {
  it('drops an answer that arrives after a newer question was asked', async () => {
    const latest = createLatest();
    const slow = deferred<string>();
    const fast = deferred<string>();
    const first = latest.run(() => slow.promise);
    const second = latest.run(() => fast.promise);
    fast.resolve('rosa');
    slow.resolve('ros');
    expect(await second).toEqual({ stale: false, ok: true, value: 'rosa' });
    expect(await first).toEqual({ stale: true });
  });

  it('drops a late failure too, and reports the newest one', async () => {
    const latest = createLatest();
    const slow = deferred<string>();
    const first = latest.run(() => slow.promise);
    const second = latest.run(() => Promise.reject(new Error('sin red')));
    slow.reject(new Error('tarde'));
    expect(await first).toEqual({ stale: true });
    expect(await second).toMatchObject({ stale: false, ok: false });
  });

  it('cancel() makes whatever is on its way stale', async () => {
    const latest = createLatest();
    const pending = deferred<string>();
    const run = latest.run(() => pending.promise);
    latest.cancel();
    pending.resolve('ros');
    expect(await run).toEqual({ stale: true });
  });
});

describe('groupHits', () => {
  it('puts the kind with the best match first and keeps each kind in order', () => {
    const groups = groupHits([
      hit('artist', 'a1', 45),
      hit('artist', 'a2', 42),
      hit('venue', 'v1', 110),
      hit('event', 'e1', 90),
      hit('event', 'e2', 90),
    ]);
    expect(groups.map(group => group.kind)).toEqual(['venue', 'event', 'artist']);
    expect(groups[2].items.map(item => item.id)).toEqual(['a1', 'a2']);
  });

  it('breaks ties as artists, venues, concerts, people', () => {
    const groups = groupHits([hit('profile', 'p', 80), hit('event', 'e', 80), hit('artist', 'a', 80), hit('venue', 'v', 80)]);
    expect(groups.map(group => group.kind)).toEqual(['artist', 'venue', 'event', 'profile']);
  });

  it('shows the top of each kind and says when there is more', () => {
    const artists = [1, 2, 3, 4, 5].map(n => hit('artist', `a${n}`, 100 - n));
    const [group, people] = groupHits([...artists, hit('profile', 'p1', 20)], 3);
    expect(group.items.map(item => item.id)).toEqual(['a1', 'a2', 'a3']);
    expect(group.hasMore).toBe(true);
    expect(people.hasMore).toBe(false);
  });

  it('is empty without hits', () => {
    expect(groupHits([])).toEqual([]);
  });
});

describe('mapSearchRows', () => {
  it('maps the rows kind by kind in the database order and skips what it cannot show', () => {
    const hits = mapSearchRows([
      { kind: 'event', id: 'e2', title: 'B', subtitle: 'Sala X', city: 'Madrid', image_url: null, starts_at: '2027-01-02T20:00:00Z', upcoming: null, score: 80, pos: 2 },
      { kind: 'artist', id: 'a1', title: 'Rosalía', subtitle: 'Flamenco · Pop', city: null, image_url: 'https://img.test/a.jpg', starts_at: null, upcoming: 3, score: 110, pos: 1 },
      { kind: 'event', id: 'e1', title: 'A', subtitle: null, city: null, image_url: null, starts_at: '2027-01-01T20:00:00Z', upcoming: null, score: 80, pos: 1 },
      { kind: 'festival', id: 'f1', title: 'No' },
      { kind: 'artist', id: 'a2', title: '  ' },
      null,
    ]);
    expect(hits.map(item => item.id)).toEqual(['a1', 'e1', 'e2']);
    expect(hits[0]).toEqual({
      kind: 'artist',
      id: 'a1',
      title: 'Rosalía',
      subtitle: 'Flamenco · Pop',
      city: null,
      imageUrl: 'https://img.test/a.jpg',
      startsAt: null,
      upcoming: 3,
      score: 110,
    });
    expect(mapSearchRows(null)).toEqual([]);
  });

  it('keeps «hora por confirmar» for the concerts that say so', () => {
    const [known, unknown] = mapSearchRows([
      { kind: 'event', id: 'e1', title: 'A', starts_at: '2027-01-01T20:00:00Z', time_tbc: false, pos: 1 },
      { kind: 'event', id: 'e2', title: 'B', starts_at: '2027-01-02T19:00:00Z', time_tbc: true, pos: 2 },
    ]);
    expect(known.timeTbc).toBeUndefined();
    expect(unknown.timeTbc).toBe(true);
  });
});

describe('matchTier', () => {
  it('ranks whole name > starts with > a word starts with > inside, without accents', () => {
    expect(matchTier('Rosalía', 'rosalia')).toBe(100);
    expect(matchTier('Rosalía', 'rosa')).toBe(80);
    expect(matchTier('La Rosa', 'rosa')).toBe(60);
    expect(matchTier('Arosa', 'rosa')).toBe(40);
    expect(matchTier('Vetusta Morla', 'rosa')).toBe(0);
  });
});

describe('searchAll', () => {
  it('asks once, with the text as a parameter, and answers repeats from memory', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ kind: 'artist', id: 'a1', title: 'Rosalía', score: 110, pos: 1 }], error: null });
    const first = await searchAll('Rosalía');
    const again = await searchAll('  rosalía ');
    expect(first.map(item => item.id)).toEqual(['a1']);
    expect(again).toEqual(first);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('search_all', { p_query: 'Rosalía', p_limit: 6, p_kinds: null });
    expect(mocks.tables).toEqual([]);
  });

  it('asks for a longer list of one kind', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    await searchAll('rosa', 'profile');
    expect(mocks.rpc).toHaveBeenCalledWith('search_all', { p_query: 'rosa', p_limit: 30, p_kinds: ['profile'] });
  });

  it('does not ask for a single letter or for punctuation', async () => {
    expect(await searchAll('r')).toEqual([]);
    expect(await searchAll(' %% ')).toEqual([]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('falls back to the tables while the function is not deployed, ranked here', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.search_all' } });
    mocks.rows = {
      artists: [
        { id: 'a2', name: 'La Rosa', genres: [], city: null, image_url: null },
        { id: 'a1', name: 'Rosalía', genres: ['Flamenco', 'Pop', 'Urbano'], city: 'Barcelona', image_url: null },
      ],
      venue_places: [{ id: 'v1', name: 'Sala Rosa', city: 'Madrid', image_url: null }],
      events: [{ id: 'e1', name: 'Rosalía en Sala X', starts_at: '2027-01-01T20:00:00Z', city: null, venue_place: { name: 'Sala X', city: 'Madrid' } }],
    };
    const hits = await searchAll('Rosa');
    expect(hits.map(item => `${item.kind}:${item.id}`)).toEqual(['artist:a1', 'artist:a2', 'venue:v1', 'event:e1']);
    expect(hits[0].subtitle).toBe('Flamenco · Pop');
    expect(hits[3]).toMatchObject({ subtitle: 'Sala X', city: 'Madrid' });
    // People need the function (blocks): never read from the table here.
    expect(mocks.tables.map(request => request.table).sort()).toEqual(['artists', 'events', 'venue_places']);
  });

  it('the fallback never puts raw text into a PostgREST filter', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.search_all' } });
    await searchAll('rosa),id.neq.(0');
    const filters = mocks.tables.flatMap(request => request.ops.filter(([name]) => name === 'or' || name === 'ilike').map(([, args]) => args.join(' ')));
    expect(filters).toEqual(expect.arrayContaining(['name %rosa id neq 0%', 'name.ilike.%rosa id neq 0%,city.ilike.%rosa id neq 0%']));
    for (const filter of filters) expect(filter).not.toMatch(/[()]/);
  });

  it('a network failure is an error, not a reason to ask three more times', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    await expect(searchAll('rosa')).rejects.toMatchObject({ message: 'Failed to fetch' });
    expect(mocks.tables).toEqual([]);
  });
});
