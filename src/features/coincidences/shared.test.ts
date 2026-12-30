import { describe, expect, it } from 'vitest';
import type { EventListItem } from '../events/types';
import { concertLine, namesPreview, pastLabel, splitShared, upcomingLabel } from './shared';

const event = (id: string, startsAt: string, artist: string | null = null, venue: string | null = 'La Riviera'): EventListItem =>
  ({
    id,
    name: `Concierto ${id}`,
    starts_at: startsAt,
    venue_place: venue ? { id: 'v', name: venue } : null,
    event_artists: artist ? [{ artist: { id: 'a', name: artist } }] : [],
  }) as unknown as EventListItem;

const now = new Date('2026-12-10T12:00:00Z');

describe('splitShared', () => {
  it('past most recent first, upcoming soonest first', () => {
    const shared = splitShared(
      [event('old', '2026-10-01T20:00:00Z'), event('soon', '2026-12-12T20:00:00Z'), event('recent', '2026-12-01T20:00:00Z'), event('later', '2027-01-05T20:00:00Z')],
      now,
    );
    expect(shared.past.map(item => item.id)).toEqual(['recent', 'old']);
    expect(shared.upcoming.map(item => item.id)).toEqual(['soon', 'later']);
  });

  it('drops rows without an id or a date', () => {
    expect(splitShared([event('', '2026-10-01T20:00:00Z'), event('x', 'nope')], now)).toEqual({ past: [], upcoming: [] });
  });
});

describe('labels', () => {
  const morat = event('1', '2026-11-12T20:30:00Z', 'Morat');
  const rels = event('2', '2026-11-20T20:30:00Z', 'Rels B');
  const third = event('3', '2026-11-25T20:30:00Z');

  it('names the concert when there is one, counts them otherwise', () => {
    expect(pastLabel([morat])).toBe('Habéis coincidido en Morat');
    expect(pastLabel([morat, rels, third])).toBe('Habéis coincidido en 3 conciertos');
    expect(upcomingLabel([rels])).toBe('Vais a coincidir en Rels B');
    expect(upcomingLabel([morat, rels])).toBe('Vais a coincidir en 2 conciertos');
  });

  it('namesPreview: who played, each once', () => {
    expect(namesPreview([morat, rels])).toBe('Morat, Rels B');
    expect(namesPreview([morat, rels, third, morat])).toBe('Morat, Rels B y 1 más');
  });

  it('concertLine: day and venue', () => {
    expect(concertLine(morat)).toBe('12 nov 2026 · La Riviera');
    expect(concertLine(event('4', '2026-11-12T20:30:00Z', null, null))).toBe('12 nov 2026');
  });
});
