import { useMemo } from 'react';
import { FollowedEntity } from '../../../hooks/useFollowedEntities';
import { EventListItem } from '../types';
import { useInicioPersonal } from './useEventsList';

const EMPTY: EventListItem[] = [];

const idsOf = (entities: FollowedEntity[], kind: FollowedEntity['kind']) =>
  new Set(entities.filter(entity => entity.kind === kind).map(entity => entity.id));

/**
 * What followed artists, venues and festivals have on in the window, in any
 * city: "Lo que sigues" is not limited to the city of the listings.
 *
 * A slice of Inicio's personal data (one request for every section), kept to
 * the entities passed in: an unfollow drops its concerts at once; a new
 * follow shows its concerts when that data is read again (useFollowedSubjects
 * asks for it after every change).
 */
export const useFollowedEvents = (entities: FollowedEntity[], window: { startIso: string; endIso: string }) => {
  const { personal } = useInicioPersonal();

  return useMemo(() => {
    if (!personal || entities.length === 0) return EMPTY;
    const artistIds = idsOf(entities, 'artist');
    const venueIds = idsOf(entities, 'venue');
    const festivalIds = idsOf(entities, 'festival');
    const followed = new Set(personal.followedEventIds);
    const from = Date.parse(window.startIso);
    const to = Date.parse(window.endIso);
    const list = personal.events.filter(event => {
      if (!followed.has(event.id)) return false;
      const startsAt = Date.parse(event.starts_at);
      if (startsAt < from || startsAt > to) return false;
      return (
        (event.venue_place_id ? venueIds.has(event.venue_place_id) : false) ||
        (event.festival_id ? festivalIds.has(event.festival_id) : false) ||
        (event.event_artists || []).some(entry => (entry.artist?.id ? artistIds.has(entry.artist.id) : false))
      );
    });
    return list.length ? list : EMPTY;
  }, [entities, personal, window.endIso, window.startIso]);
};
