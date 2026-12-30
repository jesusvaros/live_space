import type { EventListItem } from '../events/types';
import { getPrimaryArtistName } from '../events/utils';

// «Habéis coincidido en 4 conciertos» on someone's profile: the concerts you
// were both at and the ones you are both going to. Pure: the rows come from
// shared_concerts() (shared.service.ts).

export type SharedConcerts = {
  /** Already started, the most recent first. */
  past: EventListItem[];
  /** Still to come, the soonest first. */
  upcoming: EventListItem[];
};

export const EMPTY_SHARED: SharedConcerts = { past: [], upcoming: [] };

export const splitShared = (events: EventListItem[], now: Date = new Date()): SharedConcerts => {
  const dated = events.filter(event => event?.id && Number.isFinite(Date.parse(event.starts_at)));
  const byDate = (left: EventListItem, right: EventListItem) => left.starts_at.localeCompare(right.starts_at);
  return {
    past: dated.filter(event => Date.parse(event.starts_at) <= now.getTime()).sort((left, right) => byDate(right, left)),
    upcoming: dated.filter(event => Date.parse(event.starts_at) > now.getTime()).sort(byDate),
  };
};

/** «Habéis coincidido en Morat» / «…en 4 conciertos». */
export const pastLabel = (past: EventListItem[]) =>
  past.length === 1 ? `Habéis coincidido en ${getPrimaryArtistName(past[0])}` : `Habéis coincidido en ${past.length} conciertos`;

/** «Vais a coincidir en Morat» / «…en 2 conciertos». */
export const upcomingLabel = (upcoming: EventListItem[]) =>
  upcoming.length === 1
    ? `Vais a coincidir en ${getPrimaryArtistName(upcoming[0])}`
    : `Vais a coincidir en ${upcoming.length} conciertos`;

/** «Morat, Rels B y 2 más»: who played, each name once. */
export const namesPreview = (events: EventListItem[], max = 2) => {
  const names = [...new Set(events.map(getPrimaryArtistName))];
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} y ${names.length - max} más`;
};

/** «12 nov 2026 · La Riviera» for a row of the list. */
export const concertLine = (event: EventListItem) => {
  const day = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Madrid' })
    .format(new Date(event.starts_at))
    .replace(/\./g, '');
  const venue = event.venue_place?.name;
  return venue ? `${day} · ${venue}` : day;
};
