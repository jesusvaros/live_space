import { describe, expect, it } from 'vitest';
import {
  activityLine,
  actorsLabel,
  canJoin,
  agoLabel,
  concertWhen,
  isUnread,
  mapActivity,
  unreadBadge,
  unreadCount,
} from './activity';

const EVENT = '30000000-0000-4000-8000-000000000001';
const ana = { id: 'a', subject_id: 's-a', display_name: 'Ana García', username: 'ana', avatar_url: null };
const luis = { id: 'l', subject_id: 's-l', display_name: null, username: 'luis', avatar_url: null };

const payload = {
  seen_at: '2026-12-10T10:00:00Z',
  events: [
    {
      id: EVENT,
      name: 'Morat en La Riviera',
      starts_at: '2026-12-12T20:30:00Z',
      time_tbc: false,
      poster_thumb_url: 'https://cdn.example.test/p.jpg',
      venue_place: { name: 'La Riviera' },
      event_artists: [{ artist: { name: 'Morat' } }],
    },
  ],
  items: [
    { kind: 'going', key: 'going:1', at: '2026-12-10T12:00:00Z', count: 2, actor_count: 2, actors: [ana, luis], event_id: EVENT, i_go: true },
    { kind: 'like', key: 'like:1', at: '2026-12-10T11:00:00Z', count: 4, actor_count: 4, actors: [luis, ana], event_id: EVENT, post_id: 'p1', thumb: 't.jpg' },
    { kind: 'follow', key: 'follow:a', at: '2026-12-09T09:00:00Z', count: 1, actor_count: 1, actors: [ana], i_follow: false },
    { kind: 'moment', key: 'moment:a', at: '2026-12-08T09:00:00Z', count: 3, actor_count: 1, actors: [ana], event_id: EVENT, post_id: 'p2' },
    { kind: 'crowd', key: 'crowd:1', at: '2026-12-07T09:00:00Z', count: 5, actor_count: 3, actors: [], event_id: EVENT },
    // Dropped: unknown kind, nobody behind it, a concert that did not come.
    { kind: 'poke', key: 'x', at: '2026-12-10T12:00:00Z', actors: [ana] },
    { kind: 'follow', key: 'y', at: '2026-12-10T12:00:00Z', actors: [] },
    { kind: 'going', key: 'z', at: '2026-12-10T12:00:00Z', actors: [ana], event_id: 'missing' },
  ],
};

describe('mapActivity', () => {
  const activity = mapActivity(payload);

  it('keeps the rows it can show and names the concert after who plays', () => {
    expect(activity.items.map(item => item.kind)).toEqual(['going', 'like', 'follow', 'moment', 'crowd']);
    expect(activity.events.get(EVENT)).toMatchObject({ title: 'Morat', venueName: 'La Riviera', poster: 'https://cdn.example.test/p.jpg' });
  });

  it('survives anything that is not the expected payload', () => {
    for (const value of [null, undefined, 'x', 3, [], { items: 'no', events: 4 }]) {
      expect(mapActivity(value)).toMatchObject({ seenAt: null, items: [] });
    }
  });

  it('counts what is newer than the last visit', () => {
    expect(unreadCount(activity)).toBe(2);
    expect(unreadCount({ ...activity, seenAt: null })).toBe(5);
    expect(isUnread({ at: '2026-12-10T10:00:00Z' }, '2026-12-10T10:00:00Z')).toBe(false);
  });

  it('writes each line and where it leads', () => {
    const lines = activity.items.map(item => activityLine(item, activity.events));
    expect(lines.map(line => `${line.who} ${line.text}`.trim())).toEqual([
      'Ana y @luis también van a Morat',
      'A @luis y 3 más les ha gustado tu momento de Morat',
      'Ana ha empezado a seguirte',
      'Ana ha subido 3 momentos de Morat',
      '5 momentos nuevos de Morat',
    ]);
    expect(lines.map(line => line.href)).toEqual([
      `/event/${EVENT}`,
      '/tabs/post/p1',
      '/profile/a',
      `/event/${EVENT}`,
      `/event/${EVENT}`,
    ]);
  });

  it('uses the singular for one person and one moment', () => {
    const [going, like, , moment, crowd] = activity.items;
    expect(activityLine({ ...going, actors: [going.actors[0]], actorCount: 1, iGo: false }, activity.events).text).toBe('va a Morat');
    expect(activityLine({ ...like, actors: [like.actors[0]], actorCount: 1 }, activity.events).text).toBe('le ha gustado tu momento de Morat');
    expect(activityLine({ ...moment, count: 1 }, activity.events)).toMatchObject({ text: 'ha subido un momento de Morat', href: '/tabs/post/p2' });
    expect(activityLine({ ...crowd, count: 1 }, activity.events).text).toBe('Un momento nuevo de Morat');
  });
});

describe('canJoin', () => {
  const { items, events } = mapActivity(payload);
  const going = items[0];
  const before = new Date('2026-12-11T12:00:00Z');

  it('a plan of someone you follow that you have not joined and has not started', () => {
    expect(canJoin({ ...going, iGo: false }, events, before)).toBe(true);
    expect(canJoin(going, events, before)).toBe(false); // already going
    expect(canJoin({ ...going, iGo: false }, events, new Date('2026-12-12T21:00:00Z'))).toBe(false); // started
    expect(canJoin({ ...items[1], iGo: false }, events, before)).toBe(false); // a like
    expect(canJoin({ ...going, iGo: false, eventId: 'missing' }, events, before)).toBe(false);
  });
});

describe('labels', () => {
  it('actorsLabel', () => {
    const actor = (name: string) => ({ id: name, subjectId: null, name, username: null, avatarUrl: null });
    expect(actorsLabel({ actors: [actor('Ana García')], actorCount: 1 })).toBe('Ana');
    expect(actorsLabel({ actors: [actor('Ana'), actor('Luis Pérez')], actorCount: 2 })).toBe('Ana y Luis');
    expect(actorsLabel({ actors: [actor('Ana'), actor('Luis'), actor('Eva')], actorCount: 7 })).toBe('Ana y 6 más');
  });

  it('unreadBadge', () => {
    expect([0, 1, 9, 10, 42].map(unreadBadge)).toEqual(['', '1', '9', '9+', '9+']);
  });

  it('agoLabel', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(agoLabel('2026-12-10T11:59:40Z', now)).toBe('ahora');
    expect(agoLabel('2026-12-10T11:55:00Z', now)).toBe('hace 5 min');
    expect(agoLabel('2026-12-10T09:00:00Z', now)).toBe('hace 3 h');
    expect(agoLabel('2026-12-09T10:00:00Z', now)).toBe('ayer');
    expect(agoLabel('2026-12-06T10:00:00Z', now)).toBe('hace 4 días');
    expect(agoLabel('2026-11-12T10:00:00Z', now)).toBe('12 nov');
    expect(agoLabel('nope', now)).toBe('');
  });

  it('concertWhen', () => {
    expect(concertWhen({ id: '1', title: 'Morat', startsAt: '2026-12-12T20:30:00Z', timeTbc: false, venueName: 'La Riviera', poster: null })).toBe(
      'sáb 12 dic · La Riviera',
    );
    expect(concertWhen(undefined)).toBe('');
  });
});
