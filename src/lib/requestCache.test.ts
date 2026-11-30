import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestTimeoutError, cached, clearCached, isRequestTimeout, onCacheResolved, whenRequestsSettle } from './requestCache';

// A promise the test resolves or rejects by hand.
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('requestCache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearCached();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves a fresh answer from memory and dedupes requests in flight', async () => {
    const loader = vi.fn(async () => 'ok');
    const [a, b] = await Promise.all([cached('k:dedupe', loader), cached('k:dedupe', loader)]);
    expect([a, b]).toEqual(['ok', 'ok']);
    await cached('k:dedupe', loader);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('rejects with a RequestTimeoutError after timeoutMs', async () => {
    const slow = deferred<string>();
    const pending = cached('k:timeout', () => slow.promise, { timeoutMs: 1000 });
    const assertion = expect(pending).rejects.toBeInstanceOf(RequestTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    await pending.catch(error => {
      expect(isRequestTimeout(error)).toBe(true);
      expect((error as RequestTimeoutError).key).toBe('k:timeout');
    });
  });

  it('keeps an answer that arrives after the timeout and tells the listeners', async () => {
    const slow = deferred<string>();
    const seen: Array<[string, unknown]> = [];
    const stop = onCacheResolved((key, value) => seen.push([key, value]));
    const loader = vi.fn(() => slow.promise);

    const pending = cached('k:late', loader, { timeoutMs: 1000 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBeInstanceOf(RequestTimeoutError);

    slow.resolve('late');
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([['k:late', 'late']]);
    // Stored: the next call does not ask the network again.
    await expect(cached('k:late', loader)).resolves.toBe('late');
    expect(loader).toHaveBeenCalledTimes(1);
    stop();
  });

  it('after a timeout, a new call starts another request and the first to answer wins', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const loader = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const attempt1 = cached('k:race', loader, { timeoutMs: 1000 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await attempt1).toBeInstanceOf(RequestTimeoutError);

    const attempt2 = cached('k:race', loader, { timeoutMs: 1000 });
    expect(loader).toHaveBeenCalledTimes(2);
    // The slow first request answers before the retry does.
    first.resolve('from-first');
    await expect(attempt2).resolves.toBe('from-first');

    // The retry answering later does not overwrite… unless it is newer: it is.
    second.resolve('from-second');
    await vi.advanceTimersByTimeAsync(0);
    await expect(cached('k:race', loader)).resolves.toBe('from-second');
  });

  it('an older request answering after a newer one does not overwrite it', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const loader = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const attempt1 = cached('k:order', loader, { timeoutMs: 1000 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(1000);
    await attempt1;
    vi.setSystemTime(Date.now() + 10);
    const attempt2 = cached('k:order', loader, { timeoutMs: 1000, ttlMs: 60_000 });
    second.resolve('newer');
    await expect(attempt2).resolves.toBe('newer');
    first.resolve('older');
    await vi.advanceTimersByTimeAsync(0);
    await expect(cached('k:order', loader)).resolves.toBe('newer');
  });

  it('only rejects a raced retry once both requests have failed', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const loader = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const attempt1 = cached('k:both', loader, { timeoutMs: 1000 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(1000);
    await attempt1;

    const attempt2 = cached('k:both', loader, { timeoutMs: 5000 });
    let settled = false;
    attempt2.catch(() => undefined).finally(() => {
      settled = true;
    });
    second.reject(new Error('second down'));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    first.reject(new Error('first down'));
    await expect(attempt2).rejects.toThrow('second down');
  });

  it('drops a late answer to a request started before an invalidation', async () => {
    const slow = deferred<string>();
    const listener = vi.fn();
    const stop = onCacheResolved(listener);
    const pending = cached('k:stale', () => slow.promise, { timeoutMs: 1000 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(1000);
    await pending;

    clearCached('k:stale');
    slow.resolve('before-change');
    await vi.advanceTimersByTimeAsync(0);
    expect(listener).not.toHaveBeenCalled();
    await expect(cached('k:stale', async () => 'after-change')).resolves.toBe('after-change');
    stop();
  });

  it('a request nobody waits for any more never becomes an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const slow = deferred<string>();
    const pending = cached('k:orphan', () => slow.promise, { timeoutMs: 1000 }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    slow.reject(new TypeError('Failed to fetch'));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('whenRequestsSettle gives up on a stuck request after maxWaitMs', async () => {
    const stuck = deferred<string>();
    void cached('k:stuck', () => stuck.promise, { timeoutMs: 0 }).catch(() => undefined);
    let done = false;
    void whenRequestsSettle(2000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});
