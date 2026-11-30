import { useMemo } from 'react';
import type { InicioPersonal } from '../../data/eventQueries';
import { useInicioPersonal } from '../events/hooks/useEventsList';

export type HistoryEntry = {
  kind: 'artist' | 'venue';
  id: string;
  name: string;
  imageUrl: string | null;
  count: number;
};

export type ConcertHistory = {
  concerts: number;
  venues: HistoryEntry[];
  artists: HistoryEntry[];
};

const EMPTY: ConcertHistory = { concerts: 0, venues: [], artists: [] };
// Enough for years of concerts without an unbounded `in` list.
const MAX_EVENTS = 300;

const byCount = (left: HistoryEntry, right: HistoryEntry) =>
  right.count - left.count || left.name.localeCompare(right.name, 'es');

/**
 * The user's own concerts — going, attended, saved or with a moment they
 * uploaded — counted per venue, and per artist for those already played.
 */
export const concertHistoryOf = (personal: InicioPersonal, now = Date.now()): ConcertHistory => {
  const ids = [
    ...new Set([
      ...personal.attendance.map(row => row.event_id),
      ...personal.saves,
      ...personal.postEventIds,
    ]),
  ].slice(0, MAX_EVENTS);
  const wanted = new Set(ids);
  const events = personal.events.filter(event => wanted.has(event.id));

  const venues = new Map<string, HistoryEntry>();
  const artists = new Map<string, HistoryEntry>();
  for (const event of events) {
    const venue = event.venue_place;
    if (venue?.id) {
      const current = venues.get(venue.id) || {
        kind: 'venue' as const,
        id: venue.id,
        name: venue.name,
        imageUrl: venue.cover_image_url ?? null,
        count: 0,
      };
      current.count += 1;
      venues.set(venue.id, current);
    }
    if (new Date(event.starts_at).getTime() > now) continue;
    const seen = new Set<string>();
    for (const entry of event.event_artists || []) {
      const artist = entry.artist;
      if (!artist?.id || seen.has(artist.id)) continue;
      seen.add(artist.id);
      const current = artists.get(artist.id) || {
        kind: 'artist' as const,
        id: artist.id,
        name: artist.name,
        imageUrl: artist.avatar_url ?? null,
        count: 0,
      };
      current.count += 1;
      artists.set(artist.id, current);
    }
  }
  return {
    concerts: events.length,
    venues: Array.from(venues.values()).sort(byCount),
    artists: Array.from(artists.values()).sort(byCount),
  };
};

// A slice of Inicio's personal data (one request for every section).
export const useConcertHistory = (userId: string | null) => {
  const { personal, loading } = useInicioPersonal();
  const history = useMemo(() => (userId && personal ? concertHistoryOf(personal) : EMPTY), [personal, userId]);
  return { history, loading: Boolean(userId) && loading };
};
