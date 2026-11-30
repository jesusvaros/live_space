import { cached, clearCached, isRequestTimeout, onCacheResolved } from './requestCache';
import { isTransientNetworkError, reportSlowRequest } from './networkErrors';
import { onPersistentCacheHydrated, readPersisted, writePersisted } from './persistentCache';

export type QueryStatus = 'idle' | 'loading' | 'success' | 'error';

type QueryRecord<T> = {
  status: QueryStatus;
  hasData: boolean;
  data?: T;
  error: unknown;
  updatedAt: number;
  subscribers: Set<() => void>;
  persist?: QueryPersistOptions;
  /** The data came from the persistent cache and has not been refreshed yet. */
  fromCache: boolean;
};

export type QuerySnapshot<T> = {
  status: QueryStatus;
  data: T | undefined;
  error: unknown;
  updatedAt: number;
  /** Showing a copy saved on an earlier visit while the request runs. */
  fromCache: boolean;
};

/**
 * Keep the result across app restarts (persistentCache). The screen paints the
 * saved copy at once and the request still runs behind it.
 */
export type QueryPersistOptions = {
  /** Oldest saved copy still worth showing. */
  maxAgeMs: number;
  /**
   * Whose data it is. `null` = belongs to a person but nobody is signed in:
   * nothing is saved or read. Omit for public data.
   */
  userId?: string | null;
  /**
   * Storage key when the query key changes for reasons that should not throw
   * the saved copy away (e.g. a date window that moves every day).
   */
  key?: string;
};

export type QueryKey = string | readonly unknown[];

export type FetchQueryOptions = {
  ttlMs?: number;
  inFlightTtlMs?: number;
  /** How long each attempt waits. The request itself keeps running after it. */
  timeoutMs?: number;
  force?: boolean;
  persist?: QueryPersistOptions;
  /**
   * Extra attempts after a dropped connection (default 2). A timeout is
   * retried once at most: the slow request keeps running behind the retry and
   * whichever answers first wins.
   */
  retries?: number;
  /** Wait before the first retry; each next one waits three times longer (default 1 s). */
  retryDelayMs?: number;
};

const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 1_000;
// Per attempt. Waiting longer does not make a slow answer come sooner: the
// request is not cancelled, a retry runs alongside it.
const DEFAULT_ATTEMPT_TIMEOUT_MS = 15_000;

/** Wait before retry number `attempt` (1-based): 1 s, 3 s, 9 s… */
export const retryDelay = (attempt: number, baseMs = DEFAULT_RETRY_DELAY_MS) => baseMs * 3 ** (attempt - 1);

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

const state = new Map<string, QueryRecord<any>>();

export const serializeQueryKey = (key: QueryKey): string => {
  if (typeof key === 'string') return key;
  return JSON.stringify(key);
};

const getOrCreateRecord = <T>(serializedKey: string): QueryRecord<T> => {
  const existing = state.get(serializedKey) as QueryRecord<T> | undefined;
  if (existing) return existing;
  const created: QueryRecord<T> = {
    status: 'idle',
    hasData: false,
    data: undefined,
    error: null,
    updatedAt: 0,
    subscribers: new Set(),
    fromCache: false,
  };
  state.set(serializedKey, created);
  return created;
};

const persistKeyOf = (serializedKey: string, persist: QueryPersistOptions) => persist.key ?? serializedKey;

// Fill a record that has nothing yet from the copy saved on an earlier visit.
const seedFromPersisted = <T>(serializedKey: string, record: QueryRecord<T>) => {
  if (record.hasData || !record.persist) return false;
  const hit = readPersisted<T>(persistKeyOf(serializedKey, record.persist), record.persist);
  if (!hit) return false;
  record.hasData = true;
  record.data = hit.value;
  record.status = 'success';
  record.error = null;
  record.updatedAt = hit.savedAt;
  record.fromCache = true;
  return true;
};

const attachPersist = <T>(serializedKey: string, record: QueryRecord<T>, persist?: QueryPersistOptions) => {
  if (!persist) return;
  record.persist = persist;
  seedFromPersisted(serializedKey, record);
};

const notify = (serializedKey: string) => {
  const record = state.get(serializedKey);
  if (!record) return;
  for (const subscriber of Array.from(record.subscribers)) subscriber();
};

export const getQuerySnapshot = <T>(serializedKey: string, persist?: QueryPersistOptions): QuerySnapshot<T> => {
  const record = getOrCreateRecord<T>(serializedKey);
  attachPersist(serializedKey, record, persist);
  return {
    status: record.status,
    data: record.data as T | undefined,
    error: record.error,
    updatedAt: record.updatedAt,
    fromCache: record.fromCache,
  };
};

// IndexedDB answered after the first render (slower than the boot budget):
// screens still waiting for their first data get the saved copy now.
onPersistentCacheHydrated(() => {
  for (const [serializedKey, record] of Array.from(state.entries())) {
    if (seedFromPersisted(serializedKey, record)) notify(serializedKey);
  }
});

export const subscribeQuery = (serializedKey: string, subscriber: () => void) => {
  const record = getOrCreateRecord(serializedKey);
  record.subscribers.add(subscriber);
  return () => {
    record.subscribers.delete(subscriber);
  };
};

const applySuccess = <T>(serializedKey: string, record: QueryRecord<T>, value: T) => {
  record.status = 'success';
  record.hasData = true;
  record.data = value;
  record.error = null;
  record.updatedAt = Date.now();
  record.fromCache = false;
  if (record.persist) writePersisted(persistKeyOf(serializedKey, record.persist), value, record.persist);
  notify(serializedKey);
};

// Every answer that reaches the request cache, including one that arrives
// after its caller gave up waiting: the screen gets it as soon as it lands.
onCacheResolved((serializedKey, value) => {
  const record = state.get(serializedKey);
  if (record) applySuccess(serializedKey, record, value);
});

export const fetchQuery = async <T>(
  queryKey: QueryKey,
  loader: () => Promise<T>,
  options?: FetchQueryOptions
): Promise<T> => {
  const serializedKey = serializeQueryKey(queryKey);
  const record = getOrCreateRecord<T>(serializedKey);
  attachPersist(serializedKey, record, options?.persist);

  if (options?.force) {
    clearCached(serializedKey);
  }

  if (!record.hasData) {
    record.status = 'loading';
    record.error = null;
    notify(serializedKey);
  }

  const retries = Math.max(0, options?.retries ?? DEFAULT_RETRIES);
  const startedAt = Date.now();
  for (let attempt = 1; ; attempt += 1) {
    try {
      const value = await cached(serializedKey, loader, {
        ttlMs: options?.ttlMs,
        inFlightTtlMs: options?.inFlightTtlMs,
        timeoutMs: options?.timeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS,
      });
      // The cache listener usually applied it already.
      if (record.data !== value || record.fromCache || record.status !== 'success') {
        applySuccess(serializedKey, record, value);
      }
      return value;
    } catch (error) {
      const transient = isTransientNetworkError(error);
      const allowed = isRequestTimeout(error) ? Math.min(retries, 1) : retries;
      if (transient && attempt <= allowed && !isOffline()) {
        await sleep(retryDelay(attempt, options?.retryDelayMs));
        // A late answer to an earlier attempt landed while waiting.
        if (record.status === 'success' && !record.fromCache && record.updatedAt >= startedAt && record.hasData) {
          return record.data as T;
        }
        continue;
      }
      // The late answer may still come; until then the error stands.
      record.error = error;
      record.status = record.hasData ? 'success' : 'error';
      record.updatedAt = Date.now();
      notify(serializedKey);
      if (transient) reportSlowRequest(serializedKey, error, attempt);
      throw error;
    }
  }
};

export const invalidateQuery = (queryKey: QueryKey) => {
  const serializedKey = serializeQueryKey(queryKey);
  clearCached(serializedKey);
  const record = state.get(serializedKey);
  if (!record) return;
  record.status = record.hasData ? 'success' : 'idle';
  record.error = null;
  notify(serializedKey);
};

export const invalidateQueries = (prefix?: string) => {
  clearCached(prefix);
  for (const [serializedKey, record] of Array.from(state.entries())) {
    if (prefix && !serializedKey.startsWith(prefix)) continue;
    record.status = record.hasData ? 'success' : 'idle';
    record.error = null;
    notify(serializedKey);
  }
};
