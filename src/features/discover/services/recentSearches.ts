import type { SearchHit, SearchKind } from './discoverSearch.service';
import { SEARCH_KINDS } from './discoverSearch.service';

// What you last opened from the search, shown when the box is empty. On this
// device only; private mode or a full disk just means no list.

const KEY = 'live_space.search.recent';
const MAX = 8;

export type RecentSearch = Pick<SearchHit, 'kind' | 'id' | 'title' | 'subtitle' | 'city' | 'imageUrl' | 'startsAt' | 'timeTbc'>;

const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

const parse = (raw: string | null): RecentSearch[] => {
  if (!raw) return [];
  const list: unknown = JSON.parse(raw);
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .filter(item => SEARCH_KINDS.includes(item.kind as SearchKind) && !!str(item.id) && !!str(item.title))
    .slice(0, MAX)
    .map(item => ({
      kind: item.kind as SearchKind,
      id: item.id as string,
      title: item.title as string,
      subtitle: str(item.subtitle),
      city: str(item.city),
      imageUrl: str(item.imageUrl),
      startsAt: str(item.startsAt),
      ...(item.timeTbc === true ? { timeTbc: true } : {}),
    }));
};

export const readRecentSearches = (): RecentSearch[] => {
  try {
    return parse(window.localStorage.getItem(KEY));
  } catch {
    return [];
  }
};

const write = (list: RecentSearch[]): RecentSearch[] => {
  try {
    if (list.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Not kept: the search works the same.
  }
  return list;
};

/** Newest first, each thing once. */
export const rememberSearch = (hit: RecentSearch): RecentSearch[] => {
  const entry: RecentSearch = {
    kind: hit.kind,
    id: hit.id,
    title: hit.title,
    subtitle: hit.subtitle,
    city: hit.city,
    imageUrl: hit.imageUrl,
    startsAt: hit.startsAt,
    ...(hit.timeTbc ? { timeTbc: true } : {}),
  };
  const rest = readRecentSearches().filter(item => !(item.kind === hit.kind && item.id === hit.id));
  return write([entry, ...rest].slice(0, MAX));
};

export const forgetSearches = (): RecentSearch[] => write([]);
