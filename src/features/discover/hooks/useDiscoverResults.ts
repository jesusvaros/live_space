import { useEffect, useMemo } from 'react';
import { DiscoverTabKey, DiscoverVenue, SuggestedArtists, SuggestedSection } from '../types';
import { discoverService } from '../services/discover.service';
import { StoredLocation } from '../../../shared/hooks/useStoredLocation';
import { useQuery } from '../../../shared/hooks/useQuery';
import { PERSIST_MAX_AGE } from '../../../lib/persistentCache';
import { fetchQuery } from '../../../lib/queryClient';
import { whenIdle } from '../../../lib/whenIdle';

export const locationKeyOf = (location: StoredLocation | null) =>
  location ? `${location.lat.toFixed(4)}:${location.lng.toFixed(4)}` : 'no_location';

/**
 * Explorar's suggestions, shared with the tab prefetch. Public (the same for
 * everyone), so they do not wait for the session, and kept across restarts.
 */
export const suggestedArtistsQuery = (location: StoredLocation | null) => ({
  key: ['discover:artists:suggested:v2', locationKeyOf(location)] as const,
  fn: () => discoverService.getSuggestedArtists({ location }),
  options: { ttlMs: 30_000, persist: { maxAgeMs: PERSIST_MAX_AGE.publicList } },
});

export const suggestedVenuesQuery = (location: StoredLocation | null) => ({
  key: ['discover:venues:suggested', locationKeyOf(location)] as const,
  fn: () => discoverService.getSuggestedVenues({ location }),
  options: { ttlMs: 30_000, persist: { maxAgeMs: PERSIST_MAX_AGE.publicList } },
});

const EMPTY_SUGGESTED_ARTISTS: SuggestedArtists = { sections: [], styles: [] };
const EMPTY_SUGGESTED_VENUES: SuggestedSection<DiscoverVenue>[] = [];

type UseDiscoverResultsOptions = {
  tab: DiscoverTabKey;
  /** The search box has text: no suggestions are asked for. */
  searching: boolean;
  location: StoredLocation | null;
};

/**
 * What Explorar shows while the search box is empty: suggested artists
 * (Todo, Artistas) and venues (Todo, Salas). The search itself is useSearch.
 */
export const useDiscoverResults = ({ tab, searching, location }: UseDiscoverResultsOptions) => {
  const locationKey = locationKeyOf(location);
  const artistsSuggested = useMemo(() => suggestedArtistsQuery(location), [locationKey]);
  const venuesSuggested = useMemo(() => suggestedVenuesQuery(location), [locationKey]);
  const wantsArtists = !searching && (tab === 'all' || tab === 'artists');
  const wantsVenues = !searching && (tab === 'all' || tab === 'venues');

  const artistsSuggestedQuery = useQuery<SuggestedArtists>(artistsSuggested.key, artistsSuggested.fn, {
    ...artistsSuggested.options,
    enabled: wantsArtists,
    initialData: EMPTY_SUGGESTED_ARTISTS,
  });

  const venuesSuggestedQuery = useQuery<SuggestedSection<DiscoverVenue>[]>(venuesSuggested.key, venuesSuggested.fn, {
    ...venuesSuggested.options,
    enabled: wantsVenues,
    initialData: EMPTY_SUGGESTED_VENUES,
  });

  // What is on screen loads first; the other tab's suggestions follow once
  // the browser is idle, so switching to Salas paints at once.
  const artistsReady = !searching && tab === 'artists' && !artistsSuggestedQuery.loading;
  useEffect(() => {
    if (!artistsReady) return undefined;
    return whenIdle(() => {
      void fetchQuery(venuesSuggested.key, venuesSuggested.fn, venuesSuggested.options).catch(() => undefined);
    }, 4000);
  }, [artistsReady, venuesSuggested]);

  // «Todo» leads with artists: their request decides skeleton and retry.
  const active = tab === 'venues' ? venuesSuggestedQuery : artistsSuggestedQuery;
  const suggesting = wantsArtists || wantsVenues;

  return {
    loading: suggesting && active.loading,
    /** Nothing to show: the request failed (after its retries). */
    failed: suggesting && active.error != null,
    /** Older results stay on screen but the refresh failed. */
    refreshFailed: suggesting && active.refreshFailed,
    retry: active.retry,
    suggestedArtistSections: artistsSuggestedQuery.data?.sections || [],
    styleShelves: artistsSuggestedQuery.data?.styles || [],
    suggestedVenueSections: venuesSuggestedQuery.data || [],
  };
};
