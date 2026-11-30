import { useEffect, useMemo } from 'react';
import { DiscoverArtist, DiscoverTabKey, DiscoverVenue, SuggestedArtists, SuggestedSection } from '../types';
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
  query: string;
  location: StoredLocation | null;
};

export const useDiscoverResults = ({ tab, query, location }: UseDiscoverResultsOptions) => {
  const isSearching = query.trim().length > 0;
  const locationKey = locationKeyOf(location);
  const artistsSuggested = useMemo(() => suggestedArtistsQuery(location), [locationKey]);
  const venuesSuggested = useMemo(() => suggestedVenuesQuery(location), [locationKey]);

  const artistsSearchQuery = useQuery<DiscoverArtist[]>(
    ['discover:artists:search', query.trim()],
    () => discoverService.searchArtists(query),
    {
      enabled: tab === 'artists' && isSearching,
      ttlMs: 10_000,
      initialData: [],
    }
  );

  const artistsSuggestedQuery = useQuery<SuggestedArtists>(artistsSuggested.key, artistsSuggested.fn, {
    ...artistsSuggested.options,
    enabled: tab === 'artists' && !isSearching,
    initialData: EMPTY_SUGGESTED_ARTISTS,
  });

  const venuesSearchQuery = useQuery<DiscoverVenue[]>(
    ['discover:venues:search', query.trim()],
    () => discoverService.searchVenues(query),
    {
      enabled: tab === 'venues' && isSearching,
      ttlMs: 10_000,
      initialData: [],
    }
  );

  const venuesSuggestedQuery = useQuery<SuggestedSection<DiscoverVenue>[]>(venuesSuggested.key, venuesSuggested.fn, {
    ...venuesSuggested.options,
    enabled: tab === 'venues' && !isSearching,
    initialData: EMPTY_SUGGESTED_VENUES,
  });

  // What is on screen loads first; the other tab's suggestions follow once
  // the browser is idle, so switching to Salas paints at once.
  const artistsReady = tab === 'artists' && !isSearching && !artistsSuggestedQuery.loading;
  useEffect(() => {
    if (!artistsReady) return undefined;
    return whenIdle(() => {
      void fetchQuery(venuesSuggested.key, venuesSuggested.fn, venuesSuggested.options).catch(() => undefined);
    }, 4000);
  }, [artistsReady, venuesSuggested]);

  const active = (() => {
    if (tab === 'artists') return isSearching ? artistsSearchQuery : artistsSuggestedQuery;
    return isSearching ? venuesSearchQuery : venuesSuggestedQuery;
  })();

  return {
    loading: active.loading,
    /** Nothing to show: the request failed (after its retries). */
    failed: active.error != null,
    /** Older results stay on screen but the refresh failed. */
    refreshFailed: active.refreshFailed,
    retry: active.retry,
    artists: artistsSearchQuery.data || [],
    venues: venuesSearchQuery.data || [],
    suggestedArtistSections: artistsSuggestedQuery.data?.sections || [],
    styleShelves: artistsSuggestedQuery.data?.styles || [],
    suggestedVenueSections: venuesSuggestedQuery.data || [],
    isSearching,
  };
};
