import { supabase } from '../api';
import { PostWithSetlist, EventSetlistEntry } from '../lib/types';
import { setlistService } from './setlist.service';
import { eventManagementService, mapSchedule, type EventSchedule } from './eventManagement.service';
import { mapFriends, type Friend } from './friends.service';
import { isTransientNetworkError } from '../lib/networkErrors';

/** What a concert page reads besides its card and its moments (get_event_page). */
export type EventPage = {
  setlist: EventSetlistEntry[];
  schedule: EventSchedule | null;
  canManage: boolean;
  /** Null for an anonymous viewer. */
  saved: boolean | null;
  attendance: 'going' | 'attended' | null;
  /**
   * `saved` and `attendance` are the signed-in viewer's real answer. False
   * for an anonymous viewer and when they could not be read (the page then
   * keeps what it knew instead of showing «not going»).
   */
  engagementKnown: boolean;
  momentCount: number | null;
  /** The people you follow who are going (or went). Empty signed out. */
  friends: Friend[];
};

// Same shape as setlistService.getEventSetlist (rows of event_setlist_items
// with performer and song).
const mapSetlistRow = (row: any): EventSetlistEntry =>
  ({
    event_id: row.event_id,
    ordinal: row.position,
    performer_artist_id: row.artist_id ?? null,
    song_id: row.song_id ?? null,
    song_title: row.title_override ?? row.song?.title ?? null,
    starts_offset_ms: row.performed_at_offset_seconds == null ? null : row.performed_at_offset_seconds * 1000,
    ends_offset_ms: null,
    created_at: row.created_at,
    source: row.source ?? null,
    source_url: row.source_url ?? null,
    created_by: row.created_by ?? null,
    ...(row.performer ? { performer: row.performer } : {}),
    ...(row.song ? { song: row.song } : {}),
  }) as EventSetlistEntry;

const ATTENDANCE = new Set(['going', 'attended']);

export const mapEventPage = (raw: unknown): EventPage => {
  const page = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const setlist = Array.isArray(page.setlist) ? page.setlist.map(mapSetlistRow) : [];
  setlist.sort((a, b) => a.ordinal - b.ordinal);
  const count = Number(page.moment_count);
  return {
    setlist,
    schedule: mapSchedule(page.schedule as Record<string, unknown> | null),
    canManage: page.can_manage === true,
    saved: typeof page.my_save === 'boolean' ? page.my_save : null,
    engagementKnown: typeof page.my_save === 'boolean',
    attendance: typeof page.my_attendance === 'string' && ATTENDANCE.has(page.my_attendance)
      ? (page.my_attendance as 'going' | 'attended')
      : null,
    momentCount: page.moment_count == null || !Number.isFinite(count) ? null : count,
    friends: mapFriends(page.friends),
  };
};

// Before the get_event_page migration is live: the separate reads it replaces.
const legacyEventPage = async (eventId: string, userId: string | null): Promise<EventPage> => {
  const [setlist, schedule, canManage, engagement] = await Promise.all([
    setlistService.getEventSetlist(eventId).catch(() => [] as EventSetlistEntry[]),
    eventManagementService.getSchedule(eventId).catch(() => null),
    userId ? eventManagementService.canManage(eventId).catch(() => false) : Promise.resolve(false),
    userId
      ? Promise.all([
          supabase.from('event_saves').select('event_id').eq('event_id', eventId).eq('profile_id', userId).limit(1),
          supabase.from('event_attendance').select('status').eq('event_id', eventId).eq('profile_id', userId).limit(1),
        ]).catch(() => null)
      : Promise.resolve(null),
  ]);
  const [saves, attendance] = engagement ?? [null, null];
  return {
    setlist,
    schedule,
    canManage,
    saved: userId ? Boolean(saves?.data && saves.data.length > 0) : null,
    attendance: (attendance?.data?.[0]?.status as 'going' | 'attended' | undefined) ?? null,
    engagementKnown: Boolean(userId && saves && attendance && !saves.error && !attendance.error),
    momentCount: null,
    friends: [],
  };
};

export const eventService = {
  async getEventPosts(eventId: string): Promise<PostWithSetlist[]> {
    const { data, error } = await supabase
      .from('posts')
      .select(`
        id,author_id,event_id,song_id,caption,captured_at,created_at,updated_at,
        media:media_assets!posts_media_asset_id_fkey (kind,secure_url,thumbnail_url),
        profiles:profiles!posts_author_id_fkey (id,username,display_name,avatar_url)
      `)
      .eq('event_id', eventId)
      .order('captured_at', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true });

    if (error) throw error;
    return (data || []).map((row: any) => ({
      ...row,
      user_id: row.author_id,
      actor_subject_id: null,
      event_offset_ms: null,
      performance_artist_id: null,
      song_title: null,
      media_url: row.media?.secure_url ?? '',
      media_type: row.media?.kind ?? 'image',
      thumbnail_url: row.media?.thumbnail_url ?? null,
      capture_source: null,
      resolved_song_id: row.song_id,
      resolved_song_title: null,
      resolved_performer_id: null,
      actor_name: row.profiles?.display_name ?? row.profiles?.username ?? null,
      actor_image_url: row.profiles?.avatar_url ?? null,
      actor_type: 'user',
    })) as PostWithSetlist[];
  },

  /** Setlist, schedule, can-manage and the viewer's save / attendance in one call. */
  async getEventPage(eventId: string, userId: string | null): Promise<EventPage> {
    // One call for everyone, signed in or not (migration 20261230170000 made
    // it answer anonymous visitors); the separate reads only if it fails.
    const { data, error } = await supabase.rpc('get_event_page', { p_event_id: eventId });
    // Offline or the server down: no answer at all, so what the page already
    // shows stays (the separate reads would fail the same way and come back
    // empty, as if the concert had no setlist and nobody were going).
    if (error && isTransientNetworkError(error)) throw error;
    if (error) return legacyEventPage(eventId, userId);
    return mapEventPage(data);
  },

  async getEventSetlist(eventId: string): Promise<EventSetlistEntry[]> {
    return setlistService.getEventSetlist(eventId);
  },

  async getSetlistEntryForOffset(eventId: string, offsetMs: number) {
    const entries = await setlistService.getEventSetlist(eventId);
    return [...entries]
      .filter(entry => entry.starts_offset_ms !== null && entry.starts_offset_ms <= offsetMs)
      .sort((left, right) => (right.starts_offset_ms ?? 0) - (left.starts_offset_ms ?? 0))[0] ?? null;
  }
};
