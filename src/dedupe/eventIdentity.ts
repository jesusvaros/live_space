// Which published concert a capture is, when its source no longer calls it
// the same.
//
// A venue renames a concert and its page with it: «Haze 2ª fecha» becomes
// «Haze Sold Out - 2ª fecha» at another URL, «Super Indies» becomes «Super
// Indies + Dj Coco», «…Lov3angel» is corrected to «…Loveang3l». The URL and
// the source's id are new, the raw name is another one, and the concert was
// published a second time on the same night.
//
// So the identity of a concert, once its URL and id are unknown, is its venue
// and its start, and the name only has to be compatible:
//   - the same name without status stamps («sold out», «2ª fecha»…);
//   - one name holding every word of the other («JP Harris» and «JP Harris &
//     The Tough Choices»);
//   - or nearly the same letters (a corrected typo).
// Two concerts of one venue at the same minute with unrelated names (two
// rooms, two sessions) stay two, and so do two passes of one show at
// different times: those only match when the names are all but identical.
//
// Pure: the database query lives in dedupeEvent.ts. The same rules, in SQL,
// are public.event_identity_name and the duplicate check of docs/scraping.md.

import { normalizeForMatching, toAsciiFold } from '../normalize/normalizeText.js';
import { splitTitleStatus, TITLE_STATUS_WORDS } from '../normalize/titleStatus.js';
import { stringSimilarity } from '../utils/stringSimilarity.js';

const SPAIN_TIMEZONE = 'Europe/Madrid';

// Accents are folded first, so the stamp words are matched without them.
const STAMP_ANYWHERE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${toAsciiFold(TITLE_STATUS_WORDS)})(?![\\p{L}\\p{N}])`,
  'giu',
);

/**
 * The name two captures of one concert share: no status stamp wherever it
 * stands, no accents, case or punctuation. Never shown; only compared between
 * concerts of the same venue and night. Empty when nothing but stamps is left.
 */
export const eventIdentityName = (name: string | undefined | null): string => {
  const edges = splitTitleStatus(name).title;
  const key = normalizeForMatching(toAsciiFold(edges).replace(STAMP_ANYWHERE, ' '));
  return key || normalizeForMatching(edges);
};

const madridDay = (iso: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: SPAIN_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );

/** Same calendar day in Spain: a 00:30 concert belongs to its own night's day. */
export const sameLocalDay = (left: string, right: string): boolean => madridDay(left) === madridDay(right);

const tokens = (key: string): string[] => key.split(' ').filter(Boolean);

// «Super Indies» inside «Super Indies + Dj Coco». The shorter name must say
// something: a lone number or two letters would sit inside anything.
const containsName = (left: string, right: string): boolean => {
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  if (short.length < 4 || !/[a-z]{3,}/.test(short)) return false;
  const longTokens = new Set(tokens(long));
  return tokens(short).every(token => longTokens.has(token));
};

// Same minute (or a day without a time against that day): a corrected typo.
export const SAME_START_SIMILARITY = 0.82;
// Same day at another time: only what is all but the same name, as before.
export const SAME_DAY_SIMILARITY = 0.94;

export type IdentityCandidate = {
  id: string;
  name: string;
  starts_at: string;
  time_tbc?: boolean | null;
  created_at?: string | null;
};

export type IdentityCapture = {
  name: string;
  startsAt: string;
  timeTbc?: boolean;
};

export type IdentityStrategy = 'venue_starts_at_normalized_name' | 'venue_starts_at_contained_name' | 'fuzzy';

export type IdentityMatch<Candidate> = {
  match: Candidate;
  strategy: IdentityStrategy;
  confidence: number;
};

const STRATEGY_ORDER: IdentityStrategy[] = ['venue_starts_at_normalized_name', 'venue_starts_at_contained_name', 'fuzzy'];

/**
 * The concert of this venue a capture belongs to, among the ones published on
 * its day, or null when it is a concert of its own.
 */
export const matchSameConcert = <Candidate extends IdentityCandidate>(
  capture: IdentityCapture,
  candidates: Candidate[],
): IdentityMatch<Candidate> | null => {
  const key = eventIdentityName(capture.name);
  if (!key) return null;
  const captureTime = new Date(capture.startsAt).getTime();

  let best: IdentityMatch<Candidate> | null = null;
  const better = (found: IdentityMatch<Candidate>) => {
    if (!best) return true;
    const rank = STRATEGY_ORDER.indexOf(found.strategy) - STRATEGY_ORDER.indexOf(best.strategy);
    if (rank !== 0) return rank < 0;
    if (found.confidence !== best.confidence) return found.confidence > best.confidence;
    // Two published twins: the older one is the concert, as in the merge.
    return (found.match.created_at ?? '') < (best.match.created_at ?? '');
  };

  for (const candidate of candidates) {
    if (!sameLocalDay(candidate.starts_at, capture.startsAt)) continue;
    const candidateKey = eventIdentityName(candidate.name);
    if (!candidateKey) continue;
    const sameStart =
      new Date(candidate.starts_at).getTime() === captureTime || Boolean(candidate.time_tbc) || Boolean(capture.timeTbc);
    const score = stringSimilarity(candidateKey, key);

    let found: IdentityMatch<Candidate> | null = null;
    if (sameStart && candidateKey === key) {
      found = { match: candidate, strategy: 'venue_starts_at_normalized_name', confidence: 0.98 };
    } else if (sameStart && containsName(candidateKey, key)) {
      found = { match: candidate, strategy: 'venue_starts_at_contained_name', confidence: 0.96 };
    } else if (score >= (sameStart ? SAME_START_SIMILARITY : SAME_DAY_SIMILARITY)) {
      found = { match: candidate, strategy: 'fuzzy', confidence: score };
    }
    if (found && better(found)) best = found;
  }
  return best;
};
