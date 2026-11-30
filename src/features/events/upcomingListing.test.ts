import { describe, expect, it } from 'vitest';
import type { EventListItem } from './types';
import { applyFilter, dayHeader, filterRange, groupByDay, isStillOn, upcomingInCity } from './upcomingListing';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

const concert = (id: string, startsAt: Date, extra: Partial<EventListItem> = {}) =>
  ({ id, city: 'Madrid', starts_at: startsAt.toISOString(), ends_at: null, ...extra }) as EventListItem;

// Monday 30 November 2026, 20:00.
const NOW = at(2026, 11, 30, 20);

describe('upcomingInCity', () => {
  it('keeps the city only, earliest first, and drops what is over', () => {
    const list = upcomingInCity(
      [
        concert('later', at(2026, 12, 4, 21)),
        concert('bcn', at(2026, 12, 1, 21), { city: 'Barcelona' }),
        concert('venue-city', at(2026, 12, 1, 20), { city: '', venue_place: { city: 'madrid' } } as unknown as Partial<EventListItem>),
        concert('tonight', at(2026, 11, 30, 21)),
        concert('started', at(2026, 11, 30, 18)),
        concert('over', at(2026, 11, 30, 15)),
      ],
      'Madrid',
      NOW,
    );
    expect(list.map(event => event.id)).toEqual(['started', 'tonight', 'venue-city', 'later']);
  });

  it('uses the end time when there is one', () => {
    expect(isStillOn(concert('a', at(2026, 11, 30, 12), { ends_at: at(2026, 11, 30, 22).toISOString() }), NOW)).toBe(true);
    expect(isStillOn(concert('b', at(2026, 11, 30, 17), { ends_at: at(2026, 11, 30, 19).toISOString() }), NOW)).toBe(false);
    // No end: four hours after it starts.
    expect(isStillOn(concert('c', at(2026, 11, 30, 16, 30)), NOW)).toBe(true);
    expect(isStillOn(concert('d', at(2026, 11, 30, 15, 30)), NOW)).toBe(false);
  });
});

describe('groupByDay', () => {
  it('puts consecutive concerts of a day under Hoy, Mañana and a short date', () => {
    const groups = groupByDay(
      [
        concert('after-midnight', at(2026, 11, 29, 23)),
        concert('a', at(2026, 11, 30, 21)),
        concert('b', at(2026, 12, 1, 20)),
        concert('c', at(2026, 12, 1, 22)),
        concert('d', at(2026, 12, 4, 21)),
      ],
      NOW,
    );
    expect(groups.map(group => [group.label, group.events.map(event => event.id)])).toEqual([
      ['Hoy', ['after-midnight', 'a']],
      ['Mañana', ['b', 'c']],
      ['Vie 4 dic', ['d']],
    ]);
  });

  it('writes the date as «Vie 5 dic»', () => {
    expect(dayHeader(at(2026, 12, 5), at(2026, 12, 1))).toBe('Sáb 5 dic');
    expect(dayHeader(at(2027, 1, 8), NOW)).toBe('Vie 8 ene');
  });
});

describe('quick filters', () => {
  const list = [
    concert('mon', at(2026, 11, 30, 21)),
    concert('thu', at(2026, 12, 3, 21)),
    concert('fri', at(2026, 12, 4, 21)),
    concert('sun', at(2026, 12, 6, 23)),
    concert('mon2', at(2026, 12, 7, 0, 30)),
    concert('far', at(2026, 12, 20, 21)),
  ];
  const ids = (filter: Parameters<typeof applyFilter>[1], now = NOW) => applyFilter(list, filter, now).map(event => event.id);

  it('«Todos» is the straight list', () => {
    expect(ids('all')).toEqual(list.map(event => event.id));
  });

  it('«Hoy», «Este finde» and «Esta semana» narrow it', () => {
    expect(ids('today')).toEqual(['mon']);
    expect(ids('weekend')).toEqual(['fri', 'sun']);
    expect(ids('week')).toEqual(['mon', 'thu', 'fri', 'sun']);
  });

  it('on a Saturday «Este finde» is the current weekend', () => {
    const [from, to] = filterRange('weekend', at(2026, 12, 5, 12))!;
    expect(from).toEqual(at(2026, 12, 4));
    expect(to).toEqual(at(2026, 12, 7));
  });
});
