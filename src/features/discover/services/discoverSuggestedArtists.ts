import { supabase } from '../../../lib/supabase';
import { cached } from '../../../lib/requestCache';
import { calculateDistanceKm, toNumber } from '../../events/utils';
import { genreKey, readTastes } from '../../agenda/agendaPrefs';
import { DiscoverArtist, StyleShelf, SuggestedArtists, SuggestedSection } from '../types';
import { looksLikeEventName } from '../artistNames';

const SECTION_LIMIT = 9;
const STYLE_LIMIT = 30;
const NEARBY_RADIUS_KM = 50;

const dateWindow = () => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const endOfWindow = new Date(startOfToday);
  endOfWindow.setDate(endOfWindow.getDate() + 21);
  endOfWindow.setHours(23, 59, 59, 999);
  const endOfWeek = new Date(startOfToday);
  endOfWeek.setDate(endOfWeek.getDate() + 7);
  endOfWeek.setHours(23, 59, 59, 999);
  return { startOfToday, endOfWindow, endOfWeek };
};

const mapArtist = (row: any): DiscoverArtist => ({
  id: row.artist_id,
  subject_id: row.subject_id,
  name: row.name,
  avatar_url: row.avatar_url,
  city: row.city,
  genres: row.genres || [],
});

const fetchArtistsByIds = async (artistIds: string[]) => {
  if (artistIds.length === 0) return new Map<string, DiscoverArtist>();
  const uniqueSorted = Array.from(new Set(artistIds)).sort();
  const data = await cached(
    `artists:by_ids:${uniqueSorted.join(',')}`,
    async () => {
      const { data, error } = await supabase
        .from('v_subject_artists')
        // What the grid shows: a portrait, a name and the follow button.
        .select('artist_id,subject_id,name,avatar_url')
        .in('artist_id', uniqueSorted);
      if (error) throw error;
      return data || [];
    },
    { ttlMs: 60_000 }
  );
  return new Map((data as any[]).map(row => [row.artist_id as string, mapArtist(row)]));
};

// Just what the shelves need: where and when, and who plays. The full card
// select (posters, venue details, media) is several times heavier.
const AGENDA_SELECT = `
  starts_at,latitude,longitude,genres,
  venue_place:venue_places!events_venue_place_id_fkey (latitude,longitude),
  event_artists ( artist:artists!event_artists_artist_id_fkey (id,name,image_url,genres) )
`;

type AgendaRow = {
  starts_at: string;
  latitude: number | string | null;
  longitude: number | string | null;
  genres: string[] | null;
  venue_place: { latitude: number | string | null; longitude: number | string | null } | null;
  event_artists: Array<{
    artist: { id: string; name: string; image_url: string | null; genres: string[] | null } | null;
  }> | null;
};

// PostgREST caps a response at 1000 rows; the agenda is read in pages.
const MAX_ROWS = 1000;

const fetchAgenda = (startIso: string, endIso: string) =>
  cached(
    `discover:agenda:${startIso}:${endIso}`,
    async () => {
      const rows: AgendaRow[] = [];
      for (let from = 0; ; from += MAX_ROWS) {
        const { data, error } = await supabase
          .from('events')
          .select(AGENDA_SELECT)
          .eq('status', 'published')
          .gte('starts_at', startIso)
          .lte('starts_at', endIso)
          .order('id', { ascending: true })
          .range(from, from + MAX_ROWS - 1);
        if (error) throw error;
        rows.push(...((data || []) as unknown as AgendaRow[]));
        if (!data || data.length < MAX_ROWS) break;
      }
      return rows;
    },
    { ttlMs: 60_000 }
  );

type ArtistStats = {
  id: string;
  concerts: number;
  weekConcerts: number;
  nearConcerts: number;
  hasPhoto: boolean;
  styles: Set<string>;
};

// Who plays in the next three weeks, and how: every shelf of Explorar is
// cut from this one pass over the agenda.
const collectArtists = (
  events: AgendaRow[],
  endOfWeek: Date,
  location: { lat: number; lng: number } | null | undefined
) => {
  const stats = new Map<string, ArtistStats>();
  for (const event of events) {
    const lat = toNumber(event.latitude ?? event.venue_place?.latitude ?? null);
    const lng = toNumber(event.longitude ?? event.venue_place?.longitude ?? null);
    const near =
      Boolean(location) && lat !== null && lng !== null
        && calculateDistanceKm(location!.lat, location!.lng, lat, lng) <= NEARBY_RADIUS_KM;
    const thisWeek = new Date(event.starts_at) <= endOfWeek;
    for (const entry of event.event_artists || []) {
      const artist = entry.artist;
      if (!artist?.id || looksLikeEventName(artist.name)) continue;
      const current = stats.get(artist.id) || {
        id: artist.id,
        concerts: 0,
        weekConcerts: 0,
        nearConcerts: 0,
        hasPhoto: Boolean(artist.image_url),
        styles: new Set<string>(),
      };
      current.concerts += 1;
      if (thisWeek) current.weekConcerts += 1;
      if (near) current.nearConcerts += 1;
      // The artist's own styles; a local act Deezer does not know borrows
      // the night's.
      for (const style of artist.genres?.length ? artist.genres : event.genres || []) current.styles.add(style);
      stats.set(artist.id, current);
    }
  }
  return [...stats.values()];
};

const isMissingFunction = (error: { code?: string | null; message?: string | null }) =>
  error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '');

// Set once get_discover_artist_stats is known to be missing, so the fallback
// does not pay a failed round trip every time.
let statsRpcMissing = false;

// The same counts, made by the database: a few KB instead of the agenda.
// Null when the function is not deployed yet.
const fetchArtistStats = async (
  startIso: string,
  endIso: string,
  endOfWeek: Date,
  location: { lat: number; lng: number } | null | undefined
): Promise<ArtistStats[] | null> => {
  if (statsRpcMissing) return null;
  const rows = await cached(
    `discover:artist_stats:${startIso}:${endIso}:${location ? `${location.lat.toFixed(4)},${location.lng.toFixed(4)}` : '-'}`,
    async () => {
      const { data, error } = await supabase.rpc('get_discover_artist_stats', {
        p_from: startIso,
        p_to: endIso,
        p_week_end: endOfWeek.toISOString(),
        p_lat: location?.lat ?? null,
        p_lng: location?.lng ?? null,
        p_radius_km: NEARBY_RADIUS_KM,
      });
      if (error) {
        // Only "the function does not exist" switches to the fallback for
        // good. A slow or dropped connection throws, so the query retries
        // instead of downloading the whole agenda on the same bad network.
        if (isMissingFunction(error)) return null;
        throw error;
      }
      return (data || []) as any[];
    },
    { ttlMs: 60_000 }
  );
  if (!rows) {
    statsRpcMissing = true;
    return null;
  }
  return rows
    .filter(row => row?.id && !looksLikeEventName(String(row.name ?? '')))
    .map(row => ({
      id: String(row.id),
      concerts: Number(row.total ?? 0),
      weekConcerts: Number(row.week ?? 0),
      nearConcerts: Number(row.near ?? 0),
      hasPhoto: Boolean(row.photo),
      styles: new Set<string>((row.styles || []).filter(Boolean)),
    }));
};

// A face sells a grid of portraits: artists with a photo go first.
const rank = (list: ArtistStats[], weight: (stats: ArtistStats) => number) =>
  list
    .filter(stats => weight(stats) > 0)
    .sort((left, right) => Number(right.hasPhoto) - Number(left.hasPhoto) || weight(right) - weight(left));

export const getSuggestedArtists = async (options?: {
  location?: { lat: number; lng: number } | null;
}): Promise<SuggestedArtists> => {
  const { startOfToday, endOfWindow, endOfWeek } = dateWindow();
  const startIso = startOfToday.toISOString();
  const endIso = endOfWindow.toISOString();
  const artists =
    (await fetchArtistStats(startIso, endIso, endOfWeek, options?.location))
    ?? collectArtists(await fetchAgenda(startIso, endIso), endOfWeek, options?.location);

  const near = options?.location ? rank(artists, stats => stats.nearConcerts).slice(0, SECTION_LIMIT) : [];
  const nearIds = new Set(near.map(stats => stats.id));
  const week = rank(artists, stats => (nearIds.has(stats.id) ? 0 : stats.weekConcerts)).slice(0, SECTION_LIMIT);

  // Styles with enough artists to fill a row, the user's tastes first.
  const tastes = readTastes();
  const byStyle = new Map<string, ArtistStats[]>();
  for (const stats of artists) {
    for (const style of stats.styles) byStyle.set(style, [...(byStyle.get(style) || []), stats]);
  }
  const styleOrder = [...byStyle.entries()]
    .filter(([, list]) => list.length >= 3)
    .sort(
      ([leftStyle, left], [rightStyle, right]) =>
        Number(tastes.includes(genreKey(rightStyle))) - Number(tastes.includes(genreKey(leftStyle)))
        || right.length - left.length
    );
  const shelves = styleOrder.map(([style, list]) => ({
    style,
    stats: rank(list, stats => (options?.location ? stats.nearConcerts * 10 : 0) + stats.concerts).slice(0, STYLE_LIMIT),
  }));

  const ids = [...near, ...week, ...shelves.flatMap(shelf => shelf.stats)].map(stats => stats.id);
  const byId = await fetchArtistsByIds(ids);
  const resolve = (list: ArtistStats[]) =>
    list.map(stats => byId.get(stats.id)).filter((artist): artist is DiscoverArtist => Boolean(artist?.subject_id));

  const sections: SuggestedSection<DiscoverArtist>[] = [];
  const nearItems = resolve(near);
  const weekItems = resolve(week);
  if (nearItems.length > 0) sections.push({ key: 'near_you', title: 'Tocan cerca de ti', items: nearItems });
  if (weekItems.length > 0) sections.push({ key: 'this_week', title: 'Tocan esta semana', items: weekItems });

  const styles: StyleShelf[] = shelves
    .map(shelf => ({ style: shelf.style, items: resolve(shelf.stats) }))
    .filter(shelf => shelf.items.length > 0);

  return { sections, styles };
};
