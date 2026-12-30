import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import type { EventSetlistEntry, PostWithSetlist } from '../../lib/types';
import { isExternalPost } from '../socialImport';
import { withoutBlocked } from '../blocks/blocking';
import { useBlockedUserIds } from '../blocks/useBlockedUsers';
import { buildConcertTimeline, type TimelineMoment } from './concertTimeline';
import { getPersistViewer } from '../../lib/persistentCache';

// The concert's moments for the multi-track player: the published posts of
// the event (v_event_posts_with_setlist) plus, per post, the media duration
// and size (media_assets) and the like count with whether the viewer's own ♥
// is in it (post_likes, same request).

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
  post,
});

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
  const { data, error } = await (me ? posts.eq('mine.profile_id', me) : posts);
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

// The moments of the concerts opened this session, per viewer (their own ♥
// and who they block are in them): going back into a concert shows its reel
// at once and the request only refreshes it. Memory only, a few concerts.
const MAX_REMEMBERED = 12;
const remembered = new Map<string, TimelineMoment[]>();
const rememberKey = (eventId: string) => `${getPersistViewer()}:${eventId}`;
const rememberMoments = (eventId: string, moments: TimelineMoment[]) => {
  const key = rememberKey(eventId);
  remembered.delete(key);
  remembered.set(key, moments);
  if (remembered.size > MAX_REMEMBERED) {
    const oldest = remembered.keys().next().value;
    if (oldest !== undefined) remembered.delete(oldest);
  }
};
const rememberedMoments = (eventId: string) => (eventId ? remembered.get(rememberKey(eventId)) : undefined);

/** Tests only. */
export const resetRememberedMoments = () => remembered.clear();

type MomentsState = { eventId: string; moments: TimelineMoment[]; known: boolean };

const momentsStateOf = (eventId: string): MomentsState => {
  const saved = rememberedMoments(eventId);
  return { eventId, moments: saved ?? [], known: Boolean(saved) };
};

export const useConcertMoments = (eventId: string) => {
  const [state, setState] = useState<MomentsState>(() => momentsStateOf(eventId));
  // Another concert on the same screen: its own moments from this render on
  // (the remembered ones, or none yet), never the previous concert's.
  if (state.eventId !== eventId) setState(momentsStateOf(eventId));
  const current = state.eventId === eventId ? state : momentsStateOf(eventId);
  const eventIdRef = useRef(eventId);
  eventIdRef.current = eventId;
  // What was read (or changed here) is remembered whichever concert is on
  // screen by then, and shown if it is still this one.
  const apply = useCallback((forEvent: string, moments: TimelineMoment[]) => {
    rememberMoments(forEvent, moments);
    setState(previous => (previous.eventId === forEvent ? { eventId: forEvent, moments, known: true } : previous));
  }, []);
  // The server already leaves out people who block each other (posts_read);
  // this drops someone blocked while the concert is open.
  const blocked = useBlockedUserIds();
  const moments = useMemo(() => withoutBlocked(current.moments, blocked, moment => moment.userId), [current.moments, blocked]);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [settledFor, setSettledFor] = useState<string | null>(null);
  // Loading only while there is nothing to show for this concert: one seen
  // this session is refreshed behind what is on screen.
  const loading = Boolean(eventId) && !current.known && settledFor !== eventId;
  const error = failedFor === eventId && !current.known ? 'No se han podido cargar los momentos.' : '';

  useEffect(() => {
    if (!eventId) return undefined;
    let cancelled = false;
    setFailedFor(null);
    fetchConcertMoments(eventId)
      .then(next => {
        if (!cancelled) apply(eventId, next);
      })
      .catch(() => {
        if (!cancelled) setFailedFor(eventId);
      })
      .finally(() => {
        if (!cancelled) setSettledFor(eventId);
      });
    return () => {
      cancelled = true;
    };
  }, [apply, eventId]);

  // A moment its author just deleted leaves at once.
  const removeMoment = useCallback(
    (momentId: string) => {
      const forEvent = eventIdRef.current;
      const shown = rememberedMoments(forEvent);
      if (shown) apply(forEvent, shown.filter(moment => moment.id !== momentId));
    },
    [apply],
  );

  // Reads them again without emptying the screen first (a new upload,
  // pull-to-refresh, back to the app). A failure keeps what is shown.
  const reload = useCallback(async () => {
    const requested = eventIdRef.current;
    if (!requested) return;
    try {
      apply(requested, await fetchConcertMoments(requested));
      if (eventIdRef.current === requested) setFailedFor(null);
    } catch {
      // Offline: keep the moments on screen.
    }
  }, [apply]);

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
}) => {
  const { moments, setlist, startsAt, endsAt } = options;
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
    return buildConcertTimeline({ moments: withDurations, setlist, startsAt, endsAt });
  }, [moments, measured, setlist, startsAt, endsAt]);

  return { timeline, reportDuration };
};
