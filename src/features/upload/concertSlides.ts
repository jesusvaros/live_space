import type { DetectionReason } from '../../lib/concertDetection';
import { distanceToConcert } from '../../lib/songAssignment';

// The concerts the upload screen offers in its slider, best guess first. Pure:
// it only orders what the screen already has (the concerts that fit the media,
// lib/concertDetection.ts; the user's «Voy»/«Fui»; the concerts of their city
// around that time). The city is the one they chose in the app, never a GPS fix.

const HOUR_MS = 60 * 60 * 1000;

/** A plan this close to the media (or to now) is taken as the concert. */
export const PLAN_SURE_MS = 6 * HOUR_MS;
/** Plans up to here are offered, to confirm with a tap. */
export const PLAN_WINDOW_MS = 24 * HOUR_MS;
/** Concerts of the user's city up to here from the media (or from now). */
export const CITY_WINDOW_MS = 12 * HOUR_MS;
/** With no media: «estás» while the reference is this close to now. */
export const NOW_WINDOW_MS = 6 * HOUR_MS;
export const SLIDE_LIMIT = 10;

/**
 * Why a concert is in the slider: it fits the media (how), the user picked it
 * (search, QR, the concert page), it is in their plans, it is on right now in
 * their city, it is in their city that day, or it matches what they typed.
 */
export type SlideWhy = DetectionReason | 'chosen' | 'plan' | 'live' | 'city' | 'search';

export type ConcertSlide<T> = {
  event: T;
  why: SlideWhy;
  /** Good enough to go selected without a tap; the rest wait for one. */
  sure: boolean;
};

type SlideEvent = { id: string; starts_at: string; ends_at?: string | null };

export const isDetectionReason = (why: SlideWhy): why is DetectionReason =>
  why === 'time' || why === 'time-place' || why === 'place';

/** The moment the media is from: the middle capture time, or now without media. */
export const referenceTime = (captures: (Date | null)[], now = Date.now()) => {
  const times = captures.flatMap(date => (date ? [date.getTime()] : [])).sort((left, right) => left - right);
  return times.length ? times[Math.floor((times.length - 1) / 2)] : now;
};

export const buildConcertSlides = <T extends SlideEvent>(input: {
  /** Picked by hand: always first. */
  pinned: T | null;
  /** Concerts that fit the media, best first. */
  matches: { event: T; reason: DetectionReason }[];
  /** Concerts in the time window, every city. */
  candidates: T[];
  /** Concerts the user marked «Voy» or «Fui». */
  planIds: ReadonlySet<string>;
  isLocal: (event: T) => boolean;
  reference: number;
  limit?: number;
}): ConcertSlide<T>[] => {
  const { pinned, matches, candidates, planIds, isLocal, reference, limit = SLIDE_LIMIT } = input;
  const at = new Date(reference);
  const slides: ConcertSlide<T>[] = [];
  const seen = new Set<string>();
  const add = (event: T, why: SlideWhy, sure: boolean) => {
    if (seen.has(event.id)) return;
    seen.add(event.id);
    slides.push({ event, why, sure });
  };

  if (pinned) add(pinned, 'chosen', true);
  for (const match of matches) add(match.event, match.reason, true);

  const away = candidates
    .map(event => ({ event, distance: distanceToConcert(at, event.starts_at, event.ends_at ?? null) }))
    .sort((left, right) => left.distance - right.distance || left.event.starts_at.localeCompare(right.event.starts_at));

  for (const { event, distance } of away) {
    if (planIds.has(event.id) && distance <= PLAN_WINDOW_MS) add(event, 'plan', distance <= PLAN_SURE_MS);
  }
  for (const { event, distance } of away) {
    if (distance <= CITY_WINDOW_MS && isLocal(event)) add(event, distance === 0 ? 'live' : 'city', false);
  }
  return slides.slice(0, limit);
};

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** What the user typed, against the concerts in the window: their city first, newest first. */
export const searchConcertSlides = <T extends SlideEvent>(input: {
  candidates: T[];
  query: string;
  textOf: (event: T) => (string | null | undefined)[];
  isLocal: (event: T) => boolean;
  limit?: number;
}): ConcertSlide<T>[] => {
  const { candidates, textOf, isLocal, limit = SLIDE_LIMIT } = input;
  const words = fold(input.query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return candidates
    .filter(event => {
      const text = fold(textOf(event).filter(Boolean).join(' '));
      return words.every(word => text.includes(word));
    })
    .sort((left, right) => Number(isLocal(right)) - Number(isLocal(left)) || right.starts_at.localeCompare(left.starts_at))
    .slice(0, limit)
    .map(event => ({ event, why: 'search' as const, sure: false }));
};
