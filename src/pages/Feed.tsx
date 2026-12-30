import { useReelSignInNudge } from '../auth/reelNudge';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { readStoredCity } from '../features/agenda/agendaPrefs';
import { Spinner } from '../components/ui/AppPrimitives';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { PostWithRelations, VenuePlace } from '../lib/types';
import { useAuth } from '../contexts/AuthContext';
import { useAppResume } from '../shared/hooks/useAppResume';
import { supabase } from '../lib/supabase';
import { ExternalMomentCard, isExternalPost } from '../features/socialImport';
import { ReportMomentButton } from '../features/community';
import { blockTargetLabel, withoutBlocked } from '../features/blocks/blocking';
import { useBlockedUserIds } from '../features/blocks/useBlockedUsers';
import { useFollowedSubjects } from '../hooks/useFollowedSubjects';
import { useFollowedEntities } from '../hooks/useFollowedEntities';
import ShareSheet from '../components/ShareSheet';
import GeneratedPoster from '../components/ui/GeneratedPoster';
import { videoPoster } from '../media/videoPoster';
import { IconHeart, IconHeartFilled, IconPlus, IconShare } from '../components/icons';
import ThisWeek from '../features/feed/ThisWeek';
import Avatar from '../components/ui/Avatar';
import ConcertGallerySlide from '../features/feed/ConcertGallerySlide';
import { fetchFollowedPeopleIds } from '../features/people/photographers.service';
import { FEED_MIN_MOMENTS, showThisWeek } from '../features/feed/thisWeekRules';
import { useNewPostsNotice, useOwnPostPublished } from '../features/moments/livePosts';
import NewMomentsButton from '../features/moments/NewMomentsButton';
import { usePullToRefresh } from '../shared/pullToRefresh/usePullToRefresh';
import PullToRefreshIndicator from '../shared/pullToRefresh/PullToRefreshIndicator';
import { useStartUpload } from '../features/upload/UploadLauncher';

const PAGE_SIZE = 8;
const DEFAULT_FEED_CITY = 'Madrid';
const MAX_BARS = 8;

type FeedScope = 'all' | 'city' | 'following';
type FeedPost = PostWithRelations & { events?: (PostWithRelations['events'] & { venue_place?: VenuePlace | null }) | null };

const sameDay = (left: Date, right: Date) => left.toDateString() === right.toDateString();

const whenLabel = (iso: string | null | undefined) => {
  if (!iso) return '';
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(date, today)) return 'esta noche';
  if (sameDay(date, yesterday)) return 'anoche';
  return date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');
};

const MusicNote = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </svg>
);

// Event ids of what the user follows: concerts of followed artists and at followed venues.
const fetchFollowedEventIds = async (artistIds: string[], venueIds: string[]) => {
  const [byArtist, byVenue] = await Promise.all([
    artistIds.length
      ? supabase.from('event_artists').select('event_id').in('artist_id', artistIds).limit(500)
      : Promise.resolve({ data: [] as { event_id: string }[], error: null }),
    venueIds.length
      ? supabase.from('events').select('id').in('venue_place_id', venueIds).limit(500)
      : Promise.resolve({ data: [] as { id: string }[], error: null }),
  ]);
  if (byArtist.error) throw byArtist.error;
  if (byVenue.error) throw byVenue.error;
  return Array.from(
    new Set([
      ...((byArtist.data || []) as { event_id: string }[]).map(row => row.event_id),
      ...((byVenue.data || []) as { id: string }[]).map(row => row.id),
    ]),
  );
};

type SlideProps = {
  post: FeedPost;
  songNumber: number | null;
  group: { index: number; size: number };
  liked: boolean;
  onLike: () => void;
  onShare: () => void;
  onSeen?: () => void;
};

// One moment per screen. Videos play only while on screen.
const MomentSlide: React.FC<SlideProps> = ({ post, songNumber, group, liked, onLike, onShare, onSeen }) => {
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  const ref = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const event = post.events || null;
  const venue = event?.venue_place?.name || event?.city || '';
  const title = event?.name || 'Concierto';
  const poster = videoPoster(post.thumbnail_url, event?.cover_image_url);
  const authorName = post.profiles?.username ? `@${post.profiles.username}` : post.profiles?.display_name || 'Alguien del público';

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const video = videoRef.current;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          onSeenRef.current?.();
          video?.play().catch(() => {});
        } else video?.pause();
      },
      { threshold: 0.6 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <article ref={ref} className="relative h-full w-full shrink-0 snap-start snap-always overflow-hidden bg-black">
      {isExternalPost(post) ? (
        <ExternalMomentCard post={post} variant="media" />
      ) : post.media_type === 'video' ? (
        <video
          ref={videoRef}
          muted
          loop
          playsInline
          preload="metadata"
          poster={poster}
          className="absolute inset-0 h-full w-full object-cover"
        >
          <source src={post.media_url} />
        </video>
      ) : post.media_url ? (
        <img src={post.media_url} alt={post.caption || `Momento de ${title}`} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <GeneratedPoster title={title} variant="hero" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,rgba(0,0,0,0.55),rgba(0,0,0,0)_22%,rgba(0,0,0,0)_50%,rgba(0,0,0,0.9)_88%)]" />

      <div className="absolute bottom-[calc(196px+env(safe-area-inset-bottom,0px))] right-3 flex flex-col items-center gap-3.5">
        <button
          type="button"
          aria-label={liked ? 'Quitar me gusta' : 'Me gusta'}
          aria-pressed={liked}
          onClick={onLike}
          className={`flex h-12 w-12 items-center justify-center rounded-full bg-black/40 ${liked ? 'text-app-accent' : 'text-app-ink'}`}
        >
          {liked ? <IconHeartFilled size={24} /> : <IconHeart size={24} />}
        </button>
        <button
          type="button"
          aria-label="Compartir"
          onClick={onShare}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-black/40 text-app-ink"
        >
          <IconShare size={22} />
        </button>
        {isExternalPost(post) ? null : <ReportMomentButton postId={post.id} authorId={post.user_id} authorLabel={blockTargetLabel(post.profiles)} variant="round" />}
      </div>

      <div className="absolute bottom-[calc(84px+env(safe-area-inset-bottom,0px))] left-4 right-[76px] flex flex-col gap-2">
        {/* Who took it, to their profile and galleries. */}
        {!isExternalPost(post) && post.user_id ? (
          <div className="flex items-center gap-2">
            <Link to={`/profile/${post.user_id}`} className="flex min-w-0 items-center gap-2 text-white">
              <Avatar name={authorName.replace('@', '')} src={post.profiles?.avatar_url} className="h-8 w-8 shrink-0 text-[12px]" />
              <span className="truncate text-[14px] font-bold [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">{authorName}</span>
            </Link>
          </div>
        ) : null}
        {post.song_title ? (
          <span className="inline-flex max-w-full items-center gap-1.5 self-start rounded-full bg-app-accent px-2.5 py-1.5 font-mono text-[12px] font-semibold text-[#14151a]">
            <MusicNote />
            <span className="truncate">
              {songNumber ? `Canción ${songNumber} · ` : ''}
              {post.song_title}
            </span>
          </span>
        ) : null}
        <Link to={`/event/${post.event_id}`} className="text-app-ink">
          <h2 className="m-0 font-poster text-[40px] leading-[0.9] line-clamp-2">{title}</h2>
        </Link>
        <p className="m-0 text-sm text-[#e4e0d8]">
          {[venue, whenLabel(post.captured_at || event?.starts_at || post.created_at)].filter(Boolean).join(' · ')}
        </p>
        {group.size > 1 ? (
          <div className="mt-1 flex gap-1" aria-label={`Momento ${group.index + 1} de ${group.size}`}>
            {Array.from({ length: Math.min(group.size, MAX_BARS) }, (_, index) => {
              const at = Math.min(group.index, MAX_BARS - 1);
              return (
                <span
                  key={index}
                  className={`h-[3px] flex-1 rounded-sm ${
                    index < at ? 'bg-app-ink' : index === at ? 'bg-app-accent' : 'bg-white/30'
                  }`}
                />
              );
            })}
          </div>
        ) : null}
      </div>
    </article>
  );
};

const Feed: React.FC = () => {
  const navigate = useNavigate();
  const startUpload = useStartUpload();
  const { user, profile } = useAuth();
  const resumeTick = useAppResume();
  // Without an account, the account sheet comes up after a few moments.
  const noteSeen = useReelSignInNudge();
  // The city chosen on Inicio (agenda), then the profile's; no default city:
  // without one the feed shows everything instead of somebody else's city.
  const city = readStoredCity() || profile?.primary_city || null;
  const [scope, setScope] = useState<FeedScope>(() => (city ? 'city' : 'all'));
  const [loadedPosts, setPosts] = useState<FeedPost[]>([]);
  // v_post_cards already leaves out people who block each other; this drops
  // someone blocked from this screen without reloading it.
  const blocked = useBlockedUserIds();
  const posts = useMemo(() => withoutBlocked(loadedPosts, blocked, post => post.user_id), [loadedPosts, blocked]);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(true);
  const [songNumbers, setSongNumbers] = useState<Record<string, number>>({});
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [shareId, setShareId] = useState<string | null>(null);
  // While there are few public moments the tab shows the week's concerts
  // (with the latest clips on top) instead of a thin feed.
  const [publicMoments, setPublicMoments] = useState<number | null>(null);
  const [latestClips, setLatestClips] = useState<FeedPost[]>([]);
  const loadOverview = useCallback(async (isCancelled: () => boolean = () => false) => {
    try {
      const [counted, latest] = await Promise.all([
        supabase.from('v_post_cards').select('id', { count: 'exact', head: true }),
        supabase.from('v_post_cards').select('*').order('created_at', { ascending: false }).limit(PAGE_SIZE),
      ]);
      if (isCancelled()) return;
      setPublicMoments(counted.error ? FEED_MIN_MOMENTS : counted.count ?? 0);
      setLatestClips(((latest.data || []) as unknown as FeedPost[]));
    } catch {
      if (!isCancelled()) setPublicMoments(previous => previous ?? FEED_MIN_MOMENTS);
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    void loadOverview(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadOverview, resumeTick]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // Bumped by every full load: a refresh that finishes after the scope
  // changed is dropped.
  const loadGeneration = useRef(0);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const { followedSubjectIds } = useFollowedSubjects();
  const { entities, loading: entitiesLoading } = useFollowedEntities(followedSubjectIds);
  const followedKey = useMemo(() => entities.map(entity => entity.id).sort().join(','), [entities]);
  const followedEventIdsRef = useRef<string[] | null>(null);
  const followedPeopleRef = useRef<string[] | null>(null);

  const fetchPage = useCallback(
    async (nextPage: number): Promise<FeedPost[]> => {
      const from = nextPage * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      if (scope === 'following') {
        if (!followedEventIdsRef.current) {
          followedEventIdsRef.current = await fetchFollowedEventIds(
            entities.filter(entity => entity.kind === 'artist').map(entity => entity.id),
            entities.filter(entity => entity.kind === 'venue').map(entity => entity.id),
          );
        }
        if (!followedPeopleRef.current) {
          followedPeopleRef.current = profile?.subject_id ? await fetchFollowedPeopleIds(profile.subject_id).catch(() => []) : [];
        }
        const eventIds = followedEventIdsRef.current;
        const people = followedPeopleRef.current;
        if (eventIds.length === 0 && people.length === 0) return [];
        // Their concerts (artists, venues) and the people you follow.
        const filters = [
          eventIds.length ? `event_id.in.(${eventIds.join(',')})` : null,
          people.length ? `user_id.in.(${people.join(',')})` : null,
        ].filter(Boolean).join(',');
        const { data, error: queryError } = await supabase
          .from('v_post_cards')
          .select('*')
          .or(filters)
          .order('created_at', { ascending: false })
          .range(from, to);
        if (queryError) throw queryError;
        return (data || []) as unknown as FeedPost[];
      }
      let query = supabase.from('v_post_cards').select('*');
      if (scope === 'city' && city) query = query.ilike('events->>city', city);
      query = query.order('created_at', { ascending: false }).range(from, to);
      const { data, error: queryError } = await query;
      if (queryError) throw queryError;
      return (data || []) as unknown as FeedPost[];
    },
    [city, entities, scope, profile?.subject_id],
  );

  useEffect(() => {
    if (scope === 'following' && entitiesLoading) return;
    let cancelled = false;
    loadGeneration.current += 1;
    followedEventIdsRef.current = null;
    followedPeopleRef.current = null;
    setLoading(true);
    setError('');
    setPage(0);
    fetchPage(0)
      .then(data => {
        if (cancelled) return;
        setPosts(data);
        setHasMore(data.length === PAGE_SIZE);
      })
      .catch(() => {
        if (cancelled) return;
        setPosts([]);
        setHasMore(false);
        setError('No se pudieron cargar los momentos. Revisa tu conexión.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scope, city, followedKey, entitiesLoading, resumeTick]);

  // Reads the newest moments again without emptying the screen (pull to
  // refresh, «N momentos nuevos», your own upload). A failure keeps the list.
  const refreshFeed = async () => {
    const generation = loadGeneration.current;
    followedEventIdsRef.current = null;
    followedPeopleRef.current = null;
    const [, first] = await Promise.allSettled([loadOverview(), fetchPage(0)]);
    if (generation !== loadGeneration.current || first.status !== 'fulfilled') return;
    setPosts(first.value);
    setHasMore(first.value.length === PAGE_SIZE);
    setPage(0);
    setError('');
  };

  // Other people's new moments: announced, loaded on a tap (the feed is
  // full-screen and snaps; adding slides above would move what is playing).
  const newPosts = useNewPostsNotice({ currentUserId: user?.id ?? null });
  // Your own: at once when you are at the top, otherwise counted in the same
  // pill so the slide you are watching does not move.
  const [ownPending, setOwnPending] = useState(0);
  useOwnPostPublished(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollTop < 8) void refreshFeed();
    else setOwnPending(value => value + 1);
  });
  const lastResumeTick = useRef(resumeTick);
  useEffect(() => {
    // Coming back reloads everything (effects above): the pill is stale.
    if (lastResumeTick.current === resumeTick) return;
    lastResumeTick.current = resumeTick;
    newPosts.reset();
    setOwnPending(0);
  }, [resumeTick]);
  const pendingNew = newPosts.count + ownPending;
  const loadNewPosts = async () => {
    newPosts.reset();
    setOwnPending(0);
    await refreshFeed();
    scrollerRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  };
  const pull = usePullToRefresh(rootRef, loadNewPosts);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const data = await fetchPage(nextPage);
      setPosts(prev => [...prev, ...data]);
      setHasMore(data.length === PAGE_SIZE);
      setPage(nextPage);
    } catch {
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!hasMore || loading || loadingMore) return;
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries[0].isIntersecting) handleLoadMore();
      },
      { rootMargin: '400px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, page, posts.length]);

  // "Canción N": the song's position in that concert's setlist.
  useEffect(() => {
    const eventIds = Array.from(new Set(posts.filter(post => post.song_id).map(post => post.event_id)));
    const missing = eventIds.filter(eventId => !(`${eventId}:` in songNumbers));
    if (missing.length === 0) return;
    let cancelled = false;
    supabase
      .from('event_setlist_items')
      .select('event_id,song_id,position')
      .in('event_id', missing)
      .then(({ data }) => {
        if (cancelled) return;
        setSongNumbers(prev => {
          const next = { ...prev };
          missing.forEach(eventId => {
            next[`${eventId}:`] = 0;
          });
          (data || []).forEach((row: any) => {
            if (row.song_id) next[`${row.event_id}:${row.song_id}`] = row.position;
          });
          return next;
        });
      });
    return () => {
      cancelled = true;
    };
  }, [posts]);

  useEffect(() => {
    if (!user || posts.length === 0) return;
    let cancelled = false;
    supabase
      .from('post_likes')
      .select('post_id')
      .eq('profile_id', user.id)
      .in('post_id', posts.map(post => post.id))
      .then(({ data }) => {
        if (cancelled) return;
        setLikedIds(new Set((data || []).map((row: any) => row.post_id as string)));
      });
    return () => {
      cancelled = true;
    };
  }, [posts, user]);

  const toggleLike = async (postId: string) => {
    if (!user) {
      navigate('/welcome');
      return;
    }
    const wasLiked = likedIds.has(postId);
    const apply = (liked: boolean) =>
      setLikedIds(prev => {
        const next = new Set(prev);
        if (liked) next.add(postId);
        else next.delete(postId);
        return next;
      });
    apply(!wasLiked);
    const { error: likeError } = wasLiked
      ? await supabase.from('post_likes').delete().eq('post_id', postId).eq('profile_id', user.id)
      : await supabase.from('post_likes').insert({ post_id: postId, profile_id: user.id });
    if (likeError) apply(wasLiked);
  };

  // Photos of a concert become one gallery slide (where its first photo
  // was); videos stay one slide each, with progress bars for the moments of
  // the same song (or concert) next to each other.
  type FeedItem =
    | { kind: 'post'; post: FeedPost; group: { index: number; size: number } }
    | { kind: 'gallery'; eventId: string; photos: FeedPost[] };
  const items = useMemo<FeedItem[]>(() => {
    const keyOf = (post: FeedPost) => `${post.event_id}:${post.song_id || ''}`;
    const counts = new Map<string, number>();
    const galleries = new Map<string, Extract<FeedItem, { kind: 'gallery' }>>();
    const list: FeedItem[] = [];
    const slides: { item: Extract<FeedItem, { kind: 'post' }>; key: string }[] = [];
    for (const post of posts) {
      if (post.media_type === 'image' && !isExternalPost(post)) {
        const existing = galleries.get(post.event_id);
        if (existing) existing.photos.push(post);
        else {
          const gallery = { kind: 'gallery' as const, eventId: post.event_id, photos: [post] };
          galleries.set(post.event_id, gallery);
          list.push(gallery);
        }
        continue;
      }
      const key = keyOf(post);
      const index = counts.get(key) || 0;
      counts.set(key, index + 1);
      const item = { kind: 'post' as const, post, group: { index, size: 1 } };
      slides.push({ item, key });
      list.push(item);
    }
    for (const { item, key } of slides) item.group.size = counts.get(key) || 1;
    return list;
  }, [posts]);

  const scopeButton = (value: FeedScope, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={scope === value}
      onClick={() => setScope(value)}
      className={`min-h-[38px] rounded-full px-3.5 text-[13px] font-semibold ${
        scope === value ? 'bg-app-ink text-app-bg' : 'border border-white/25 bg-black/35 text-app-ink'
      }`}
    >
      {label}
    </button>
  );

  const emptyFollowing = scope === 'following' && (!user || posts.length === 0) && entities.length === 0;

  if (showThisWeek(publicMoments)) {
    return (
      <div ref={rootRef} className="relative h-full">
        <PullToRefreshIndicator {...pull} />
        <ThisWeek city={city || DEFAULT_FEED_CITY} clips={withoutBlocked(latestClips, blocked, post => post.user_id)} />
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative h-full bg-black">
      <PullToRefreshIndicator {...pull} />
      <NewMomentsButton
        count={pendingNew}
        exact={scope === 'all' || newPosts.count === 0}
        onSelect={() => void loadNewPosts()}
        className="absolute inset-x-0 top-[calc(62px+env(safe-area-inset-top,0px))] z-30"
      />
      <div className="pointer-events-none absolute inset-x-4 top-[calc(14px+env(safe-area-inset-top,0px))] z-20 flex items-center">
        <div role="tablist" aria-label="Qué momentos ver" className="pointer-events-auto flex gap-1.5">
          {scopeButton('all', 'Todo')}
          {city ? scopeButton('city', city) : null}
          {scopeButton('following', 'Siguiendo')}
        </div>
      </div>

      {/* Upload sits bottom-right, where the thumb is, fixed over the feed: it
          belongs to the screen, not to the moment, so it is orange, bigger and
          labelled, and kept apart from the moment's like/share column above.
          The empty state has its own big «Subir» call. */}
      {!loading && posts.length > 0 ? (
        <button
          type="button"
          aria-label="Subir un momento"
          onClick={startUpload}
          className="absolute bottom-[calc(92px+env(safe-area-inset-bottom,0px))] right-2.5 z-30 flex w-[60px] flex-col items-center gap-1"
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-app-accent text-[#14151a] shadow-[0_6px_20px_rgba(0,0,0,0.55)] ring-2 ring-black/30">
            <IconPlus size={26} />
          </span>
          <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-app-accent [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]">Subir</span>
        </button>
      ) : null}

      {loading ? (
        // The full-screen moment that is coming, not a spinner on black.
        <SkeletonRegion label="Cargando momentos" className="h-full">
          <Skeleton className="h-full w-full" />
        </SkeletonRegion>
      ) : posts.length === 0 ? (
        <div className="relative h-full overflow-hidden">
          <img src="/fotos/manos-luz-azul.jpg" alt="" className="absolute inset-0 h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-app-bg via-app-bg/60 to-transparent" />
          <div className="absolute inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom,0px))] flex flex-col gap-3 p-5">
            {error ? <p className="text-sm text-rose-400">{error}</p> : null}
            <h3 className="font-poster text-[44px] leading-[0.9] text-app-ink">
              {emptyFollowing ? 'Aún no sigues a nadie.' : 'Aún no hay momentos.'}
              <br />
              <span className="text-app-accent">{emptyFollowing ? 'Empieza por uno.' : 'Sé el primero.'}</span>
            </h3>
            <p className="max-w-xs text-sm text-white/70">
              {emptyFollowing
                ? 'Sigue artistas, salas o a gente del público y aquí verás lo que suben de sus conciertos.'
                : 'Graba en tu próximo concierto y súbelo: aparecerá aquí, en su canción.'}
            </p>
            <div className="flex flex-wrap gap-3">
              {emptyFollowing ? (
                <button
                  type="button"
                  className="min-h-11 rounded-full bg-app-accent px-5 text-sm font-semibold text-[#14151a]"
                  onClick={() => navigate('/tabs/discover')}
                >
                  Explorar
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="min-h-11 rounded-full bg-app-accent px-5 text-sm font-semibold text-[#14151a]"
                    onClick={startUpload}
                  >
                    Subir un momento
                  </button>
                  <button
                    type="button"
                    className="min-h-11 rounded-full border border-white/20 bg-white/10 px-5 text-sm font-semibold text-white/90"
                    onClick={() => navigate('/tabs/events')}
                  >
                    Ver conciertos
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div ref={scrollerRef} className="h-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain" data-scroll>
          {items.map(item =>
            item.kind === 'gallery' ? (
              <ConcertGallerySlide key={`gallery-${item.eventId}`} eventId={item.eventId} photos={item.photos} />
            ) : (
              <MomentSlide
                key={item.post.id}
                post={item.post}
                songNumber={item.post.song_id ? songNumbers[`${item.post.event_id}:${item.post.song_id}`] || null : null}
                group={item.group}
                liked={likedIds.has(item.post.id)}
                onLike={() => toggleLike(item.post.id)}
                onShare={() => setShareId(item.post.id)}
                onSeen={() => noteSeen(item.post.id)}
              />
            ),
          )}
          {hasMore ? (
            <div ref={loadMoreRef} className="flex h-24 items-center justify-center text-white">
              {loadingMore ? <Spinner /> : null}
            </div>
          ) : null}
        </div>
      )}

      <ShareSheet
        isOpen={Boolean(shareId)}
        onClose={() => setShareId(null)}
        kind="post"
        link={shareId ? `${window.location.origin}/post/${shareId}` : ''}
      />
    </div>
  );
};

export default Feed;
