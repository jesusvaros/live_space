import { describe, expect, it } from 'vitest';
import type { EventListItem } from './types';
import { dateBlock, groupByWeek, isStillOn, madridDay, mondayOf, startLabel, timeLabel, upcomingInCity, weekRange } from './upcomingListing';

// Instants written in UTC (Madrid is UTC+1 in winter, UTC+2 in summer), so the
// tests read the same whatever zone the machine running them is in.
const utc = (iso: string) => new Date(`${iso}Z`);

const concert = (id: string, startsAt: Date, extra: Partial<EventListItem> = {}) =>
  ({ id, city: 'Madrid', starts_at: startsAt.toISOString(), ends_at: null, ...extra }) as EventListItem;

// Monday 30 November 2026, 20:00 in Madrid.
const NOW = utc('2026-11-30T19:00');

const weeksOf = (events: EventListItem[], now = NOW) =>
  groupByWeek(events, now).map(week => [week.label, week.events.map(event => event.id)]);

describe('upcomingInCity', () => {
  it('keeps the city only, earliest first, and drops what is over', () => {
    const list = upcomingInCity(
      [
        concert('later', utc('2026-12-04T20:00')),
        concert('bcn', utc('2026-12-01T20:00'), { city: 'Barcelona' }),
        concert('venue-city', utc('2026-12-01T19:00'), { city: '', venue_place: { city: 'madrid' } } as unknown as Partial<EventListItem>),
        concert('tonight', utc('2026-11-30T20:00')),
        concert('started', utc('2026-11-30T17:00')),
        concert('over', utc('2026-11-30T14:00')),
      ],
      'Madrid',
      NOW,
    );
    expect(list.map(event => event.id)).toEqual(['started', 'tonight', 'venue-city', 'later']);
  });

  it('uses the end time when there is one', () => {
    expect(isStillOn(concert('a', utc('2026-11-30T11:00'), { ends_at: utc('2026-11-30T21:00').toISOString() }), NOW)).toBe(true);
    expect(isStillOn(concert('b', utc('2026-11-30T16:00'), { ends_at: utc('2026-11-30T18:00').toISOString() }), NOW)).toBe(false);
    // No end: four hours after it starts.
    expect(isStillOn(concert('c', utc('2026-11-30T15:30')), NOW)).toBe(true);
    expect(isStillOn(concert('d', utc('2026-11-30T14:30')), NOW)).toBe(false);
  });
});

describe('Madrid days', () => {
  it('counts the day in Madrid, not in UTC or the device zone', () => {
    // 23:30 UTC on Sunday 6 Dec is already Monday 7 Dec in Madrid.
    expect(madridDay(utc('2026-12-06T23:30'))).toBe(madridDay(utc('2026-12-07T12:00')));
    expect(madridDay(utc('2026-12-06T22:30'))).toBe(madridDay(utc('2026-12-06T12:00')));
    // Summer time: midnight in Madrid is 22:00 UTC.
    expect(madridDay(utc('2027-06-04T22:30'))).toBe(madridDay(utc('2027-06-05T12:00')));
  });

  it('weeks start on Monday', () => {
    const monday = madridDay(utc('2026-11-30T12:00'));
    expect(mondayOf(monday)).toBe(monday);
    expect(mondayOf(monday + 6)).toBe(monday);
    expect(mondayOf(monday + 7)).toBe(monday + 7);
  });

  it('writes week ranges as «8–14 dic», and across months and years', () => {
    expect(weekRange(madridDay(utc('2026-12-07T12:00')))).toBe('7–13 dic');
    expect(weekRange(madridDay(utc('2026-11-30T12:00')))).toBe('30 nov–6 dic');
    expect(weekRange(madridDay(utc('2026-12-28T12:00')))).toBe('28 dic–3 ene');
  });

  it('the row shows its own day and the time in Madrid', () => {
    expect(dateBlock(concert('fri', utc('2026-12-04T20:00')), NOW)).toMatchObject({ weekday: 'VIE', day: 4 });
    expect(dateBlock(concert('late', utc('2026-12-05T23:30')), NOW)).toMatchObject({ weekday: 'DOM', day: 6 });
    // Started before midnight and still on: today.
    expect(dateBlock(concert('on', utc('2026-11-29T22:30')), utc('2026-11-29T23:30'))).toMatchObject({ weekday: 'HOY', day: 30 });
    expect(timeLabel(utc('2026-12-04T20:30').toISOString())).toBe('21:30');
  });
});

describe('groupByWeek', () => {
  it('groups Monday to Sunday: «Esta semana», «La semana que viene», then ranges', () => {
    const weeks = groupByWeek(
      [
        concert('mon', utc('2026-11-30T20:00')),
        concert('fri', utc('2026-12-04T20:00')),
        concert('next', utc('2026-12-09T20:00')),
        concert('later', utc('2026-12-15T20:00')),
        concert('later2', utc('2026-12-19T20:00')),
      ],
      NOW,
    );
    expect(weeks.map(week => [week.label, week.chip, week.range, week.events.map(event => event.id)])).toEqual([
      ['Esta semana', 'Esta semana', '30 nov–6 dic', ['mon', 'fri']],
      ['La semana que viene', 'La que viene', '7–13 dic', ['next']],
      ['14–20 dic', '14–20 dic', '14–20 dic', ['later', 'later2']],
    ]);
    expect(weeks[0].key).toBe('2026-11-30');
  });

  it('Sunday night stays in its week; Monday just after midnight (Madrid) starts the next', () => {
    expect(
      weeksOf([
        concert('sun', utc('2026-12-06T22:30')), // Sunday 23:30 in Madrid
        concert('mon', utc('2026-12-06T23:30')), // Monday 00:30 in Madrid
      ]),
    ).toEqual([
      ['Esta semana', ['sun']],
      ['La semana que viene', ['mon']],
    ]);
  });

  it('on Sunday the week ends today and Monday is «La semana que viene»', () => {
    const sunday = utc('2026-12-06T11:00');
    expect(weeksOf([concert('sun', utc('2026-12-06T20:00')), concert('mon', utc('2026-12-07T20:00'))], sunday)).toEqual([
      ['Esta semana', ['sun']],
      ['La semana que viene', ['mon']],
    ]);
  });

  it('skips empty weeks without renaming the ones after', () => {
    expect(weeksOf([concert('a', utc('2026-12-01T20:00')), concert('b', utc('2026-12-16T20:00'))])).toEqual([
      ['Esta semana', ['a']],
      ['14–20 dic', ['b']],
    ]);
  });

  it('crosses the year end in one week', () => {
    expect(
      weeksOf([concert('dec', utc('2026-12-31T22:00')), concert('jan', utc('2027-01-02T20:00')), concert('jan2', utc('2027-01-04T20:00'))]),
    ).toEqual([
      ['28 dic–3 ene', ['dec', 'jan']],
      ['4–10 ene', ['jan2']],
    ]);
  });

  it('a concert still on from last Sunday counts as today, in «Esta semana»', () => {
    // Monday 00:30 in Madrid; the concert started Sunday 22:30.
    const now = utc('2026-11-29T23:30');
    expect(weeksOf([concert('on', utc('2026-11-29T21:30')), concert('tue', utc('2026-12-01T20:00'))], now)).toEqual([
      ['Esta semana', ['on', 'tue']],
    ]);
  });
});

describe('startLabel', () => {
  it('is the time until the concert starts, then «Ahora» while it is on', () => {
    expect(startLabel(concert('tonight', utc('2026-11-30T20:30')), NOW)).toBe('21:30');
    // Started yesterday at 23:00 and still on: «23:00» beside «HOY» would read as tonight.
    expect(startLabel(concert('started', utc('2026-11-30T17:00')), NOW)).toBe('Ahora');
    expect(startLabel(concert('just', NOW), NOW)).toBe('Ahora');
    // Over (a venue's agenda keeps today's): its time again.
    expect(startLabel(concert('over', utc('2026-11-30T11:00')), NOW)).toBe('12:00');
  });

  it('never shows a time, nor «Ahora», for a concert whose time is not announced', () => {
    // Anchored at 20:00 by the pipeline: before, at and after that hour.
    const tbc = (id: string, startsAt: Date) => concert(id, startsAt, { time_tbc: true });
    expect(startLabel(tbc('later', utc('2026-12-05T19:00')), NOW)).toBe('Hora por confirmar');
    expect(startLabel(tbc('tonight', NOW), NOW)).toBe('Hora por confirmar');
    expect(startLabel(tbc('on', utc('2026-11-30T17:00')), NOW)).toBe('Hora por confirmar');
  });
});
