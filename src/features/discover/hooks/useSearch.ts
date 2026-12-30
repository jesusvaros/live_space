import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MIN_SEARCH_LENGTH,
  SearchHit,
  SearchKind,
  cleanSearchQuery,
  createLatest,
  searchAll,
} from '../services/discoverSearch.service';

type Settled = {
  query: string;
  kind: SearchKind | null;
  hits: SearchHit[];
  failed: boolean;
};

/**
 * The search box's results. `query` is already debounced by the screen.
 * While the next answer is on its way the last one stays on screen (no
 * skeleton between letters), and «Todo»'s hits of a kind stand in when you
 * open that kind's tab. Answers that arrive out of order are dropped.
 */
export const useSearch = (query: string, kind: SearchKind | null) => {
  const clean = cleanSearchQuery(query);
  const active = clean.length >= MIN_SEARCH_LENGTH;
  const [settled, setSettled] = useState<Settled | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(createLatest()).current;

  useEffect(() => {
    if (!active) {
      latest.cancel();
      return;
    }
    void latest.run(() => searchAll(query, kind)).then(outcome => {
      if (outcome.stale) return;
      setSettled({ query: clean, kind, hits: outcome.ok ? outcome.value : [], failed: !outcome.ok });
    });
    // `query` only changes what is sent when `clean` changes.
  }, [active, clean, kind, attempt, latest]);

  useEffect(() => () => latest.cancel(), [latest]);

  const current = active && settled?.query === clean && settled.kind === kind ? settled : null;
  // An earlier answer that still makes sense under the box: the same kind,
  // or «Todo» (it holds a few of every kind).
  const standIn = active && !current && settled && !settled.failed && (settled.kind === null || settled.kind === kind) ? settled : null;
  const shown = current ?? standIn;

  const hits = useMemo(
    () => (shown ? (kind ? shown.hits.filter(hit => hit.kind === kind) : shown.hits) : []),
    [shown, kind],
  );

  const retry = useCallback(() => setAttempt(value => value + 1), []);

  return {
    /** There is something to search for. */
    active,
    /** The cleaned text the results answer to. */
    query: clean,
    hits,
    /** Nothing to show yet for this text. */
    loading: active && !current && hits.length === 0,
    /** Older results on screen while the new ones arrive. */
    refreshing: active && !current && hits.length > 0,
    failed: !!current?.failed,
    retry,
  };
};

/** How many «Quizá quisiste decir» rows. */
export const NEAR_MATCH_LIMIT = 3;

/**
 * A kind's tab came back empty: what «Todo» finds for the same text in the
 * other kinds, best first («Quizá quisiste decir»). It is the request «Todo»
 * makes, so coming from that tab it is answered from memory; nothing is asked
 * while `enabled` is false.
 */
export const useNearMatches = (query: string, kind: SearchKind | null, enabled: boolean): SearchHit[] => {
  const clean = cleanSearchQuery(query);
  const wanted = enabled && kind !== null && clean.length >= MIN_SEARCH_LENGTH;
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] } | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    searchAll(query, null)
      .then(hits => {
        if (current) setFound({ query: clean, hits });
      })
      // No network: the empty state simply has no near matches.
      .catch(() => undefined);
    return () => {
      current = false;
    };
    // `query` only changes what is sent when `clean` changes.
  }, [wanted, clean]);

  return useMemo(
    () =>
      wanted && found?.query === clean
        ? found.hits
            .filter(hit => hit.kind !== kind)
            .sort((a, b) => b.score - a.score)
            .slice(0, NEAR_MATCH_LIMIT)
        : [],
    [wanted, found, clean, kind],
  );
};
