import type { EventListItem } from './types';
import { STILL_ON_MS } from './upcomingListing';

// «Lo que sigues» on Inicio: the artists, venues and festivals someone follows
// in the order they play next, from the concerts Inicio has already loaded
// (no request of its own). Whoever has nothing announced keeps the order they
// came in, after the rest.

type Followed = { id: string; kind: string };

/** Each followed id → when its next concert starts (ms), among `events`. */
export const nextConcertById = (entities: Followed[], events: EventListItem[], now: number) => {
  const followed = new Set(entities.map(entity => entity.id));
  const next = new Map<string, number>();
  const note = (id: string | null | undefined, startsAt: number) => {
    if (!id || !followed.has(id)) return;
    const current = next.get(id);
    if (current === undefined || startsAt < current) next.set(id, startsAt);
  };
  for (const event of events) {
    const startsAt = new Date(event.starts_at).getTime();
    // Tonight's concert still counts for a few hours after doors.
    if (Number.isNaN(startsAt) || startsAt < now - STILL_ON_MS) continue;
    for (const entry of event.event_artists || []) note(entry.artist?.id, startsAt);
    note(event.venue_place?.id, startsAt);
    note(event.festival_id, startsAt);
  }
  return next;
};

/** Soonest concert first; those without one after, in the order given. */
export const orderByNextConcert = <T extends Followed>(entities: T[], next: Map<string, number>): T[] =>
  entities
    .map((entity, index) => ({ entity, index, at: next.get(entity.id) ?? Number.POSITIVE_INFINITY }))
    .sort((left, right) => (left.at === right.at ? left.index - right.index : left.at - right.at))
    .map(item => item.entity);
