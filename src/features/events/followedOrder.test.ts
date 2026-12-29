import { describe, expect, it } from 'vitest';
import type { EventListItem } from './types';
import { nextConcertById, orderByNextConcert } from './followedOrder';

const NOW = Date.parse('2026-12-01T18:00:00Z');
const HOUR = 60 * 60 * 1000;
const concert = (id: string, inHours: number, artistIds: string[], venueId?: string, festivalId?: string) =>
  ({
    id,
    name: id,
    starts_at: new Date(NOW + inHours * HOUR).toISOString(),
    event_artists: artistIds.map(artistId => ({ artist: { id: artistId, name: artistId } })),
    venue_place: venueId ? { id: venueId, name: venueId } : null,
    festival_id: festivalId ?? null,
  }) as unknown as EventListItem;

const entities = [
  { id: 'sin-fechas', kind: 'artist' },
  { id: 'sala', kind: 'venue' },
  { id: 'tarde', kind: 'artist' },
  { id: 'pronto', kind: 'artist' },
  { id: 'festival', kind: 'festival' },
  { id: 'otro-sin-fechas', kind: 'venue' },
];

describe('Lo que sigues: order', () => {
  const events = [
    concert('e1', 200, ['tarde', 'x']),
    concert('e2', 30, ['x', 'pronto'], 'otra-sala'),
    concert('e3', 90, ['y'], 'sala'),
    concert('e4', 50, ['tarde']),
    concert('e5', 120, ['z'], undefined, 'festival'),
    // Over long ago: does not count.
    concert('e6', -30, ['sin-fechas']),
  ];

  it('whoever plays next goes first; nothing announced goes last, in the order given', () => {
    const next = nextConcertById(entities, events, NOW);
    expect(orderByNextConcert(entities, next).map(entity => entity.id)).toEqual([
      'pronto',
      'tarde',
      'sala',
      'festival',
      'sin-fechas',
      'otro-sin-fechas',
    ]);
  });

  it('takes the earliest concert of each one, also when they are not the headliner', () => {
    const next = nextConcertById(entities, events, NOW);
    expect(next.get('tarde')).toBe(NOW + 50 * HOUR);
    expect(next.get('pronto')).toBe(NOW + 30 * HOUR);
    expect(next.has('sin-fechas')).toBe(false);
  });

  it('a concert that started a while ago tonight still counts', () => {
    const next = nextConcertById(entities, [concert('e7', -2, ['sin-fechas'])], NOW);
    expect(orderByNextConcert(entities, next)[0].id).toBe('sin-fechas');
  });
});
