import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import type { EventSetlistEntry, PostWithSetlist } from '../../lib/types';
import { isExternalPost } from '../socialImport';
import { withoutBlocked } from '../blocks/blocking';
import { useBlockedUserIds } from '../blocks/useBlockedUsers';
import { buildConcertTimeline, type TimelineMoment } from './concertTimeline';

// The concert's moments for the multi-track player: the published posts of
// the event (v_event_posts_with_setlist) plus, per post, the media duration
// and size (media_assets), the like count and whether the viewer's own ♥ is in
// it (post_likes, same request) and the view count (post_views, through
// get_event_post_view_counts).

export const MOMENT_COLUMNS = [
  'id', 'user_id', 'event_id', 'media_type', 'media_url', 'thumbnail_url', 'caption', 'captured_at', 'created_at',
  'song_id', 'song_title', 'resolved_song_id', 'resolved_song_title', 'actor_name', 'actor_image_url', 'profiles',
  'source', 'external_url', 'external_id', 'external_author_handle', 'external_author_name',
].join(',');

// More than this and the oldest stay out; the player is built for hundreds.
const MAX_MOMENTS = 800;

type PostMeta = {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  likes: number;
  likedByMe: boolean;
  views: number | null;
};

const toNumber = (value: unknown) => {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
};

export const toTimelineMoment = (post: PostWithSetlist, meta?: PostMeta): TimelineMoment => ({
  id: post.id,
  userId: post.user_id,
  userName: post.profiles?.username || post.profiles?.display_name || post.actor_name || null,
  avatarUrl: post.profiles?.avatar_url ?? post.actor_image_url ?? null,
  mediaType: post.media_type === 'image' ? 'image' : 'video',
  mediaUrl: post.media_url,
  thumbnailUrl: post.thumbnail_url,
  external: isExternalPost(post),
  capturedAt: post.captured_at,
  createdAt: post.created_at,
  songId: post.resolved_song_id || post.song_id,
  durationSec: meta?.durationSec ?? null,
  width: meta?.width ?? null,
  height: meta?.height ?? null,
  likes: meta?.likes,
  likedByMe: meta?.likedByMe ?? false,
  views: meta?.views ?? null,
  post,
});

/**
 * Views per post of the concert, or null when the backend does not have
 * view counts yet (migration 20261110000100 not applied: the function is
 * missing) or the call fails. Then overlaps are decided by likes.
 */
export const fetchViewCounts = async (eventId: string): Promise<Map<string, number> | null> => {
  try {
    const { data, error } = await supabase.rpc('get_event_post_view_counts', { p_event_id: eventId });
    if (error || !Array.isArray(data)) return null;
    const counts = new Map<string, number>();
    for (const row of data as { post_id: string; views: number | string }[]) {
      counts.set(row.post_id, toNumber(row.views) ?? 0);
    }
    return counts;
  } catch {
    return null;
  }
};

const META_COLUMNS = 'id, media:media_assets(duration_seconds,width,height), post_likes(count)';

const viewerId = async () => {
  try {
    return (await supabase.auth.getSession()).data.session?.user?.id ?? null;
  } catch {
    return null;
  }
};

const fetchMeta = async (eventId: string): Promise<Map<string, PostMeta>> => {
  // Signed in, the same request also says which of those likes are yours
  // (the embed filtered to your own row), so the count and "did I like it"
  // are one snapshot and the number never drifts by one.
  const me = await viewerId();
  const posts = supabase
    .from('posts')
    .select(me ? `${META_COLUMNS}, mine:post_likes(profile_id)` : META_COLUMNS)
    .eq('event_id', eventId)
    .eq('status', 'published')
    .limit(MAX_MOMENTS);
  const [{ data, error }, views] = await Promise.all([
    me ? posts.eq('mine.profile_id', me) : posts,
    fetchViewCounts(eventId),
  ]);
  const meta = new Map<string, PostMeta>();
  // Durations and likes only refine the timeline: without them it still plays.
  if (error || !data) return meta;
  for (const row of data as any[]) {
    const media = Array.isArray(row.media) ? row.media[0] : row.media;
    const likes = Array.isArray(row.post_likes) ? row.post_likes[0]?.count : null;
    meta.set(row.id, {
      durationSec: toNumber(media?.duration_seconds),
      width: toNumber(media?.width),
      height: toNumber(media?.height),
      likes: toNumber(likes) ?? 0,
      likedByMe: Array.isArray(row.mine) && row.mine.length > 0,
      // Known counts: posts without a row have 0 views.
      views: views ? views.get(row.id) ?? 0 : null,
    });
  }
  return meta;
};

export const fetchConcertMoments = async (eventId: string): Promise<TimelineMoment[]> => {
  const [postsResult, meta] = await Promise.all([
    supabase
      .from('v_event_posts_with_setlist')
      .select(MOMENT_COLUMNS)
      .eq('event_id', eventId)
      .order('event_offset_ms', { ascending: true, nullsFirst: false })
      .limit(MAX_MOMENTS),
    fetchMeta(eventId),
  ]);
  if (postsResult.error) throw postsResult.error;
  return ((postsResult.data || []) as unknown as PostWithSetlist[]).map(post => toTimelineMoment(post, meta.get(post.id)));
};

export const useConcertMoments = (eventId: string) => {
  const [loaded, setMoments] = useState<TimelineMoment[]>([]);
  // The server already leaves out people who block each other (posts_read);
  // this drops someone blocked while the concert is open.
  const blocked = useBlockedUserIds();
  const moments = useMemo(() => withoutBlocked(loaded, blocked, moment => moment.userId), [loaded, blocked]);
  const [loading, setLoading] = useState(Boolean(eventId));
  const [error, setError] = useState('');

  useEffect(() => {
    if (!eventId) return undefined;
    let cancelled = false;
    setMoments([]);
    setLoading(true);
    setError('');
    fetchConcertMoments(eventId)
      .then(next => {
        if (!cancelled) setMoments(next);
      })
      .catch(() => {
        if (!cancelled) setError('No se han podido cargar los momentos.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  // A moment its author just deleted leaves at once.
  const removeMoment = useCallback((momentId: string) => {
    setMoments(previous => previous.filter(moment => moment.id !== momentId));
  }, []);

  // Reads them again without emptying the screen first (a new upload,
  // pull-to-refresh, back to the app). A failure keeps what is shown.
  const eventIdRef = useRef(eventId);
  eventIdRef.current = eventId;
  const reload = useCallback(async () => {
    const requested = eventIdRef.current;
    if (!requested) return;
    try {
      const next = await fetchConcertMoments(requested);
      if (eventIdRef.current === requested) {
        setMoments(next);
        setError('');
      }
    } catch {
      // Offline: keep the moments on screen.
    }
  }, []);

  return { moments, loading, error, removeMoment, reload };
};

/**
 * Builds the timeline and refines it with the real length of videos as the
 * player learns them (uploads without a stored duration start at the default).
 */
export const useConcertTimeline = (options: {
  moments: TimelineMoment[];
  setlist: EventSetlistEntry[];
  startsAt: string | null;
  endsAt: string | null;
  currentUserId: string | null;
}) => {
  const { moments, setlist, startsAt, endsAt, currentUserId } = options;
  const [measured, setMeasured] = useState<Record<string, number>>({});

  const reportDuration = useCallback((momentId: string, seconds: number) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    setMeasured(previous =>
      previous[momentId] !== undefined && Math.abs(previous[momentId] - seconds) < 0.5
        ? previous
        : { ...previous, [momentId]: seconds });
  }, []);

  const timeline = useMemo(() => {
    if (!startsAt) return null;
    const withDurations = moments.map(moment =>
      moment.durationSec || measured[moment.id] === undefined ? moment : { ...moment, durationSec: measured[moment.id] });
    return buildConcertTimeline({ moments: withDurations, setlist, startsAt, endsAt, currentUserId });
  }, [moments, measured, setlist, startsAt, endsAt, currentUserId]);

  return { timeline, reportDuration };
};
