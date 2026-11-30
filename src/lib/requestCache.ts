type CacheEntry<T> = {
  expiresAt: number;
  value: T;
  /** When the request that produced it started: an older answer never overwrites a newer one. */
  startedAt: number;
};

type InFlightEntry<T> = {
  /** The request itself, without any time limit: it may still answer after a caller gave up. */
  promise: Promise<T>;
  startedAt: number;
  requestId: number;
  /** A caller already waited `timeoutMs` for it: the next call starts another request alongside. */
  timedOut: boolean;
};

/**
 * A request took longer than the caller was willing to wait. On a slow
 * network this is expected, not a bug: the request keeps running and its
 * answer still lands in the cache (see onCacheResolved).
 */
export class RequestTimeoutError extends Error {
  readonly key: string;
  readonly timeoutMs: number;

  constructor(key: string, timeoutMs: number) {
    super(`Request timeout while loading cache key "${key}"`);
    this.name = 'RequestTimeoutError';
    this.key = key;
    this.timeoutMs = timeoutMs;
  }
}

export const isRequestTimeout = (error: unknown): boolean =>
  error instanceof RequestTimeoutError
  || (error instanceof Error && error.message.startsWith('Request timeout while loading cache key'));

export const DEFAULT_TIMEOUT_MS = 20_000;

let requestIdCounter = 0;
const inFlight = new Map<string, InFlightEntry<any>>();
const resolved = new Map<string, CacheEntry<any>>();
// Bumped by clearCached: an answer to a request started before the
// invalidation is not stored (it may predate the change that invalidated it).
const generations = new Map<string, number>();
let globalGeneration = 0;

type ResolvedListener = (key: string, value: unknown, startedAt: number) => void;
const resolvedListeners = new Set<ResolvedListener>();

/**
 * Called each time a request stores its answer, also when the caller that
 * started it had already timed out (a late answer that is still useful).
 */
export const onCacheResolved = (listener: ResolvedListener) => {
  resolvedListeners.add(listener);
  return () => {
    resolvedListeners.delete(listener);
  };
};

const generationOf = (key: string) => `${globalGeneration}:${generations.get(key) ?? 0}`;

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, key: string, onTimeout: () => void): Promise<T> => {
  if (timeoutMs <= 0) return promise;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      onTimeout();
      reject(new RequestTimeoutError(key, timeoutMs));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeout) clearTimeout(timeout);
  });
};

// Resolves with the first of the two to succeed; rejects (with the newest
// request's error) only once both have failed.
const firstSuccess = <T>(newest: Promise<T>, older: Promise<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let failures = 0;
    let newestError: unknown;
    const fail = (error: unknown, isNewest: boolean) => {
      if (isNewest) newestError = error;
      failures += 1;
      if (failures === 2) reject(isNewest ? error : newestError);
    };
    newest.then(resolve, error => fail(error, true));
    older.then(resolve, error => fail(error, false));
  });

export const cached = async <T>(
  key: string,
  loader: () => Promise<T>,
  options?: { ttlMs?: number; inFlightTtlMs?: number; timeoutMs?: number }
): Promise<T> => {
  const ttlMs = options?.ttlMs ?? 15_000;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // A request still running after this long is considered stuck.
  const inFlightTtlMs = options?.inFlightTtlMs ?? Math.max(60_000, timeoutMs * 3);
  const now = Date.now();

  const hit = resolved.get(key);
  if (hit && hit.expiresAt > now) return hit.value as T;

  const existing = inFlight.get(key) as InFlightEntry<T> | undefined;
  if (existing && !existing.timedOut && now - existing.startedAt <= inFlightTtlMs) {
    return withTimeout(existing.promise, timeoutMs, key, () => {
      existing.timedOut = true;
    });
  }

  // The request that timed out may still answer: whichever answers first wins.
  const previous = existing?.timedOut ? existing.promise : null;
  const requestId = ++requestIdCounter;
  const startedAt = Date.now();
  const generation = generationOf(key);

  const promise = loader().then(
    value => {
      if (inFlight.get(key)?.requestId === requestId) inFlight.delete(key);
      const current = resolved.get(key);
      const stillValid = generationOf(key) === generation;
      if (stillValid && (!current || current.startedAt <= startedAt)) {
        resolved.set(key, { value, expiresAt: Date.now() + ttlMs, startedAt });
        for (const listener of Array.from(resolvedListeners)) {
          try {
            listener(key, value, startedAt);
          } catch {
            // A listener never breaks the request.
          }
        }
      }
      return value;
    },
    err => {
      if (inFlight.get(key)?.requestId === requestId) inFlight.delete(key);
      throw err;
    }
  );
  // Whoever waits gets the error; a request nobody waits for any more
  // (every caller timed out) must not surface as an unhandled rejection.
  promise.catch(() => undefined);

  const raced = previous ? firstSuccess(promise, previous) : promise;
  raced.catch(() => undefined);
  const entry: InFlightEntry<T> = { promise: raced, startedAt, requestId, timedOut: false };
  inFlight.set(key, entry);
  return withTimeout(raced, timeoutMs, key, () => {
    entry.timedOut = true;
  });
};

export const setCached = <T>(key: string, value: T, options?: { ttlMs?: number }) => {
  const ttlMs = options?.ttlMs ?? 15_000;
  resolved.set(key, { value, expiresAt: Date.now() + ttlMs, startedAt: Date.now() });
};

export const clearCached = (prefix?: string) => {
  if (!prefix) {
    globalGeneration += 1;
    inFlight.clear();
    resolved.clear();
    return;
  }
  const keys = new Set([...Array.from(inFlight.keys()), ...Array.from(resolved.keys())]);
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    inFlight.delete(key);
    resolved.delete(key);
    generations.set(key, (generations.get(key) ?? 0) + 1);
  }
};

/**
 * Waits for the requests running now (pull-to-refresh's spinner), at most
 * `maxWaitMs`: a request stuck on a bad network must not keep the spinner
 * forever. Never rejects.
 */
export const whenRequestsSettle = async (maxWaitMs = DEFAULT_TIMEOUT_MS) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(Array.from(inFlight.values()).map(entry => entry.promise)),
    new Promise<void>(resolve => {
      timer = setTimeout(resolve, maxWaitMs);
    }),
  ]);
  if (timer) clearTimeout(timer);
};
