import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchQuery, getQuerySnapshot, retryDelay, serializeQueryKey, subscribeQuery } from './queryClient';
import { RequestTimeoutError, clearCached } from './requestCache';
import { resetSlowRequestReportsForTests, setSlowRequestReporter } from './networkErrors';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('fetchQuery on a slow network', () => {
  const reporter = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    clearCached();
    resetSlowRequestReportsForTests();
    setSlowRequestReporter(reporter);
  });

  afterEach(() => {
    setSlowRequestReporter(null);
    reporter.mockReset();
    vi.useRealTimers();
  });

  it('backs off 1 s, 3 s, 9 s…', () => {
    expect([1, 2, 3].map(attempt => retryDelay(attempt))).toEqual([1000, 3000, 9000]);
    expect(retryDelay(2, 500)).toBe(1500);
  });

  it('retries a dropped connection with backoff and succeeds', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(['ok']);
    const pending = fetchQuery(['q:retry'], loader);
    await vi.advanceTimersByTimeAsync(999);
    expect(loader).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(loader).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toEqual(['ok']);
    expect(loader).toHaveBeenCalledTimes(3);
    expect(reporter).not.toHaveBeenCalled();
  });

  it('does not retry a real error and does not report it as slow', async () => {
    const loader = vi.fn().mockRejectedValue({ message: 'permission denied', code: '42501' });
    await expect(fetchQuery(['q:real'], loader)).rejects.toMatchObject({ code: '42501' });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(reporter).not.toHaveBeenCalled();
    expect(getQuerySnapshot(serializeQueryKey(['q:real'])).status).toBe('error');
  });

  it('gives up after a timeout and its retry, reports network_slow, then shows the late answer', async () => {
    const slow = deferred<string[]>();
    const retry = deferred<string[]>();
    const loader = vi.fn().mockReturnValueOnce(slow.promise).mockReturnValueOnce(retry.promise);
    const key = serializeQueryKey(['q:late']);
    const updates = vi.fn();
    const stop = subscribeQuery(key, updates);

    const pending = fetchQuery(['q:late'], loader, { timeoutMs: 1000 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(1000); // attempt 1 times out
    await vi.advanceTimersByTimeAsync(1000); // backoff
    expect(loader).toHaveBeenCalledTimes(2); // the retry runs alongside the slow request
    await vi.advanceTimersByTimeAsync(1000); // attempt 2 times out: give up
    expect(await pending).toBeInstanceOf(RequestTimeoutError);
    expect(getQuerySnapshot(key)).toMatchObject({ status: 'error', data: undefined });
    expect(reporter).toHaveBeenCalledWith(expect.objectContaining({ query: 'q:late', kind: 'timeout', attempts: 2 }));

    // The very first request answers at last: the screen gets it.
    slow.resolve(['late']);
    await vi.advanceTimersByTimeAsync(0);
    expect(getQuerySnapshot(key)).toMatchObject({ status: 'success', data: ['late'], error: null });
    expect(updates).toHaveBeenCalled();
    stop();
  });

  it('keeps what is on screen when the refresh times out (stale-while-revalidate)', async () => {
    await fetchQuery(['q:swr'], async () => ['old'], { ttlMs: 0 });
    const never = new Promise<string[]>(() => undefined);
    const pending = fetchQuery(['q:swr'], () => never, { timeoutMs: 1000, retries: 0 }).catch(error => error);
    expect(getQuerySnapshot(serializeQueryKey(['q:swr']))).toMatchObject({ status: 'success', data: ['old'] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBeInstanceOf(RequestTimeoutError);
    const snapshot = getQuerySnapshot(serializeQueryKey(['q:swr']));
    expect(snapshot).toMatchObject({ status: 'success', data: ['old'] });
    expect(snapshot.error).toBeInstanceOf(RequestTimeoutError);
  });

  it('stops retrying while the device is offline', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const loader = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchQuery(['q:offline'], loader)).rejects.toThrow('Failed to fetch');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(expect.objectContaining({ kind: 'network', online: false }));
    onLine.mockRestore();
  });
});
