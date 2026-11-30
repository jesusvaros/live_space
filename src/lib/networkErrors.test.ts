import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isTransientNetworkError,
  queryNameOf,
  reportSlowRequest,
  resetSlowRequestReportsForTests,
  setSlowRequestReporter,
} from './networkErrors';
import { RequestTimeoutError } from './requestCache';

describe('isTransientNetworkError', () => {
  it('counts timeouts, dropped connections and server hiccups', () => {
    expect(isTransientNetworkError(new RequestTimeoutError('k', 1000))).toBe(true);
    expect(isTransientNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransientNetworkError(new TypeError('Load failed'))).toBe(true);
    expect(isTransientNetworkError({ message: 'TypeError: Failed to fetch', code: '' })).toBe(true);
    expect(isTransientNetworkError({ message: 'Bad gateway', status: 502 })).toBe(true);
    expect(isTransientNetworkError({ message: 'canceling statement due to statement timeout', code: '57014' })).toBe(true);
  });

  it('counts a fetch cancelled by its AbortController, whatever the WebView calls it', () => {
    expect(isTransientNetworkError(new DOMException('The user aborted a request.', 'AbortError'))).toBe(true);
    expect(isTransientNetworkError(new DOMException('signal is aborted without reason', 'AbortError'))).toBe(true);
    expect(isTransientNetworkError(new DOMException('', 'AbortError'))).toBe(true);
    expect(isTransientNetworkError(new DOMException('The quota has been exceeded.', 'QuotaExceededError'))).toBe(false);
  });

  it('leaves real failures alone', () => {
    expect(isTransientNetworkError(new Error('offline'))).toBe(false);
    expect(isTransientNetworkError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
    expect(isTransientNetworkError({ message: 'permission denied', code: '42501', status: 403 })).toBe(false);
    expect(isTransientNetworkError(null)).toBe(false);
  });
});

describe('queryNameOf', () => {
  it('keeps the name of the query and drops ids, dates and search text', () => {
    expect(queryNameOf('["agenda:history","11914bf3-2f9f-4cfd-81f9-6d436da10f27"]')).toBe('agenda:history');
    expect(queryNameOf('["discover:artists:suggested:v2","no_location"]')).toBe('discover:artists:suggested:v2');
    expect(queryNameOf('discover:artist_stats:2026-11-27T23:00:00.000Z:2026-12-19T22:59:59.999Z:37.3699,-5.9576')).toBe(
      'discover:artist_stats',
    );
    expect(queryNameOf('discover:artists:search:frisbi:20')).toBe('discover:artists');
    expect(queryNameOf('artists:by_ids:abc,def')).toBe('artists:by_ids');
    expect(queryNameOf('???')).toBe('unknown');
  });
});

describe('reportSlowRequest', () => {
  const reporter = vi.fn();
  beforeEach(() => {
    resetSlowRequestReportsForTests();
    setSlowRequestReporter(reporter);
  });
  afterEach(() => {
    setSlowRequestReporter(null);
    reporter.mockReset();
  });

  it('reports once per query and kind, naming the key that timed out', () => {
    const nested = new RequestTimeoutError('discover:artist_stats:2026-11-27:-', 15_000);
    reportSlowRequest('["discover:artists:suggested:v2","no_location"]', nested, 2);
    reportSlowRequest('["discover:artists:suggested:v2","no_location"]', nested, 2);
    reportSlowRequest('["home:going","u1"]', new TypeError('Failed to fetch'), 3);
    expect(reporter).toHaveBeenCalledTimes(2);
    expect(reporter).toHaveBeenNthCalledWith(1, expect.objectContaining({ query: 'discover:artist_stats', kind: 'timeout', attempts: 2 }));
    expect(reporter).toHaveBeenNthCalledWith(2, expect.objectContaining({ query: 'home:going', kind: 'network', attempts: 3 }));
  });
});
