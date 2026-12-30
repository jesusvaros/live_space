import type { EventListItem } from './types';
import { eventCity, sameCity } from '../agenda/agendaPrefs';

// «Próximos conciertos» of Inicio: the city's concerts in order from now,
// grouped by week (Monday to Sunday) over the 30 days Inicio already
// downloaded: «Esta semana», «La semana que viene», then «8–14 dic». Each row
// carries its own day («VIE 5»), so a week reads as one dense list. Dates are
// Spanish calendar days (Europe/Madrid), whatever the device's zone. Pure
// functions so the order and the weeks are tested without rendering.

/** Without an end time, a concert stays listed this long after it starts. */
export const STILL_ON_MS = 4 * 60 * 60 * 1000;

/** A week longer than this shows that many rows and a «Ver más». */
export const WEEK_CAP = 10;

export const LISTING_TIME_ZONE = 'Europe/Madrid';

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

// --- Calendar days in Madrid -------------------------------------------------

const DAY_MS = 86_400_000;

const partsFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: LISTING_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The Madrid calendar day of an instant, as a day count (UTC midnights since 1970). */
export const madridDay = (date: Date) => {
  const parts = Object.fromEntries(partsFormat.formatToParts(date).map(part => [part.type, part.value]));
  return Math.round(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY_MS);
};

/** 0 Monday … 6 Sunday. 1 Jan 1970 (day 0) was a Thursday. */
const weekdayIndex = (day: number) => (((day + 3) % 7) + 7) % 7;

/** The Monday of a day's week. */
export const mondayOf = (day: number) => day - weekdayIndex(day);

const dayDate = (day: number) => new Date(day * DAY_MS);

const utcFormat = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-ES', { ...options, timeZone: 'UTC' });
const monthFormat = utcFormat({ month: 'short' });
const weekdayFormat = utcFormat({ weekday: 'short' });
const longDateFormat = utcFormat({ weekday: 'long', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: LISTING_TIME_ZONE });

const month = (day: number) => monthFormat.format(dayDate(day)).replace('.', '');
const dayOfMonth = (day: number) => dayDate(day).getUTCDate();

/** «8–14 dic», or «28 dic–3 ene» across months. */
export const weekRange = (monday: number) => {
  const sunday = monday + 6;
  return month(monday) === month(sunday)
    ? `${dayOfMonth(monday)}–${dayOfMonth(sunday)} ${month(sunday)}`
    : `${dayOfMonth(monday)} ${month(monday)}–${dayOfMonth(sunday)} ${month(sunday)}`;
};

/** The square date block of a row: «VIE» over «5», or «HOY» for today. */
export const dateBlock = (event: EventListItem, now: Date) => {
  const today = madridDay(now);
  const day = Math.max(madridDay(new Date(event.starts_at)), today);
  return {
    weekday: day === today ? 'HOY' : weekdayFormat.format(dayDate(day)).replace('.', '').toUpperCase(),
    day: dayOfMonth(day),
    /** The full date, for screen readers. */
    label: day === today ? 'Hoy' : longDateFormat.format(dayDate(day)),
  };
};

/** «21:30», in Madrid time like the date block. */
export const timeLabel = (iso: string) => timeFormat.format(new Date(iso));

/** What a concert shows in place of a time its source has not announced. */
export const TIME_TBC_LABEL = 'Hora por confirmar';

/**
 * A row's time: «21:30», or «Ahora» once the concert has started and is still
 * on. A concert without a time (`time_tbc`, anchored at 20:00) never claims
 * either: it says so.
 */
export const startLabel = (event: EventListItem, now: Date) =>
  event.time_tbc
    ? TIME_TBC_LABEL
    : startMs(event) <= now.getTime() && isStillOn(event, now)
      ? 'Ahora'
      : timeLabel(event.starts_at);

// --- Weeks -------------------------------------------------------------------

export type UpcomingWeek = {
  /** The week's Monday (`2026-12-07`): stable across renders. */
  key: string;
  /** Header: «Esta semana», «La semana que viene», else «8–14 dic». */
  label: string;
  /** Week chip: «Esta semana», «La que viene», else «8–14 dic». */
  chip: string;
  /** «30 nov–6 dic»: shown beside the relative labels. */
  range: string;
  events: EventListItem[];
};

const isoDay = (day: number) => dayDate(day).toISOString().slice(0, 10);

/**
 * Consecutive concerts of the same Monday-to-Sunday week (Madrid days) under
 * one header. Concerts that started on an earlier day and are still on count
 * as today, so they stay in «Esta semana».
 */
export const groupByWeek = (events: EventListItem[], now: Date): UpcomingWeek[] => {
  const today = madridDay(now);
  const thisMonday = mondayOf(today);
  const weeks: UpcomingWeek[] = [];
  for (const event of events) {
    const monday = mondayOf(Math.max(madridDay(new Date(event.starts_at)), today));
    const key = isoDay(monday);
    const last = weeks[weeks.length - 1];
    if (last?.key === key) {
      last.events.push(event);
      continue;
    }
    const ahead = Math.round((monday - thisMonday) / 7);
    const range = weekRange(monday);
    weeks.push({
      key,
      label: ahead <= 0 ? 'Esta semana' : ahead === 1 ? 'La semana que viene' : range,
      chip: ahead <= 0 ? 'Esta semana' : ahead === 1 ? 'La que viene' : range,
      range,
      events: [event],
    });
  }
  return weeks;
};

export const concertsLabel = (count: number) => `${count} ${count === 1 ? 'concierto' : 'conciertos'}`;
