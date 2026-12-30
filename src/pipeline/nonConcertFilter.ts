import { parseDateTextToIso } from '../normalize/normalizeEvent.js';
import type { RawScrapedEvent } from '../types/scrape.js';

// What a venue's calendar lists that is not a concert. Every parser's output
// and every publishing decision goes through here, so one rule covers all the
// sources. Only the title decides, and only unmistakable wording: a venue's
// description mentions "reservas" or "eventos privados" under real concerts.
//
// Seen in production: Café La Palma listed «Celebra tu evento en Café La
// Palma» (its private hire ad) as an all-day event on every day of the year,
// plus the month's poster («Diciembre 2026») and an exhibition.

export type NonConcertReason =
  | 'private-hire-ad'
  | 'voucher'
  | 'agenda-placeholder'
  | 'venue-closed'
  | 'sports'
  | 'comedy'
  | 'screening'
  | 'exhibition';

const MONTH = '(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep?tiembre|octubre|noviembre|diciembre)';

const RULES: Array<[NonConcertReason, RegExp]> = [
  [
    'private-hire-ad',
    /\bcelebra (?:aqu[ií] )?tu (?:evento|fiesta|cumplea[ñn]os|boda)\b|\balquil(?:er|a) (?:de |tu )?(?:la )?(?:sala|espacio|local)\b|\b(?:evento|fiesta|celebraci[oó]n)e?s? privad[oa]s?\b|\breserva (?:tu|la) (?:mesa|sala|evento|fiesta|cumplea[ñn]os)\b|\bsala disponible\b/i,
  ],
  ['voucher', /\b(?:tarjetas?|bonos?|cheques?) (?:de )?regalo\b|\bgift ?cards?\b/i],
  // «Diciembre 2026», «Programación de enero»: the month's poster. A bare
  // month is left alone: Abril and Julio are artists.
  [
    'agenda-placeholder',
    new RegExp(
      `^(?:${MONTH} (?:de )?20\\d{2}|(?:programaci[oó]n|agenda|cartel|conciertos)(?: de(?:l mes de)?)? ${MONTH}(?: (?:de )?20\\d{2})?)$`,
      'i',
    ),
  ],
  // «Cerrado por derribo» is a Sabina tribute band.
  ['venue-closed', /^(?:sala )?(?:cerrad[oa]|closed)$|\bcerrad[oa] por (?:vacaciones|descanso|reformas?|obras)\b/i],
  ['sports', /\bliga endesa\b|\bjornada \d+\b|\beuroliga\b|\bbaloncesto\b/i],
  // «The Divine Comedy» is a band.
  ['comedy', /\(comedia\)|\bstand[- ]?up\b|\bmon[oó]logos?\b|\bnoche de comedia\b|(?<!\bdivine )\bcomedy\b/i],
  ['screening', /\bcineclub\b/i],
  ['exhibition', /^expo(?:sici[oó]n)?\b[\s:.-]/i],
];

const clean = (title: string | null | undefined): string => (title || '').replace(/\s+/g, ' ').trim();

/** Why a title is not a concert, or null when nothing says so. */
export const nonConcertReason = (title: string | null | undefined): NonConcertReason | null => {
  const text = clean(title);
  if (!text) return null;
  return RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
};

export const isNonConcertTitle = (title: string | null | undefined): boolean => nonConcertReason(title) !== null;

/**
 * One title on this many days in a row is the venue's own filler (an ad, an
 * exhibition, «abierto todos los días»), not an artist: the longest residency
 * a parser emits is two weeks (Café Central).
 */
export const DAILY_FILLER_RUN = 15;

const DAY_MS = 86_400_000;

const madridDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const dayNumber = (event: RawScrapedEvent, now: Date): number | null => {
  const iso = event.startsAt || parseDateTextToIso(event.dateText, now);
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return Math.round(new Date(`${madridDayFormat.format(date)}T00:00:00Z`).getTime() / DAY_MS);
};

const titleKey = (title: string | undefined): string =>
  clean(title)
    .toLocaleLowerCase('es-ES')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** The titles (as `titleKey`) listed on DAILY_FILLER_RUN consecutive days or more. */
export const dailyFillerTitles = (events: RawScrapedEvent[], now = new Date()): Set<string> => {
  const daysByTitle = new Map<string, Set<number>>();
  for (const event of events) {
    const key = titleKey(event.title);
    const day = dayNumber(event, now);
    if (!key || day === null) continue;
    daysByTitle.set(key, (daysByTitle.get(key) ?? new Set<number>()).add(day));
  }

  const fillers = new Set<string>();
  for (const [key, days] of daysByTitle) {
    if (days.size < DAILY_FILLER_RUN) continue;
    const sorted = [...days].sort((left, right) => left - right);
    let run = 1;
    for (let index = 1; index < sorted.length && run < DAILY_FILLER_RUN; index += 1) {
      run = sorted[index] === sorted[index - 1] + 1 ? run + 1 : 1;
    }
    if (run >= DAILY_FILLER_RUN) fillers.add(key);
  }
  return fillers;
};

export type NonConcertDrop = { title: string; reason: NonConcertReason | 'daily-filler'; count: number };

/** A source's capture without what is not a concert, and what was dropped. */
export const dropNonConcerts = (
  events: RawScrapedEvent[],
  now = new Date(),
): { kept: RawScrapedEvent[]; dropped: NonConcertDrop[] } => {
  const fillers = dailyFillerTitles(events, now);
  const dropped = new Map<string, NonConcertDrop>();
  const kept = events.filter((event) => {
    const reason = nonConcertReason(event.title) ?? (fillers.has(titleKey(event.title)) ? 'daily-filler' : null);
    if (!reason) return true;
    const key = `${reason}:${titleKey(event.title)}`;
    const entry = dropped.get(key) ?? { title: clean(event.title), reason, count: 0 };
    entry.count += 1;
    dropped.set(key, entry);
    return false;
  });
  return { kept, dropped: [...dropped.values()] };
};
