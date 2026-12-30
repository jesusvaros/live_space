import { supabase } from '../../../lib/supabase';
import { cached } from '../../../lib/requestCache';

// Explorar's search: artists, venues, concerts and people in one request
// (search_all, see supabase/migrations/20261230101700_search_all_rpc.sql).
// The database ranks (whole name > starts with > a word starts with > inside
// > a typo away), ignores accents and applies privacy and blocks.

export type SearchKind = 'artist' | 'venue' | 'event' | 'profile';

export const SEARCH_KINDS: SearchKind[] = ['artist', 'venue', 'event', 'profile'];

export type SearchHit = {
  kind: SearchKind;
  id: string;
  title: string;
  /** Artist: its styles · concert: the venue · person: the username. */
  subtitle: string | null;
  city: string | null;
  /** The artist's or venue's own image, or a person's avatar; never a fan photo. */
  imageUrl: string | null;
  /** Concerts only. */
  startsAt: string | null;
  /** Concerts only: the day is known, the time is not (never show startsAt's hour). */
  timeTbc?: boolean;
  /** Artists and venues: concerts still to come. */
  upcoming: number | null;
  /** 0–110, comparable between kinds. */
  score: number;
};

/** Shorter than this, nothing is asked. */
export const MIN_SEARCH_LENGTH = 2;
/** «Todo»: a few of each kind. One kind: a longer list. */
export const ALL_LIMIT = 6;
export const KIND_LIMIT = 30;

/**
 * Letters, digits and single spaces only: what the cache is keyed by and the
 * only text that ever reaches a PostgREST filter (the fallback's `ilike`).
 */
export const cleanSearchQuery = (raw: string): string =>
  raw
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 60)
    .toLocaleLowerCase('es');

const isKind = (value: unknown): value is SearchKind => SEARCH_KINDS.includes(value as SearchKind);

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

/** search_all's rows → hits, in the database's order (kind by kind, best first). */
export const mapSearchRows = (raw: unknown): SearchHit[] => {
  if (!Array.isArray(raw)) return [];
  const rows = raw.filter(
    (row): row is Record<string, unknown> => !!row && typeof row === 'object' && isKind(row.kind) && typeof row.id === 'string' && !!text(row.title),
  );
  return rows
    .map((row, index) => ({ row, index, pos: typeof row.pos === 'number' ? row.pos : index }))
    .sort((a, b) => SEARCH_KINDS.indexOf(a.row.kind as SearchKind) - SEARCH_KINDS.indexOf(b.row.kind as SearchKind) || a.pos - b.pos || a.index - b.index)
    .map(({ row }) => ({
      kind: row.kind as SearchKind,
      id: row.id as string,
      title: text(row.title) as string,
      subtitle: text(row.subtitle),
      city: text(row.city),
      imageUrl: text(row.image_url),
      startsAt: text(row.starts_at),
      ...(row.time_tbc === true ? { timeTbc: true } : {}),
      upcoming: typeof row.upcoming === 'number' ? row.upcoming : null,
      score: typeof row.score === 'number' ? row.score : 0,
    }));
};

const fold = (value: string) => cleanSearchQuery(value.normalize('NFD').replace(/\p{M}+/gu, ''));

/** The database's ranking without the typo step, for the fallback's rows. */
export const matchTier = (name: string | null | undefined, query: string): number => {
  const folded = fold(name ?? '');
  const q = fold(query);
  if (!folded || !q) return 0;
  if (folded === q) return 100;
  if (folded.startsWith(q)) return 80;
  if (` ${folded}`.includes(` ${q}`)) return 60;
  if (folded.includes(q)) return 40;
  return 0;
};

const byScore = (a: SearchHit, b: SearchHit) => b.score - a.score || a.title.localeCompare(b.title, 'es');

/**
 * Until search_all is deployed: plain `ilike` on the name (accents must
 * match), ranked here. No people: hiding who blocked you needs the function.
 */
export const legacySearch = async (query: string, kind: SearchKind | null, limit: number): Promise<SearchHit[]> => {
  const q = cleanSearchQuery(query);
  if (q.length < MIN_SEARCH_LENGTH) return [];
  const pattern = `%${q}%`;
  const wants = (wanted: SearchKind) => kind === null || kind === wanted;

  const artists = async (): Promise<SearchHit[]> => {
    if (!wants('artist')) return [];
    const { data, error } = await supabase
      .from('artists')
      .select('id,name,genres,city,image_url')
      .eq('status', 'published')
      .ilike('name', pattern)
      .limit(limit);
    if (error) throw error;
    return (data || [])
      .map((row: any): SearchHit => ({
        kind: 'artist',
        id: row.id,
        title: row.name,
        subtitle: (row.genres || []).slice(0, 2).join(' · ') || null,
        city: row.city ?? null,
        imageUrl: row.image_url ?? null,
        startsAt: null,
        upcoming: null,
        score: matchTier(row.name, q),
      }))
      .sort(byScore);
  };

  const venues = async (): Promise<SearchHit[]> => {
    if (!wants('venue')) return [];
    const { data, error } = await supabase
      .from('venue_places')
      .select('id,name,city,image_url')
      .eq('status', 'published')
      .or(`name.ilike.${pattern},city.ilike.${pattern}`)
      .limit(limit);
    if (error) throw error;
    return (data || [])
      .map((row: any): SearchHit => ({
        kind: 'venue',
        id: row.id,
        title: row.name,
        subtitle: null,
        city: row.city ?? null,
        imageUrl: row.image_url ?? null,
        startsAt: null,
        upcoming: null,
        score: matchTier(row.name, q) || 30,
      }))
      .sort(byScore);
  };

  const events = async (): Promise<SearchHit[]> => {
    if (!wants('event')) return [];
    const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
      .from('events')
      .select('id,name,starts_at,time_tbc,city,venue_place:venue_places!events_venue_place_id_fkey(name,city)')
      .eq('status', 'published')
      .gte('starts_at', since)
      .ilike('name', pattern)
      .order('starts_at', { ascending: true })
      .limit(limit);
    if (error) throw error;
    return (data || []).map((row: any): SearchHit => {
      const venue = Array.isArray(row.venue_place) ? row.venue_place[0] : row.venue_place;
      return {
        kind: 'event',
        id: row.id,
        title: row.name,
        subtitle: venue?.name ?? null,
        city: row.city ?? venue?.city ?? null,
        imageUrl: null,
        startsAt: row.starts_at,
        ...(row.time_tbc === true ? { timeTbc: true } : {}),
        upcoming: null,
        score: matchTier(row.name, q),
      };
    });
  };

  const groups = await Promise.all([artists(), venues(), events()]);
  return groups.flat();
};

// Not there yet (PostgREST: PGRST202; Postgres: 42883 undefined function).
// Anything else (no network, a timeout) is a real failure: asking three more
// times would not help.
const isMissingFunction = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? ''));

/**
 * One request, answered from memory for a minute (deleting a letter or going
 * back to a tab does not ask again). `kind` null = «Todo».
 */
export const searchAll = async (query: string, kind: SearchKind | null = null): Promise<SearchHit[]> => {
  const q = cleanSearchQuery(query);
  if (q.length < MIN_SEARCH_LENGTH) return [];
  const limit = kind ? KIND_LIMIT : ALL_LIMIT;
  return cached(
    `discover:search:${kind ?? 'all'}:${q}`,
    async () => {
      const { data, error } = await supabase.rpc('search_all', {
        p_query: query.trim().slice(0, 80),
        p_limit: limit,
        p_kinds: kind ? [kind] : null,
      });
      if (isMissingFunction(error)) return legacySearch(q, kind, limit);
      if (error) throw error;
      return mapSearchRows(data);
    },
    { ttlMs: 60_000 },
  );
};

export type SearchGroup = {
  kind: SearchKind;
  /** The first `perGroup` of the kind. */
  items: SearchHit[];
  /** There are more of this kind than shown. */
  hasMore: boolean;
};

/**
 * «Todo»: one block per kind with its best matches, and the kind with the
 * best match first (a venue's exact name goes above artists that only
 * contain the word). Between equals: artists, venues, concerts, people.
 */
export const groupHits = (hits: SearchHit[], perGroup = 3): SearchGroup[] => {
  const groups = SEARCH_KINDS.map(kind => hits.filter(hit => hit.kind === kind)).filter(items => items.length > 0);
  const best = (items: SearchHit[]) => Math.max(...items.map(hit => hit.score));
  return groups
    .map((items, index) => ({ items, index, best: best(items) }))
    .sort((a, b) => b.best - a.best || a.index - b.index)
    .map(({ items }) => ({ kind: items[0].kind, items: items.slice(0, perGroup), hasMore: items.length > perGroup }));
};

/**
 * Only the answer to the newest question counts: typing «ros» then «rosa»
 * may get «ros» back last, and it must not replace «rosa»'s results.
 */
export const createLatest = () => {
  let current = 0;
  type Outcome<T> = { stale: true } | { stale: false; ok: true; value: T } | { stale: false; ok: false; error: unknown };
  return {
    run: async <T>(task: () => Promise<T>): Promise<Outcome<T>> => {
      const id = ++current;
      try {
        const value = await task();
        return id === current ? { stale: false, ok: true, value } : { stale: true };
      } catch (error) {
        return id === current ? { stale: false, ok: false, error } : { stale: true };
      }
    },
    /** Whatever is on its way no longer counts (the box was emptied, the screen left). */
    cancel: () => {
      current += 1;
    },
  };
};
