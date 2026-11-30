import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FetchQueryOptions,
  QueryKey,
  QueryPersistOptions,
  QuerySnapshot,
  fetchQuery,
  getQuerySnapshot,
  serializeQueryKey,
  subscribeQuery,
} from '../../lib/queryClient';
import { isForcedResume, useAppResume } from './useAppResume';

// On resume, data younger than this (or the query's own ttl) stays as it is.
const RESUME_FRESH_MS = 15_000;

type UseQueryOptions<T> = FetchQueryOptions & {
  enabled?: boolean;
  initialData?: T;
  refetchOnResume?: boolean;
};

export const useQuery = <T>(
  queryKey: QueryKey,
  queryFn: () => Promise<T>,
  options?: UseQueryOptions<T>
) => {
  const serializedKey = useMemo(() => serializeQueryKey(queryKey), [queryKey]);
  const enabled = options?.enabled ?? true;
  const refetchOnResume = options?.refetchOnResume ?? true;
  const resumeTick = useAppResume();
  const hasHandledFirstResumeTick = useRef(false);
  const queryFnRef = useRef(queryFn);
  // Callers pass a fresh object each render: compare by value.
  const persistJson = options?.persist ? JSON.stringify(options.persist) : '';
  const persist = useMemo<QueryPersistOptions | undefined>(
    () => (persistJson ? (JSON.parse(persistJson) as QueryPersistOptions) : undefined),
    [persistJson]
  );

  useEffect(() => {
    queryFnRef.current = queryFn;
  }, [queryFn]);

  const [snapshot, setSnapshot] = useState<QuerySnapshot<T>>(() => getQuerySnapshot<T>(serializedKey, persist));

  useEffect(() => {
    setSnapshot(getQuerySnapshot<T>(serializedKey, persist));
    return subscribeQuery(serializedKey, () => {
      setSnapshot(getQuerySnapshot<T>(serializedKey));
    });
  }, [persist, serializedKey]);

  const run = useCallback(
    async (force = false) =>
      fetchQuery<T>(serializedKey, () => queryFnRef.current(), {
        ttlMs: options?.ttlMs,
        inFlightTtlMs: options?.inFlightTtlMs,
        timeoutMs: options?.timeoutMs,
        retries: options?.retries,
        force,
        persist,
      }),
    [options?.inFlightTtlMs, options?.retries, options?.timeoutMs, options?.ttlMs, persist, serializedKey]
  );

  // The failure is already in the snapshot (error / refreshFailed): a
  // rejection left unhandled here became an `error` event in analytics for
  // every slow request.
  const runQuietly = useCallback((force = false) => run(force).catch(() => undefined), [run]);

  useEffect(() => {
    if (!enabled) return;
    void runQuietly();
  }, [enabled, runQuietly]);

  // Back online after a failure: try again without waiting for a tap.
  const failed = snapshot.error != null;
  useEffect(() => {
    if (!enabled || !failed || typeof window === 'undefined') return undefined;
    const onOnline = () => void runQuietly(true);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [enabled, failed, runQuietly]);

  // Only a real resume forces a refetch. A new key also gives a new `run`,
  // and that must not count as a resume: the effect above already loads it,
  // and forcing here sent the same request twice.
  const lastResumeTick = useRef(resumeTick);
  useEffect(() => {
    if (!enabled || !refetchOnResume) return;
    if (!hasHandledFirstResumeTick.current) {
      hasHandledFirstResumeTick.current = true;
      lastResumeTick.current = resumeTick;
      return;
    }
    if (lastResumeTick.current === resumeTick) return;
    lastResumeTick.current = resumeTick;
    // A plain resume only reloads what has aged; pull-to-refresh always does.
    if (!isForcedResume(resumeTick)) {
      const current = getQuerySnapshot<T>(serializedKey);
      // Already on its way (first load or a refresh): no second request.
      if (current.status === 'loading') return;
      const age = Date.now() - current.updatedAt;
      const fresh =
        current.status === 'success' && current.error == null && !current.fromCache &&
        age < (options?.ttlMs ?? RESUME_FRESH_MS);
      if (fresh) return;
    }
    void runQuietly(true);
  }, [enabled, refetchOnResume, resumeTick, runQuietly, serializedKey, options?.ttlMs]);

  const data = (snapshot.data ?? options?.initialData) as T | undefined;
  const loading = snapshot.status === 'loading' || (enabled && data === undefined);
  const error = snapshot.status === 'error' ? snapshot.error : null;

  return {
    data,
    loading,
    error,
    status: snapshot.status,
    fromCache: snapshot.fromCache,
    /** There is data on screen (maybe saved earlier) but the last refresh failed. */
    refreshFailed: snapshot.status === 'success' && snapshot.error != null,
    refetch: () => run(true),
    /** Like refetch, for a «Reintentar» button: the outcome shows in the snapshot, never rejects. */
    retry: () => runQuietly(true),
  };
};
