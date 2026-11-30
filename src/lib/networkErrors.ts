import { RequestTimeoutError, isRequestTimeout } from './requestCache';

// What counts as "the network was slow or down" (worth retrying, not worth an
// `error` event) versus a real failure (a bad query, a permission, a bug).

const NETWORK_MESSAGE = /failed to fetch|networkerror|network request failed|load failed|network connection was lost|internet connection appears to be offline|err_network|err_internet_disconnected|fetch failed|aborterror|signal is aborted|operation was aborted|user aborted a request/i;

/** A timeout, a dropped connection or a 5xx/gateway answer: try again later. */
export const isTransientNetworkError = (error: unknown): boolean => {
  if (isRequestTimeout(error)) return true;
  if (error instanceof TypeError && NETWORK_MESSAGE.test(error.message)) return true;
  if (!error || typeof error !== 'object') return false;
  const { message, status, code, name } = error as { message?: unknown; status?: unknown; code?: unknown; name?: unknown };
  // A fetch cancelled by its AbortController (the 60 s safety net in
  // supabaseClient, a screen left behind): the DOMException's message varies
  // by WebView («The user aborted a request.», «signal is aborted without
  // reason»…), its name does not.
  if (name === 'AbortError') return true;
  if (typeof status === 'number' && (status === 0 || status === 408 || status >= 500)) return true;
  // supabase-js wraps a failed fetch as { message: 'TypeError: Failed to fetch', code: '' }.
  if (typeof message === 'string' && NETWORK_MESSAGE.test(message)) return true;
  // Postgres statement_timeout: the server was slow, the query is fine.
  return code === '57014';
};

export type SlowRequestKind = 'timeout' | 'network';

export const slowRequestKind = (error: unknown): SlowRequestKind =>
  isRequestTimeout(error) ? 'timeout' : 'network';

const NAME_SEGMENT = /^[a-z][a-z0-9_-]{0,39}$/;

/**
 * The query a key belongs to, without its variable parts (ids, dates, search
 * text): `["agenda:history","<uuid>"]` → `agenda:history`,
 * `discover:artist_stats:2026-…` → `discover:artist_stats`. String keys keep at
 * most two segments so a lowercase search term never leaks.
 */
export const queryNameOf = (key: string): string => {
  let head = key;
  if (key.startsWith('[')) {
    try {
      const parsed = JSON.parse(key) as unknown;
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') head = parsed[0];
    } catch {
      head = key.slice(1);
    }
    const segments = head.split(':').filter(segment => NAME_SEGMENT.test(segment));
    return segments.slice(0, 4).join(':') || 'unknown';
  }
  const segments: string[] = [];
  for (const segment of head.split(':')) {
    if (!NAME_SEGMENT.test(segment) || segments.length === 2) break;
    segments.push(segment);
  }
  return segments.join(':') || 'unknown';
};

export type SlowRequestReport = {
  query: string;
  kind: SlowRequestKind;
  attempts: number;
  online: boolean;
};

type Reporter = (report: SlowRequestReport) => void;
let reporter: Reporter | null = null;
// One report per query and kind per launch: a bad connection makes every
// screen time out, and that is one fact, not dozens.
const reported = new Set<string>();

/** Analytics plugs in here (startAnalytics); lib code does not import it. */
export const setSlowRequestReporter = (next: Reporter | null) => {
  reporter = next;
};

export const reportSlowRequest = (key: string, error: unknown, attempts: number) => {
  const query = queryNameOf(error instanceof RequestTimeoutError ? error.key : key);
  const kind = slowRequestKind(error);
  const dedupe = `${kind}:${query}`;
  if (reported.has(dedupe)) return;
  reported.add(dedupe);
  try {
    reporter?.({
      query,
      kind,
      attempts,
      online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    });
  } catch {
    // Reporting never breaks the app.
  }
};

export const resetSlowRequestReportsForTests = () => {
  reported.clear();
};
