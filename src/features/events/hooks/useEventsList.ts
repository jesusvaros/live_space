import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { EventListItem } from '../types';
import { useQuery } from '../../../shared/hooks/useQuery';
import { fetchQuery, getQuerySnapshot, serializeQueryKey } from '../../../lib/queryClient';
import {
  fetchInicioPersonal,
  fetchInicioPublic,
  fetchUpcomingCities,
  forgetSharedLoad,
  inicioPersonalLoadKey,
  inicioPublicLoadKey,
  pendingSharedLoad,
  pendingSharedLoadByPrefix,
  type InicioPersonal,
  type InicioPublic,
  type UpcomingCity,
} from '../../../data/eventQueries';
import { eventCacheKey, primeCache } from '../../../data/pageCache';
import { PERSIST_MAX_AGE } from '../../../lib/persistentCache';
import { useAuth } from '../../../contexts/AuthContext';
import { festivalService, type Festival } from '../../../services/festival.service';
import { isFollowingLocation, readStoredCity } from '../../agenda/agendaPrefs';
import { DEFAULT_CITY } from '../../agenda/homeCity';
import { inicioWindow } from '../inicioWindow';
import { queryPending } from '../homeLoading';
import { attendanceStoreVersion, subscribeAttendance, withLocalAttendance } from '../attendanceSync';

const EMPTY_EVENTS: EventListItem[] = [];
const EMPTY_CITIES: UpcomingCity[] = [];
const EMPTY_FESTIVALS: Festival[] = [];
const DAY_MS = 24 * 60 * 60 * 1000;

const cityKeyOf = (city?: string | null) => (city ? city.trim().toLocaleLowerCase('es') : '');

type InicioRange = { startIso: string; endIso: string };

/**
 * Inicio's public data in one request (get_inicio_public): the cities with
 * concerts, the city's concerts and the upcoming festivals. Shared with the
 * tab prefetch (app/prefetchTabs) so both use the same key. The window moves
 * every day; the saved copy is kept per city so yesterday's list still paints
 * today while the new one loads.
 */
export const inicioPublicQuery = (options: InicioRange & { city?: string | null }) => {
  const cityKey = cityKeyOf(options.city);
  return {
    key: ['inicio:public', options.startIso, options.endIso, cityKey] as const,
    fn: () => fetchInicioPublic({ startIso: options.startIso, endIso: options.endIso, city: options.city || null }),
    options: {
      ttlMs: 60_000,
      persist: { maxAgeMs: PERSIST_MAX_AGE.publicList, key: `inicio:public:${cityKey}` },
    },
  };
};

/** The city's concerts: the same query (and key) as the rest of Inicio's public data. */
export const eventsListQuery = inicioPublicQuery;

/**
 * The city Inicio will most likely show before the cities arrive: the chosen
 * one, else Madrid.
 */
export const inicioGuessCity = () => (isFollowingLocation() ? null : readStoredCity()) || DEFAULT_CITY;

/**
 * The public bundle when Inicio is reading it now (any city: the cities and
 * festivals are the same) or read it a moment ago; null otherwise, and the
 * caller asks for its own small part instead of the whole bundle.
 */
const recentInicioPublic = async (range: InicioRange): Promise<InicioPublic | null> => {
  // Effects of one render run in a row: let the listing's request start first.
  await new Promise(resolve => setTimeout(resolve, 0));
  const pending = pendingSharedLoadByPrefix<InicioPublic>(inicioPublicLoadKey({ ...range, city: undefined }));
  if (pending) return pending.catch(() => null);
  const query = inicioPublicQuery({ ...range, city: inicioGuessCity() });
  const snapshot = getQuerySnapshot<InicioPublic>(serializeQueryKey(query.key));
  if (snapshot.data && !snapshot.fromCache && !snapshot.error && Date.now() - snapshot.updatedAt < query.options.ttlMs) {
    return snapshot.data;
  }
  return null;
};

/** Cities with concerts in the window: from Inicio's bundle, else the small RPC alone (Ajustes, set-up). */
export const upcomingCitiesQuery = (options: InicioRange) => {
  const days = Math.round((Date.parse(options.endIso) - Date.parse(options.startIso)) / DAY_MS);
  return {
    key: ['events:cities', options.startIso, options.endIso] as const,
    fn: async () => (await recentInicioPublic(options))?.cities ?? fetchUpcomingCities(options.startIso, options.endIso),
    options: {
      ttlMs: 5 * 60_000,
      persist: { maxAgeMs: PERSIST_MAX_AGE.publicList, key: `inicio:cities:${days}` },
    },
  };
};

/** Upcoming festivals in every city: from Inicio's bundle, else on their own. */
export const upcomingFestivalsQuery = () => ({
  key: ['home:festivals'] as const,
  fn: async () => (await recentInicioPublic(inicioWindow()))?.festivals ?? festivalService.listUpcoming(),
  options: {
    ttlMs: 5 * 60_000,
    persist: { maxAgeMs: PERSIST_MAX_AGE.publicList },
  },
});

/**
 * Concert cards in the window. With a city, only that city's (what Inicio
 * shows); without one, every city.
 */
export const useEventsList = (options: { startIso: string; endIso: string; city?: string | null; enabled?: boolean }) => {
  const cityKey = cityKeyOf(options.city);
  const query = useMemo(
    () => inicioPublicQuery({ startIso: options.startIso, endIso: options.endIso, city: options.city }),
    // The city counts by its key (case and spaces do not refetch).
    [cityKey, options.endIso, options.startIso]
  );

  const { data, loading, error } = useQuery<InicioPublic>(query.key, query.fn, {
    // Public listings: no need to wait for the session.
    ...query.options,
    enabled: options.enabled ?? true,
  });

  // A copy saved yesterday may still list concerts that are over.
  const events = useMemo(() => {
    const list = data?.events || EMPTY_EVENTS;
    const from = Date.parse(options.startIso);
    return list.some(event => Date.parse(event.starts_at) < from)
      ? list.filter(event => Date.parse(event.starts_at) >= from)
      : list;
  }, [data, options.startIso]);

  // Cards restored from the saved copy open their concert at once too.
  useEffect(() => {
    primeCache(events, eventCacheKey);
  }, [events]);

  return {
    events,
    loading,
    error: error ? 'No se pudieron cargar los eventos. Revisa tu conexión.' : '',
  };
};

/** Cities with concerts in the window, busiest first: the city picker. */
export const useUpcomingCities = (options: { startIso: string; endIso: string }) => {
  const query = useMemo(
    () => upcomingCitiesQuery({ startIso: options.startIso, endIso: options.endIso }),
    [options.endIso, options.startIso]
  );
  const { data, status } = useQuery<UpcomingCity[]>(query.key, query.fn, query.options);
  return { cities: data || EMPTY_CITIES, ready: status === 'success' || status === 'error', failed: status === 'error' };
};

/**
 * Festivals not over yet, soonest first; `loading` while they are on their
 * way and nothing is saved (the section keeps its place meanwhile).
 */
export const useUpcomingFestivals = () => {
  const query = useMemo(() => upcomingFestivalsQuery(), []);
  const { data, status } = useQuery<Festival[]>(query.key, query.fn, query.options);
  return { festivals: data || EMPTY_FESTIVALS, loading: queryPending(status, data !== undefined) };
};

/**
 * Everything of Inicio about the signed-in viewer in one request
 * (get_inicio_personal). Every section about them («Voy», «Gente que sigues»,
 * the hero, «Lo que sigues», the history) reads a slice of it.
 */
export const inicioPersonalQuery = (userId: string | null, range: InicioRange = inicioWindow()) => ({
  key: ['inicio:personal', userId ?? '', range.startIso, range.endIso] as const,
  fn: (): Promise<InicioPersonal> =>
    userId
      ? fetchInicioPersonal({ userId, startIso: range.startIso, endIso: range.endIso })
      : Promise.reject(new Error('Sin sesión')),
  options: {
    ttlMs: 10_000,
    // Theirs: saved under their account only.
    persist: { maxAgeMs: PERSIST_MAX_AGE.user, userId, key: 'inicio:personal' },
  },
});

/**
 * After a change of theirs (a follow, a «Voy», a new moment): Inicio's
 * personal data again, once, for every section that shows it.
 */
export const refreshInicioPersonal = (userId: string | null) => {
  if (!userId) return Promise.resolve(undefined);
  const range = inicioWindow();
  const query = inicioPersonalQuery(userId, range);
  // A request already running may predate the change: start a new one.
  forgetSharedLoad(inicioPersonalLoadKey({ userId, ...range }));
  return fetchQuery<InicioPersonal>(query.key, query.fn, { ...query.options, force: true }).catch(() => undefined);
};

/**
 * Inicio's personal data when it is being read right now or was read in the
 * last seconds, else null: a screen that needs only a part of it (who they
 * follow) then asks for that part alone instead of the whole bundle.
 */
export const recentInicioPersonal = (userId: string | null): Promise<InicioPersonal> | null => {
  if (!userId) return null;
  const range = inicioWindow();
  const pending = pendingSharedLoad<InicioPersonal>(inicioPersonalLoadKey({ userId, ...range }));
  if (pending) return pending;
  const snapshot = getQuerySnapshot<InicioPersonal>(serializeQueryKey(inicioPersonalQuery(userId, range).key));
  if (snapshot.data && !snapshot.fromCache && !snapshot.error && Date.now() - snapshot.updatedAt < 10_000) {
    return Promise.resolve(snapshot.data);
  }
  return null;
};

/**
 * Inicio's personal data as the device has it (read this session, or the copy
 * saved on an earlier one), with when it was read. Never asks: the concert
 * page reads the viewer's «Voy» and saves from it before its own request.
 */
export const knownInicioPersonal = (userId: string | null): { personal: InicioPersonal; updatedAt: number } | null => {
  if (!userId) return null;
  const query = inicioPersonalQuery(userId);
  const snapshot = getQuerySnapshot<InicioPersonal>(serializeQueryKey(query.key), query.options.persist);
  return snapshot.data ? { personal: snapshot.data, updatedAt: snapshot.updatedAt } : null;
};

export const useInicioPersonal = () => {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  // Fixed while mounted, like Inicio's own window: the same key everywhere.
  const [range] = useState(() => inicioWindow());
  const query = useMemo(() => inicioPersonalQuery(userId, range), [range, userId]);
  const result = useQuery<InicioPersonal>(query.key, query.fn, { ...query.options, enabled: Boolean(userId) });
  // A «Voy» just changed on this device wins over a bundle read before it.
  const localVersion = useSyncExternalStore(subscribeAttendance, attendanceStoreVersion);
  const personal = useMemo(
    () => (userId && result.data ? withLocalAttendance(result.data) : undefined),
    [localVersion, result.data, userId],
  );
  return {
    userId,
    personal,
    status: result.status,
    loading: Boolean(userId) && result.loading,
    refetch: () => refreshInicioPersonal(userId),
  };
};
