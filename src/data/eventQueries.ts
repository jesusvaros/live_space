import { supabase } from '../lib/supabase';
import type { EventListItem } from '../features/events/types';
import type { MomentStats } from '../features/events/pastConcerts';
import { mapArtist, mapEvent, mapVenue } from './canonicalMappers';
import { posterChain, posterSourcesFromRow, uniqueImageUrls } from '../lib/eventCover';
import { eventCacheKey, writeCache } from './pageCache';
import type { Festival } from '../services/festival.service';
import type { FollowedEntity } from '../hooks/useFollowedEntities';
import { personName, type FriendGoing } from '../services/friends.service';

// Only the columns the card mappers keep (mapEvent / mapVenue / mapArtist):
// the detail screen paints from the cached card, so it opens instantly from
// any list. `*` here used to ship every scraper column of every concert.
const EVENT_CARD_RELATIONS = `
  venue_place:venue_places!events_venue_place_id_fkey (id,name,city,address,latitude,longitude,image_url),
  event_artists (
    billing_order,is_headliner,
    artist:artists!event_artists_artist_id_fkey (id,name,genres,image_url)
  )`;

// One concert's page: every column the page shows.
const EVENT_CARD_SELECT = `
  id,venue_place_id,name,description,starts_at,time_tbc,ends_at,city,address,latitude,longitude,genres,
  is_free,price_tiers,ticket_url,source_url,status,created_by,created_at,updated_at,image_url,
  poster_thumb_url,poster_url,share_tag,timezone,festival_id,room,${EVENT_CARD_RELATIONS}
`;

/**
 * Lists: what a card shows. No description (a fifth of a city's listing),
 * source_url, updated_at, timezone or room: the concert page reads its full
 * row by id when it opens. created_at stays («Nuevo» in «Lo que sigues»).
 * The same columns as public.event_cards_json().
 */
export const EVENT_CARD_LIST_SELECT = `
  id,venue_place_id,name,starts_at,time_tbc,ends_at,city,address,latitude,longitude,genres,
  is_free,price_tiers,ticket_url,status,created_by,created_at,image_url,
  poster_thumb_url,poster_url,share_tag,festival_id,${EVENT_CARD_RELATIONS}
`;

// The same, keeping only concerts whose venue matches the venue filters.
const EVENT_CARD_SELECT_BY_VENUE = EVENT_CARD_LIST_SELECT.replace(
  'venue_places!events_venue_place_id_fkey',
  'venue_places!events_venue_place_id_fkey!inner',
);

// The same, keeping only concerts that list this artist. The filter runs on
// its own alias so the card still carries the whole lineup.
const EVENT_CARD_SELECT_BY_ARTIST = `${EVENT_CARD_LIST_SELECT},
  artist_filter:event_artists!inner(artist_id)`;

/** The select a card query sends: full for one concert by id, slim for lists. */
export const eventCardSelectFor = (options: Pick<EventCardQuery, 'eventId' | 'bounds' | 'artistId'>) =>
  options.eventId
    ? EVENT_CARD_SELECT
    : options.bounds
      ? EVENT_CARD_SELECT_BY_VENUE
      : options.artistId
        ? EVENT_CARD_SELECT_BY_ARTIST
        : EVENT_CARD_LIST_SELECT;

// PostgREST caps a response at 1000 rows; longer lists are read in pages.
const MAX_ROWS = 1000;

const escapeLike = (value: string) => value.replace(/[\\%_]/g, match => `\\${match}`);

const inList = (ids: string[]) => `(${ids.map(id => `"${id}"`).join(',')})`;

const toCoordinate = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Headliner first, then billing order (the order the scrapers saved). */
export const byBilling = (
  left: { is_headliner?: boolean | null; billing_order?: number | null },
  right: { is_headliner?: boolean | null; billing_order?: number | null },
) =>
  Number(Boolean(right.is_headliner)) - Number(Boolean(left.is_headliner))
  || (left.billing_order ?? 99) - (right.billing_order ?? 99);

export const mapEventCard = (row: any): EventListItem => {
  // The cover is always the concert's own poster, never a fan photo: our R2
  // card size, else the source's https original. Lists ask for
  // poster_sources.thumb instead.
  const posterSources = posterSourcesFromRow(row);
  const coverImageUrl = posterChain(posterSources, 'card')[0] ?? null;

  return {
    ...mapEvent({ ...row, cover_image_url: coverImageUrl }),
    poster_sources: posterSources,
    // venue_places.image_url is the venue's logo/cover (scraped from its site).
    venue_place: row.venue_place
      ? mapVenue({ ...row.venue_place, cover_image_url: httpsOnly(row.venue_place.image_url), photos: [] })
      : null,
    // Headliner first: PostgREST returns the lineup in no particular order.
    event_artists: [...(row.event_artists || [])].sort(byBilling).map((entry: any) => ({
      artist: entry.artist ? mapArtist({ ...entry.artist, avatar_url: entry.artist.image_url ?? null }) : null,
    })),
  };
};

export type EventCardQuery = {
  startIso?: string;
  endIso?: string;
  eventId?: string;
  eventIds?: string[];
  venueId?: string;
  /** Only concerts whose lineup lists this artist. */
  artistId?: string;
  festivalId?: string;
  /** Only this city's concerts (the event's city, any case). */
  city?: string;
  /** Only concerts whose venue lies inside this box. */
  bounds?: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  /** Any of these: what followed artists, venues and festivals have on. */
  anyOf?: { eventIds?: string[]; venueIds?: string[]; festivalIds?: string[] };
  /** One page: rows [offset, offset + limit). Without it every row is read. */
  offset?: number;
  limit?: number;
};

export const fetchEventCards = async (options: EventCardQuery): Promise<EventListItem[]> => {
  if (options.eventIds && options.eventIds.length === 0) return [];
  const anyOfClauses = options.anyOf
    ? [
        options.anyOf.eventIds?.length ? `id.in.${inList(options.anyOf.eventIds)}` : null,
        options.anyOf.venueIds?.length ? `venue_place_id.in.${inList(options.anyOf.venueIds)}` : null,
        options.anyOf.festivalIds?.length ? `festival_id.in.${inList(options.anyOf.festivalIds)}` : null,
      ].filter((clause): clause is string => Boolean(clause))
    : null;
  if (anyOfClauses && anyOfClauses.length === 0) return [];

  const build = () => {
    let query = supabase
      .from('events')
      .select(eventCardSelectFor(options))
      // One concert by its id also opens when it was cancelled (its page says
      // so); every list keeps only published ones.
      .in('status', options.eventId ? ['published', 'cancelled'] : ['published']);
    if (options.startIso) query = query.gte('starts_at', options.startIso);
    if (options.endIso) query = query.lte('starts_at', options.endIso);
    if (options.eventId) query = query.eq('id', options.eventId);
    if (options.eventIds) query = query.in('id', options.eventIds);
    if (options.venueId) query = query.eq('venue_place_id', options.venueId);
    if (options.artistId) query = query.eq('artist_filter.artist_id', options.artistId);
    if (options.festivalId) query = query.eq('festival_id', options.festivalId);
    if (options.city) query = query.ilike('city', escapeLike(options.city.trim()));
    if (options.bounds) {
      query = query
        .gte('venue_place.latitude', options.bounds.minLat)
        .lte('venue_place.latitude', options.bounds.maxLat)
        .gte('venue_place.longitude', options.bounds.minLng)
        .lte('venue_place.longitude', options.bounds.maxLng);
    }
    if (anyOfClauses) query = query.or(anyOfClauses.join(','));
    // id breaks ties so pages never overlap or skip a concert.
    return query.order('starts_at', { ascending: true }).order('id', { ascending: true });
  };

  const rows: any[] = [];
  if (options.limit !== undefined) {
    const from = options.offset ?? 0;
    const { data, error } = await build().range(from, from + options.limit - 1);
    if (error) throw error;
    rows.push(...(data || []));
  } else {
    for (let from = 0; ; from += MAX_ROWS) {
      const { data, error } = await build().range(from, from + MAX_ROWS - 1);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < MAX_ROWS) break;
    }
  }

  const cards = rows.map(mapEventCard);
  // Any listed concert opens instantly: the card holds everything its detail
  // screen needs first.
  // In memory only: the lists themselves are what the persistent cache keeps.
  for (const card of cards) writeCache(eventCacheKey(card.id), card, { persist: false });
  return cards;
};

// A past concert as a row of «Conciertos pasados»: date, venue, lineup and
// the poster. Half the bytes of a full card; the concert page reads the rest
// when it opens.
const PAST_CARD_SELECT = `
  id,name,starts_at,city,address,status,image_url,poster_thumb_url,poster_url,
  venue_place:venue_places!events_venue_place_id_fkey (id,name,city),
  event_artists (
    billing_order,is_headliner,
    artist:artists!event_artists_artist_id_fkey (id,name,image_url)
  )
`;

/**
 * One page of a venue's or an artist's concerts that started before
 * `beforeIso`, most recent first (id breaks ties so pages never overlap).
 * Slim rows: not written to the card cache.
 */
export const fetchPastEventCards = async (options: {
  venueId?: string;
  artistId?: string;
  beforeIso: string;
  offset: number;
  limit: number;
}): Promise<EventListItem[]> => {
  if (!options.venueId && !options.artistId) return [];
  let query = supabase
    .from('events')
    .select(options.artistId ? `${PAST_CARD_SELECT}, artist_filter:event_artists!inner(artist_id)` : PAST_CARD_SELECT)
    .eq('status', 'published')
    .lt('starts_at', options.beforeIso);
  if (options.venueId) query = query.eq('venue_place_id', options.venueId);
  if (options.artistId) query = query.eq('artist_filter.artist_id', options.artistId);
  const { data, error } = await query
    .order('starts_at', { ascending: false })
    .order('id', { ascending: false })
    .range(options.offset, options.offset + options.limit - 1);
  if (error) throw error;
  return (data || []).map(mapEventCard);
};

/**
 * Moments per concert (the count only: a fan's photo never illustrates a
 * concert card), for a page of
 * ids. One small RPC; until that function is deployed (or if it fails) the
 * map stays empty and the cards just show no count.
 */
let momentStatsRpcMissing = false;

export const fetchEventMomentStats = async (eventIds: string[]): Promise<Map<string, MomentStats>> => {
  const stats = new Map<string, MomentStats>();
  if (eventIds.length === 0 || momentStatsRpcMissing) return stats;
  const { data, error } = await supabase.rpc('get_event_moment_stats', { p_event_ids: eventIds });
  if (error) {
    // PGRST202: not in the schema cache yet. Do not ask again this session.
    if (error.code === 'PGRST202' || error.code === '42883') momentStatsRpcMissing = true;
    return stats;
  }
  for (const row of (data || []) as any[]) {
    const count = Number(row.moment_count ?? 0);
    if (!row.event_id || !(count > 0)) continue;
    stats.set(String(row.event_id), { count });
  }
  return stats;
};

export const fetchEventCardById = async (eventId: string) => {
  const rows = await fetchEventCards({ eventId });
  const card = rows[0] ?? null;
  // An opened concert is kept across restarts: it opens at once next time.
  if (card) writeCache(eventCacheKey(card.id), card);
  return card;
};

// The upload screen's concert picker: what a row shows (artist, venue, date),
// what detection needs (starts_at, ends_at, the venue's coordinates to compare
// with where the media was taken, on the device) and its poster (R2 thumbnail
// and card size, the original until it is mirrored).
const UPLOAD_CANDIDATE_SELECT = `
  id,name,starts_at,ends_at,timezone,city,image_url,poster_thumb_url,poster_url,latitude,longitude,
  venue_place:venue_places!events_venue_place_id_fkey (id,name,city,latitude,longitude),
  event_artists (
    billing_order,is_headliner,
    artist:artists!event_artists_artist_id_fkey (id,name)
  )
`;

/**
 * Concerts in the window, every city, as slim cards. They are not written to
 * the card cache (the concert page needs the full card): use
 * fetchEventCardById for anything beyond the picker.
 */
export const fetchUploadCandidates = async (options: { startIso: string; endIso: string }): Promise<EventListItem[]> => {
  const rows: any[] = [];
  for (let from = 0; ; from += MAX_ROWS) {
    const { data, error } = await supabase
      .from('events')
      .select(UPLOAD_CANDIDATE_SELECT)
      .eq('status', 'published')
      .gte('starts_at', options.startIso)
      .lte('starts_at', options.endIso)
      .order('starts_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + MAX_ROWS - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < MAX_ROWS) break;
  }
  return rows.map(mapEventCard);
};

/**
 * Concerts that already started (or start within a day) found by name,
 * whenever they were: title, artist on the bill, venue or city, every word
 * (search_upload_concerts, 20261231190000). Slim cards, newest first. For the
 * upload screen, whose date window does not reach an old concert or media
 * without a reliable date. Until the function is deployed: the title only
 * (accents must match).
 */
export const searchPastConcerts = async (query: string, limit = 20): Promise<EventListItem[]> => {
  const text = query.trim().slice(0, 80);
  if (text.replace(/[^\p{L}\p{N}]+/gu, '').length < 2) return [];
  const { data: found, error: searchError } = await supabase.rpc('search_upload_concerts', { p_query: text, p_limit: limit });
  const missing = searchError && (searchError.code === 'PGRST202' || searchError.code === '42883');
  if (searchError && !missing) throw searchError;
  let request = supabase.from('events').select(UPLOAD_CANDIDATE_SELECT).eq('status', 'published');
  if (missing) {
    const words = text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').join('%');
    request = request.ilike('name', `%${words}%`).lte('starts_at', new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
  } else {
    const ids = ((found as { id: string }[] | null) || []).map(row => String(row.id));
    if (ids.length === 0) return [];
    request = request.in('id', ids);
  }
  const { data, error } = await request.order('starts_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data || []).map(mapEventCard);
};

/** Concerts of followed artists, venues and festivals in the window, any city. */
export const fetchFollowedEventCards = async (options: {
  artistIds: string[];
  venueIds: string[];
  festivalIds: string[];
  startIso: string;
  endIso: string;
}) => {
  const { artistIds, venueIds, festivalIds, startIso, endIso } = options;
  if (artistIds.length === 0 && venueIds.length === 0 && festivalIds.length === 0) return [];
  let artistEventIds: string[] = [];
  if (artistIds.length > 0) {
    // Which concerts in the window list a followed artist: ids only.
    const { data, error } = await supabase
      .from('event_artists')
      .select('event_id,events!inner(starts_at,status)')
      .in('artist_id', artistIds)
      .eq('events.status', 'published')
      .gte('events.starts_at', startIso)
      .lte('events.starts_at', endIso);
    if (error) throw error;
    artistEventIds = [...new Set((data || []).map((row: any) => String(row.event_id)))];
  }
  return fetchEventCards({ startIso, endIso, anyOf: { eventIds: artistEventIds, venueIds, festivalIds } });
};

export type UpcomingCity = { name: string; count: number; latitude: number | null; longitude: number | null };

// Set once the RPC is known to be missing, so the fallback does not pay a
// failed round trip every time.
let citiesRpcMissing = false;

const sortCities = (cities: UpcomingCity[]) =>
  cities.sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, 'es'));

/** get_upcoming_cities rows → the city picker's list, busiest first. */
export const mapCityRows = (rows: any[]): UpcomingCity[] =>
  sortCities(
    rows
      .map(row => ({
        name: String(row?.city ?? '').trim(),
        count: Number(row?.event_count ?? 0),
        latitude: toCoordinate(row?.latitude),
        longitude: toCoordinate(row?.longitude),
      }))
      .filter(city => city.name),
  );

const fetchUpcomingCitiesFallback = async (startIso: string, endIso: string) => {
  const counts = new Map<string, { name: string; count: number; latSum: number; lngSum: number; geo: number }>();
  for (let from = 0; ; from += MAX_ROWS) {
    const { data, error } = await supabase
      .from('events')
      .select('city,venue_place:venue_places!events_venue_place_id_fkey(city,latitude,longitude)')
      .eq('status', 'published')
      .gte('starts_at', startIso)
      .lte('starts_at', endIso)
      .order('id', { ascending: true })
      .range(from, from + MAX_ROWS - 1);
    if (error) throw error;
    for (const row of (data || []) as any[]) {
      const venue = Array.isArray(row.venue_place) ? row.venue_place[0] : row.venue_place;
      const name = String(row.city || venue?.city || '').trim();
      if (!name) continue;
      const key = name.toLocaleLowerCase('es');
      const current = counts.get(key) || { name, count: 0, latSum: 0, lngSum: 0, geo: 0 };
      current.count += 1;
      const lat = toCoordinate(venue?.latitude);
      const lng = toCoordinate(venue?.longitude);
      if (lat !== null && lng !== null) {
        current.latSum += lat;
        current.lngSum += lng;
        current.geo += 1;
      }
      counts.set(key, current);
    }
    if (!data || data.length < MAX_ROWS) break;
  }
  return sortCities(
    [...counts.values()].map(city => ({
      name: city.name,
      count: city.count,
      latitude: city.geo ? city.latSum / city.geo : null,
      longitude: city.geo ? city.lngSum / city.geo : null,
    })),
  );
};

/**
 * Cities with published concerts in the window, busiest first, each with a
 * representative point (the average of its venues). One small RPC; until that
 * function is deployed, a slim select aggregated here.
 */
export const fetchUpcomingCities = async (startIso: string, endIso: string): Promise<UpcomingCity[]> => {
  if (!citiesRpcMissing) {
    const { data, error } = await supabase.rpc('get_upcoming_cities', { p_from: startIso, p_to: endIso });
    if (!error) return mapCityRows((data || []) as any[]);
    citiesRpcMissing = true;
  }
  return fetchUpcomingCitiesFallback(startIso, endIso);
};

// The map only needs enough to place one pin per venue and list its concerts.
// Venues and artist photos are read once on their own instead of being
// repeated inside every concert.
// The app runs on https: an http:// image is blocked as mixed content.
const httpsOnly = (url: string | null | undefined) => (url && url.startsWith('https://') ? url : null);

const MAP_EVENT_SELECT = `
  id,name,starts_at,time_tbc,city,venue_place_id,image_url,poster_thumb_url,poster_url,
  event_artists (
    billing_order,is_headliner,
    artist:artists!event_artists_artist_id_fkey (id,name)
  )
`;

export type MapEvent = {
  id: string;
  name: string;
  starts_at: string;
  /** The day is known, the time is not (starts_at is anchored at 20:00). */
  time_tbc?: boolean;
  city: string;
  cover_image_url: string | null;
  /** The concert's own poster: R2 thumbnail, card size, then the https original. Never a fan photo. */
  cover_sources: string[];
  venue: { id: string; name: string; latitude: number; longitude: number } | null;
  artist: { id: string; name: string; avatar_url: string | null } | null;
  artist_ids: string[];
  artist_names: string[];
};

type MapVenue = { id: string; name: string; latitude: number; longitude: number };

export const mapMapEvent = (
  row: any,
  venues: Map<string, MapVenue>,
  artistImages: Map<string, string>,
): MapEvent => {
  const lineup = [...(row.event_artists || [])]
    .filter((entry: any) => entry?.artist?.id)
    .sort((left: any, right: any) =>
      Number(Boolean(right.is_headliner)) - Number(Boolean(left.is_headliner))
      || Number(left.billing_order ?? 0) - Number(right.billing_order ?? 0));
  const primary = lineup[0]?.artist ?? null;
  const venue = row.venue_place_id ? venues.get(String(row.venue_place_id)) ?? null : null;

  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    starts_at: String(row.starts_at ?? ''),
    ...(row.time_tbc === true ? { time_tbc: true } : {}),
    city: String(row.city ?? ''),
    // Always the concert's poster, never a fan photo: our R2 copies (small,
    // then card size) and, until it is mirrored, the original if it is https.
    cover_image_url: httpsOnly(row.poster_url) ?? httpsOnly(row.image_url),
    // The heavy original only while there is no R2 copy yet.
    cover_sources: uniqueImageUrls([
      row.poster_thumb_url,
      row.poster_url,
      row.poster_thumb_url || row.poster_url ? null : httpsOnly(row.image_url),
    ]),
    venue,
    artist: primary
      ? { id: String(primary.id), name: String(primary.name ?? ''), avatar_url: artistImages.get(String(primary.id)) ?? null }
      : null,
    artist_ids: lineup.map((entry: any) => String(entry.artist.id)),
    artist_names: lineup.map((entry: any) => String(entry.artist.name ?? '')),
  };
};

const fetchAllPages = async (page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>) => {
  const rows: any[] = [];
  for (let from = 0; ; from += MAX_ROWS) {
    const { data, error } = await page(from, from + MAX_ROWS - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < MAX_ROWS) break;
  }
  return rows;
};

const fetchMapVenues = async () => {
  const rows = await fetchAllPages((from, to) =>
    supabase
      .from('venue_places')
      .select('id,name,latitude,longitude')
      .not('latitude', 'is', null)
      .not('longitude', 'is', null)
      .order('id', { ascending: true })
      .range(from, to),
  );
  const venues = new Map<string, MapVenue>();
  for (const row of rows) {
    const latitude = toCoordinate(row.latitude);
    const longitude = toCoordinate(row.longitude);
    if (!row.id || latitude === null || longitude === null) continue;
    venues.set(String(row.id), { id: String(row.id), name: String(row.name ?? ''), latitude, longitude });
  }
  return venues;
};

// Artists' own published photos (their profile's media), newest first: the
// sheet's thumbnail when a concert has no poster.
const fetchArtistImages = async () => {
  const rows = await fetchAllPages((from, to) =>
    supabase
      .from('media_assets')
      .select('secure_url,thumbnail_url,created_at,subject:subjects!inner(artist_id)')
      .eq('kind', 'image')
      .eq('status', 'published')
      .not('subject.artist_id', 'is', null)
      .order('created_at', { ascending: false })
      .range(from, to),
  );
  const images = new Map<string, string>();
  for (const row of rows) {
    const subject = Array.isArray(row.subject) ? row.subject[0] : row.subject;
    const artistId = subject?.artist_id ? String(subject.artist_id) : null;
    const url = row.thumbnail_url ?? row.secure_url ?? null;
    if (artistId && url && !images.has(artistId)) images.set(artistId, url);
  }
  return images;
};

/**
 * Published events for the map: from the start of today on (or every date
 * with includePast), up to endIso when given.
 */
export const fetchMapEvents = async (options: { includePast?: boolean; endIso?: string } = {}) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const [rows, venues, artistImages] = await Promise.all([
    fetchAllPages((from, to) => {
      let query = supabase.from('events').select(MAP_EVENT_SELECT).eq('status', 'published');
      if (!options.includePast) query = query.gte('starts_at', startOfToday.toISOString());
      if (options.endIso) query = query.lte('starts_at', options.endIso);
      return query.order('starts_at', { ascending: true }).order('id', { ascending: true }).range(from, to);
    }),
    fetchMapVenues(),
    fetchArtistImages(),
  ]);
  return rows.map(row => mapMapEvent(row, venues, artistImages));
};

// ---------------------------------------------------------------------------
// Inicio in two requests: get_inicio_public and get_inicio_personal (see
// supabase/migrations/20261130183000_inicio_bundle_rpcs.sql). Every section
// of Inicio reads a slice of one of them instead of asking on its own.

/** A festival row (v_subject_festivals columns) → Festival. */
export const mapFestivalRow = (row: any): Festival => ({
  id: row.festival_id,
  subjectId: row.subject_id,
  name: row.name,
  editionYear: row.edition_year ?? null,
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  city: row.city,
  venuePlaceId: row.venue_place_id ?? null,
  description: row.description ?? null,
  websiteUrl: row.website_url ?? null,
  instagramUrl: row.instagram_url ?? null,
  coverImageUrl: row.cover_image_url ?? null,
  coverCredit: row.cover_credit ?? null,
  setCount: row.set_count ?? 0,
});

export const FESTIVAL_COLUMNS =
  'festival_id,subject_id,name,edition_year,starts_on,ends_on,city,venue_place_id,description,website_url,instagram_url,cover_image_url,cover_credit,set_count';

const madridToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

/** Rows of the festivals not over yet, soonest first. */
export const fetchUpcomingFestivalRows = async (limit = 12) => {
  const { data, error } = await supabase
    .from('v_subject_festivals')
    .select(FESTIVAL_COLUMNS)
    .eq('status', 'published')
    .gte('ends_on', madridToday())
    .order('starts_on', { ascending: true })
    .limit(limit);
  return { rows: (data || []) as any[], error };
};

/** The followed artists, venues and festivals (v_subject_* rows), alphabetical. */
export const mapFollowedEntities = (rows: { artists?: any[] | null; venues?: any[] | null; festivals?: any[] | null }) => {
  const list: FollowedEntity[] = [
    ...(rows.artists || []).map((row: any) => ({
      subjectId: String(row.subject_id),
      kind: 'artist' as const,
      id: String(row.id),
      name: String(row.name ?? ''),
      imageUrl: row.avatar_url ?? null,
      city: row.city ?? null,
    })),
    ...(rows.venues || []).map((row: any) => ({
      subjectId: String(row.subject_id),
      kind: 'venue' as const,
      id: String(row.id),
      name: String(row.name ?? ''),
      imageUrl: row.cover_image_url ?? (row.photos || [])[0] ?? null,
      city: row.city ?? null,
    })),
    ...(rows.festivals || []).map((row: any) => ({
      subjectId: String(row.subject_id),
      kind: 'festival' as const,
      id: String(row.id),
      name: String(row.name ?? ''),
      imageUrl: row.cover_image_url ?? null,
      city: row.city ?? null,
    })),
  ];
  // Callers reorder by upcoming concerts; alphabetical keeps it stable.
  return list.sort((left, right) => left.name.localeCompare(right.name, 'es'));
};

/**
 * One request for everyone who asks at the same moment: several sections
 * (or a forced refresh from each of them, on resume or back online) reading
 * the same bundle share the request already running instead of each sending
 * their own.
 */
const sharedLoads = new Map<string, { promise: Promise<unknown>; startedAt: number }>();

export const shareInFlight = <T>(key: string, load: () => Promise<T>, windowMs = 3_000): Promise<T> => {
  const current = sharedLoads.get(key);
  if (current && Date.now() - current.startedAt < windowMs) return current.promise as Promise<T>;
  const promise = load();
  const entry = { promise, startedAt: Date.now() };
  sharedLoads.set(key, entry);
  const done = () => {
    if (sharedLoads.get(key) === entry) sharedLoads.delete(key);
  };
  promise.then(done, done);
  return promise;
};

/** The next load for this key starts its own request (after a change, a copy read before it will not do). */
export const forgetSharedLoad = (key: string) => {
  sharedLoads.delete(key);
};

/** The shared request running now for this key, if any. */
export const pendingSharedLoad = <T>(key: string) => (sharedLoads.get(key)?.promise as Promise<T> | undefined) ?? null;

/** Any shared request running now whose key starts with `prefix`. */
export const pendingSharedLoadByPrefix = <T>(prefix: string) => {
  for (const [key, entry] of sharedLoads) if (key.startsWith(prefix)) return entry.promise as Promise<T>;
  return null;
};

/** The shared-request key of Inicio's public bundle; without the city, the prefix of every city's. */
export const inicioPublicLoadKey = (options: { startIso: string; endIso: string; city?: string | null }) =>
  `inicio:public:${options.startIso}:${options.endIso}:${options.city === undefined ? '' : cityKeyOf(options.city)}`;

const isMissingFunction =(error: { code?: string } | null) =>
  Boolean(error && (error.code === 'PGRST202' || error.code === '42883'));

const cardsOf = (rows: unknown): EventListItem[] => {
  const cards = (Array.isArray(rows) ? rows : []).map(mapEventCard);
  // Any listed concert opens instantly (in memory only: the lists are what
  // the persistent cache keeps).
  for (const card of cards) writeCache(eventCacheKey(card.id), card, { persist: false });
  return cards;
};

const idsOf = (values: unknown): string[] =>
  (Array.isArray(values) ? values : []).map(value => (value == null ? '' : String(value))).filter(Boolean);

const cityKeyOf = (city?: string | null) => (city ? city.trim().toLocaleLowerCase('es') : '');

export type InicioPublic = { cities: UpcomingCity[]; events: EventListItem[]; festivals: Festival[] };

/** get_inicio_public's JSON → the shapes the sections already use. */
export const mapInicioPublic = (json: any): InicioPublic => ({
  cities: mapCityRows(Array.isArray(json?.cities) ? json.cities : []),
  events: cardsOf(json?.events),
  festivals: (Array.isArray(json?.festivals) ? json.festivals : []).map(mapFestivalRow),
});

let inicioPublicRpcMissing = false;

/**
 * Inicio for anyone, one request: the cities with concerts in the window,
 * the city's concerts (every city without one) and the upcoming festivals.
 * Until the function is deployed, the three queries it replaces.
 */
export const fetchInicioPublic = (options: { startIso: string; endIso: string; city?: string | null }) =>
  shareInFlight(inicioPublicLoadKey({ ...options, city: options.city ?? null }), async (): Promise<InicioPublic> => {
    const city = options.city?.trim() || null;
    if (!inicioPublicRpcMissing) {
      const { data, error } = await supabase.rpc('get_inicio_public', {
        p_from: options.startIso,
        p_to: options.endIso,
        p_city: city,
      });
      if (!error) return mapInicioPublic(data);
      if (!isMissingFunction(error)) throw error;
      inicioPublicRpcMissing = true;
    }
    const [cities, events, festivals] = await Promise.all([
      fetchUpcomingCities(options.startIso, options.endIso),
      fetchEventCards({ startIso: options.startIso, endIso: options.endIso, city: city || undefined }),
      fetchUpcomingFestivalRows(),
    ]);
    return { cities, events, festivals: festivals.rows.map(mapFestivalRow) };
  });

export type InicioAttendance = { event_id: string; status: 'going' | 'attended'; created_at: string };

export type InicioPerson = {
  id: string;
  subjectId: string | null;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

export type InicioPersonal = {
  /** «Voy» and «Estuve», newest first (up to 200). */
  attendance: InicioAttendance[];
  /** Saved concerts. */
  saves: string[];
  /** Every subject id they follow (artists, venues, festivals, people). */
  follows: string[];
  /** The followed artists, venues and festivals. */
  entities: FollowedEntity[];
  /** The people they follow. */
  people: InicioPerson[];
  /** Upcoming «Voy» of the people they follow (friends_going). */
  friendsGoing: FriendGoing[];
  /** Concerts they uploaded moments to. */
  postEventIds: string[];
  /** Concerts in the window of what they follow, any city. */
  followedEventIds: string[];
  /** One card per concert above. */
  events: EventListItem[];
};

/** get_inicio_personal's JSON → the shapes the sections already use. */
export const mapInicioPersonal = (json: any): InicioPersonal => ({
  attendance: (Array.isArray(json?.attendance) ? json.attendance : [])
    .filter((row: any) => row?.event_id && (row.status === 'going' || row.status === 'attended'))
    .map((row: any) => ({ event_id: String(row.event_id), status: row.status, created_at: String(row.created_at ?? '') })),
  saves: idsOf(json?.saves),
  follows: idsOf(json?.follows),
  entities: mapFollowedEntities({ artists: json?.artists, venues: json?.venues, festivals: json?.festivals }),
  people: (Array.isArray(json?.people) ? json.people : []).map((row: any) => ({
    id: String(row.id),
    subjectId: row.subject_id ? String(row.subject_id) : null,
    name: personName(row),
    username: row.username ?? null,
    avatarUrl: row.avatar_url ?? null,
  })),
  friendsGoing: (Array.isArray(json?.friends_going) ? json.friends_going : []).map((row: any) => ({
    eventId: String(row.event_id),
    startsAt: String(row.starts_at ?? ''),
    friendId: String(row.friend_id),
    name: personName(row),
    username: row.username ?? null,
    avatarUrl: row.avatar_url ?? null,
  })),
  postEventIds: idsOf(json?.post_event_ids),
  followedEventIds: idsOf(json?.followed_event_ids),
  events: cardsOf(json?.events),
});

const rowsOrThrow = <T>(result: { data: T[] | null; error: unknown }) => {
  if (result.error) throw result.error;
  return result.data || [];
};

/** Cards for many ids: requests of at most 150 ids (URL length), soonest first. */
const fetchCardsByIds = async (ids: string[]) => {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += 150) chunks.push(unique.slice(index, index + 150));
  const pages = await Promise.all(chunks.map(chunk => fetchEventCards({ eventIds: chunk })));
  return pages.flat();
};

// Before get_inicio_personal is deployed: the queries it replaces.
const fetchInicioPersonalFallback = async (userId: string, startIso: string, endIso: string): Promise<InicioPersonal> => {
  const [subject, attendance, saves, posts, friends] = await Promise.all([
    supabase.from('subjects').select('id').eq('type', 'user').eq('profile_id', userId).maybeSingle(),
    supabase
      .from('event_attendance')
      .select('event_id,status,created_at')
      .eq('profile_id', userId)
      .in('status', ['going', 'attended'])
      .order('created_at', { ascending: false })
      .limit(200),
    supabase.from('event_saves').select('event_id').eq('profile_id', userId).order('created_at', { ascending: false }).limit(500),
    supabase.from('posts').select('event_id').eq('author_id', userId).order('created_at', { ascending: false }).limit(1000),
    supabase.rpc('friends_going', { p_from: startIso, p_to: null, p_friend: null, p_event: null }),
  ]);
  if (subject.error) throw subject.error;
  const mySubjectId = (subject.data as { id?: string } | null)?.id ?? null;
  const follows = mySubjectId
    ? rowsOrThrow(await supabase.from('follows').select('target_subject_id').eq('follower_subject_id', mySubjectId)).map(
        (row: any) => String(row.target_subject_id),
      )
    : [];
  const [artists, venues, festivals, people] = follows.length
    ? await Promise.all([
        supabase.from('v_subject_artists').select('subject_id,id,name,city,avatar_url').in('subject_id', follows),
        supabase.from('v_subject_venues').select('subject_id,id,name,city,photos,cover_image_url').in('subject_id', follows),
        supabase.from('v_subject_festivals').select('subject_id,id,name,city,cover_image_url').in('subject_id', follows),
        supabase
          .from('subjects')
          .select('id, profile:profiles!subjects_profile_id_fkey(id, username, display_name, avatar_url)')
          .eq('type', 'user')
          .in('id', follows),
      ])
    : [null, null, null, null];
  const artistRows = artists ? rowsOrThrow(artists) : [];
  const venueRows = venues ? rowsOrThrow(venues) : [];
  const festivalRows = festivals && !festivals.error ? festivals.data || [] : [];
  const personRows = (people && !people.error ? people.data || [] : [])
    .map((row: any) => {
      const profile = Array.isArray(row.profile) ? row.profile[0] : row.profile;
      return profile ? { ...profile, subject_id: row.id } : null;
    })
    .filter((row: any) => row && row.id !== userId);
  const followed = await fetchFollowedEventCards({
    artistIds: artistRows.map((row: any) => String(row.id)),
    venueIds: venueRows.map((row: any) => String(row.id)),
    festivalIds: festivalRows.map((row: any) => String(row.id)),
    startIso,
    endIso,
  });
  const attendanceRows = rowsOrThrow(attendance);
  const saveIds = rowsOrThrow(saves).map((row: any) => String(row.event_id));
  const postIds = [...new Set(rowsOrThrow(posts).map((row: any) => (row.event_id ? String(row.event_id) : '')).filter(Boolean))].slice(0, 300);
  const friendRows = friends.error ? [] : ((friends.data || []) as any[]);
  const cards = await fetchCardsByIds([
    ...attendanceRows.map((row: any) => String(row.event_id)),
    ...saveIds,
    ...postIds,
    ...friendRows.map(row => String(row.event_id)),
  ]);
  const byId = new Map([...cards, ...followed].map(card => [card.id, card]));
  return {
    ...mapInicioPersonal({
      attendance: attendanceRows,
      saves: saveIds,
      follows,
      artists: artistRows,
      venues: venueRows,
      festivals: festivalRows,
      people: personRows,
      friends_going: friendRows,
      post_event_ids: postIds,
      followed_event_ids: followed.map(card => card.id),
    }),
    events: [...byId.values()].sort(
      (left, right) => left.starts_at.localeCompare(right.starts_at) || left.id.localeCompare(right.id),
    ),
  };
};

let inicioPersonalRpcMissing = false;

/**
 * Inicio for the signed-in viewer, one request: their «Voy», saved concerts,
 * follows (and what is behind them), the plans of the people they follow,
 * the concerts they uploaded to and one card per concert those refer to.
 */
export const inicioPersonalLoadKey = (options: { userId: string; startIso: string; endIso: string }) =>
  `inicio:personal:${options.userId}:${options.startIso}:${options.endIso}`;

export const fetchInicioPersonal = (options: { userId: string; startIso: string; endIso: string }) =>
  shareInFlight(inicioPersonalLoadKey(options), async (): Promise<InicioPersonal> => {
    if (!inicioPersonalRpcMissing) {
      const { data, error } = await supabase.rpc('get_inicio_personal', { p_from: options.startIso, p_to: options.endIso });
      if (!error) return mapInicioPersonal(data);
      if (!isMissingFunction(error)) throw error;
      inicioPersonalRpcMissing = true;
    }
    return fetchInicioPersonalFallback(options.userId, options.startIso, options.endIso);
  });
