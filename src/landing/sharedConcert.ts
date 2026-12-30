import { isUuid } from '../shared/shareLinks';
import { publicClient } from './waitlist';

// What the /c/<id> page shows of a shared concert, read with the anon key:
// only published concerts and public profiles come back (RLS).

export type SharedConcert = {
  id: string;
  name: string;
  startsAt: string;
  timeTbc: boolean;
  poster: string | null;
  venue: string | null;
  city: string | null;
};

export type SharedBy = { username: string; name: string; avatarUrl: string | null };

const https = (value: unknown) => (typeof value === 'string' && /^https:\/\//i.test(value.trim()) ? value.trim() : null);

export const fetchSharedConcert = async (id: string): Promise<SharedConcert | null> => {
  if (!publicClient || !isUuid(id)) return null;
  const { data, error } = await publicClient
    .from('events')
    .select('id,name,starts_at,time_tbc,image_url,poster_url,venue_place:venue_places!events_venue_place_id_fkey (name,city)')
    .eq('id', id)
    .eq('status', 'published')
    .maybeSingle();
  if (error || !data) return null;
  const place = (Array.isArray(data.venue_place) ? data.venue_place[0] : data.venue_place) as { name?: string | null; city?: string | null } | null;
  return {
    id: String(data.id),
    name: String(data.name || ''),
    startsAt: String(data.starts_at),
    timeTbc: Boolean(data.time_tbc),
    // The poster as the venue or the band published it, never a fan photo.
    poster: https(data.poster_url) ?? https(data.image_url),
    venue: place?.name ?? null,
    city: place?.city ?? null,
  };
};

export const fetchSharedBy = async (username: string): Promise<SharedBy | null> => {
  if (!publicClient) return null;
  const { data, error } = await publicClient
    .from('profiles')
    .select('username,display_name,avatar_url')
    .eq('username', username)
    .maybeSingle();
  if (error || !data) return null;
  const handle = String(data.username ?? username);
  return {
    username: handle,
    name: String(data.display_name || '').trim() || `@${handle}`,
    avatarUrl: https(data.avatar_url),
  };
};
