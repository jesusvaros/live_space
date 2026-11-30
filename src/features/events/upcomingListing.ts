import type { EventListItem } from './types';
import { sameCity } from '../agenda/agendaPrefs';

// «Próximos conciertos» of Inicio: the city's concerts in order from now,
// grouped under a short date header (Hoy, Mañana, «Vie 5 dic»), shown a batch
// at a time over the 30 days Inicio already downloaded. Pure functions so the
// order, the groups and the quick filters are tested without rendering.

/** Without an end time, a concert stays listed this long after it starts. */
export const STILL_ON_MS = 4 * 60 * 60 * 1000;

/** Concerts shown at first, and added by each «Ver más». */
export const UPCOMING_BATCH = 15;

export type UpcomingFilter = 'all' | 'today' | 'weekend' | 'week';

export const UPCOMING_FILTERS: { key: UpcomingFilter; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'today', label: 'Hoy' },
  { key: 'weekend', label: 'Este finde' },
  { key: 'week', label: 'Esta semana' },
];

export const eventCity = (event: EventListItem) => (event.city || event.venue_place?.city || '').trim();

const startOfDay = (date: Date) => {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
};

const addDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

const startMs = (event: EventListItem) => new Date(event.starts_at).getTime();

/** Not over yet: until it ends, or a few hours after it starts when no end is known. */
export const isStillOn = (event: EventListItem, now: Date) => {
  const start = startMs(event);
  if (Number.isNaN(start)) return false;
  const end = event.ends_at ? new Date(event.ends_at).getTime() : Number.NaN;
  const until = Number.isNaN(end) || end < start ? start + STILL_ON_MS : end;
  return until > now.getTime();
};

/** The chosen city's concerts that are not over, earliest first. */
export const upcomingInCity = (events: EventListItem[], city: string, now: Date) =>
  events
    .filter(event => sameCity(eventCity(event), city) && isStillOn(event, now))
    .sort((a, b) => startMs(a) - startMs(b) || a.id.localeCompare(b.id));

/** [from, to) of each quick filter; `null` for «Todos». */
export const filterRange = (filter: UpcomingFilter, now: Date): [Date, Date] | null => {
  const today = startOfDay(now);
  if (filter === 'today') return [new Date(0), addDays(today, 1)];
  if (filter === 'week') return [new Date(0), addDays(today, 7)];
  if (filter === 'weekend') {
    // Friday to Sunday: this one while it lasts, else the coming one.
    const weekday = today.getDay(); // 0 Sunday … 6 Saturday
    const toFriday = weekday === 0 ? -2 : weekday === 6 ? -1 : 5 - weekday;
    const friday = addDays(today, toFriday);
    return [friday, addDays(friday, 3)];
  }
  return null;
};

/** The list narrowed to a quick filter (the list holds only concerts not over). */
export const applyFilter = (events: EventListItem[], filter: UpcomingFilter, now: Date) => {
  const range = filterRange(filter, now);
  if (!range) return events;
  const [from, to] = range.map(date => date.getTime());
  return events.filter(event => startMs(event) >= from && startMs(event) < to);
};

const dateFormat = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });

/** «Hoy», «Mañana», else «Vie 5 dic». */
export const dayHeader = (day: Date, now: Date) => {
  const diff = Math.round((startOfDay(day).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff <= 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  const text = dateFormat
    .formatToParts(day)
    .filter(part => part.type !== 'literal')
    .map(part => part.value.replace('.', ''))
    .join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export type UpcomingDay = { key: string; label: string; events: EventListItem[] };

/**
 * Consecutive concerts of the same day under one header. Concerts that
 * started before midnight and are still on go under «Hoy».
 */
export const groupByDay = (events: EventListItem[], now: Date): UpcomingDay[] => {
  const today = startOfDay(now).getTime();
  const groups: UpcomingDay[] = [];
  for (const event of events) {
    const day = new Date(Math.max(startOfDay(new Date(event.starts_at)).getTime(), today));
    const key = `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
    const last = groups[groups.length - 1];
    if (last?.key === key) last.events.push(event);
    else groups.push({ key, label: dayHeader(day, now), events: [event] });
  }
  return groups;
};
