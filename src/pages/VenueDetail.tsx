import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DetailSkeleton } from '../components/ui/AppPrimitives';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { Event, Profile, VenuePlace, PostWithSetlist, Artist } from '../lib/types';
import { socialService } from '../services/social.service';
import { friendsService, type Friend, type SubjectSocial } from '../services/friends.service';
import FriendsProof from '../features/friends/FriendsProof';
import { useAuth, useViewerPending } from '../contexts/AuthContext';
import AppShell from '../components/AppShell';
import { usePullToRefresh } from '../shared/pullToRefresh/usePullToRefresh';
import PullToRefreshIndicator from '../shared/pullToRefresh/PullToRefreshIndicator';
import { EventListItem } from '../features/events/types';
import { getPrimaryArtistName } from '../features/events/utils';
import VenueAgenda from '../features/events/VenueAgenda';
import MomentsByConcert from '../features/profile/MomentsByConcert';
import { useMomentConcertCards } from '../features/profile/useMomentConcertCards';
import { IconCheckCircle, IconDirections, IconGlobe, IconMap } from '../components/icons';
import { VenueFeedbackSummary } from '../features/community';
import { mapVenue } from '../data/canonicalMappers';
import { fetchEventCards, fetchPastEventCards } from '../data/eventQueries';
import { eventCacheKey, primeCache, readCache, subjectSocialCacheKey, venueCacheKey, writeCache } from '../data/pageCache';
import { rememberFollowChange, savedFollowedSubjects } from '../hooks/useFollowedSubjects';
import { enableConcertAlerts } from '../features/alerts/concertAlerts';
import { track } from '../features/analytics/analytics';
import Skeleton, { SkeletonRegion } from '../components/ui/Skeleton';
import { useRouteEntityId } from '../hooks/useRouteEntityId';
import DetailHeader from '../components/ui/DetailHeader';
import MapVisibilityMenu from '../features/hiddenMap/MapVisibilityMenu';
import GeneratedPoster from '../components/ui/GeneratedPoster';
import PhotoCredit from '../components/ui/PhotoCredit';
import ClaimProfileLink from '../components/pro/ClaimProfileLink';
import PastConcertsSection from '../features/events/PastConcertsSection';
import { useFirstContent } from '../lib/perfTiming';
import { NAV_CLEARANCE } from '../components/BottomNav';
import { askForAccount } from '../auth/askForAccount';

const VENUE_TYPE_LABELS: Record<string, string> = {
  music_venue: 'Sala de conciertos',
  club: 'Club',
  bar: 'Bar',
  theater: 'Teatro',
  theatre: 'Teatro',
  auditorium: 'Auditorio',
  arena: 'Pabellón',
  stadium: 'Estadio',
  festival: 'Festival',
  outdoor: 'Al aire libre',
};

// Only what the page shows (mapVenue fills the rest with nulls).
const VENUE_COLUMNS =
  'venue_place_id,subject_id,name,city,address,venue_type,latitude,longitude,website_url,photos,cover_image_url,cover_credit';

const venueTypeLabel = (type?: string | null) => (type ? VENUE_TYPE_LABELS[type] || 'Sala' : 'Sala');

type VenueEvent = Event & {
  organizer?: Profile | null;
  venue_place?: VenuePlace | null;
  event_artists?: { artist: Artist | null }[];
};

type VenueSnapshot = {
  venue: VenuePlace;
  events: VenueEvent[];
  /** More upcoming concerts than the ones loaded so far. */
  hasMoreEvents?: boolean;
  moments: PostWithSetlist[];
  followersCount: number;
};

// A busy venue lists months ahead: the agenda comes in pages, one per «Ver más».
const EVENTS_PAGE = 24;

const startOfTodayIso = () => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
};

const NO_FRIENDS: Friend[] = [];

const VenueDetail: React.FC = () => {
  const id = useRouteEntityId();
  const navigate = useNavigate();
  const { user, profile: currentUserProfile, loading: authLoading } = useAuth();
  const viewerPending = useViewerPending();
  const contentRef = useRef<HTMLElement | null>(null);
  // Pull down from the top: the page loads again (what is shown stays until it answers).
  const [reloadTick, setReloadTick] = useState(0);
  const pull = usePullToRefresh(contentRef, () => {
    setReloadTick(tick => tick + 1);
  });
  
  const initial = readCache<VenueSnapshot>(venueCacheKey(id || ''));
  const [venue, setVenue] = useState<VenuePlace | null>(initial?.venue ?? null);
  const [events, setEvents] = useState<VenueEvent[]>(initial?.events ?? []);
  const [hasMoreEvents, setHasMoreEvents] = useState(initial?.hasMoreEvents ?? false);
  const [moments, setMoments] = useState<PostWithSetlist[]>(initial?.moments ?? []);
  const momentCards = useMomentConcertCards(moments);
  const [loading, setLoading] = useState(!initial);
  const [eventsLoading, setEventsLoading] = useState(!initial);
  const [, setMomentsLoading] = useState(!initial);
  useFirstContent('venue', Boolean(venue));
  const [error, setError] = useState('');
  
  // «Siguiendo» as just read (or tapped) for this venue and viewer.
  const [followRead, setFollowRead] = useState<{ key: string; following: boolean } | null>(null);
  const [followLoading, setFollowLoading] = useState(false);
  const followWriting = useRef(false);
  const [socialFailed, setSocialFailed] = useState('');
  // The people you follow who follow this venue (empty signed out): as read
  // just now, else as this page showed them last time.
  const [friendsRead, setFriendsRead] = useState<{ key: string; friends: Friend[] } | null>(null);
  const [followersCount, setFollowersCount] = useState(initial?.followersCount ?? 0);

  // The venue, its agenda and its moments only need the venue id: each part
  // shows as soon as it arrives (the agenda and the moments have their own
  // placeholders) instead of all waiting for the slowest.
  useEffect(() => {
    let stale = false;
    // Seen before (this session or a previous one): paint it now, refresh behind.
    const cached = readCache<VenueSnapshot>(venueCacheKey(id || ''));
    // Its concerts open at once too (cards restored from a previous session).
    if (cached) primeCache(cached.events as EventListItem[], eventCacheKey);
    setVenue(cached?.venue ?? null);
    setEvents(cached?.events ?? []);
    setHasMoreEvents(cached?.hasMoreEvents ?? false);
    setMoments(cached?.moments ?? []);
    setFollowersCount(cached?.followersCount ?? 0);
    setLoading(!cached);
    setEventsLoading(!cached);
    setMomentsLoading(!cached);
    setError('');

    const snapshot: VenueSnapshot | null = cached ? { ...cached } : null;
    let mappedVenue: VenuePlace | null = cached?.venue ?? null;
    let eventsData = cached?.events ?? null;
    let moreEvents = cached?.hasMoreEvents ?? false;
    let momentsData = cached?.moments ?? null;

    const eventsRequest = fetchEventCards({ venueId: id, startIso: startOfTodayIso(), limit: EVENTS_PAGE })
      .then(rows => {
        eventsData = rows as VenueEvent[];
        moreEvents = rows.length === EVENTS_PAGE;
        if (stale) return;
        setEvents(eventsData);
        setHasMoreEvents(moreEvents);
      })
      .catch(eventsError => {
        // Offline with a saved agenda: keep it.
        console.warn('Failed to load venue events', eventsError);
      })
      .finally(() => {
        if (!stale) setEventsLoading(false);
      });

    // Everything recorded here, past concerts included.
    const momentsRequest = Promise.resolve(
      supabase
        .from('v_post_cards')
        .select('*')
        .eq('events->venue_place->>id', id)
        .order('created_at', { ascending: false })
        .limit(16),
    )
      .then(({ data, error: momentsError }) => {
        if (momentsError) throw momentsError;
        momentsData = (data || []) as unknown as PostWithSetlist[];
        if (!stale) setMoments(momentsData);
      })
      .catch(momentsError => {
        console.warn('Failed to load venue moments', momentsError);
      })
      .finally(() => {
        if (!stale) setMomentsLoading(false);
      });

    const venueRequest = Promise.resolve(
      supabase.from('v_subject_venues').select(VENUE_COLUMNS).eq('venue_place_id', id).single(),
    )
      .then(({ data, error: venueError }) => {
        if (venueError || !data) throw venueError || new Error('Venue not found');
        mappedVenue = mapVenue(data);
        if (stale) return;
        setVenue(mappedVenue);
        setLoading(false);
      })
      .catch(() => {
        if (stale) return;
        if (!cached) {
          setError('Sala no encontrada.');
          setVenue(null);
          setEvents([]);
          setMoments([]);
        }
        setLoading(false);
      });

    // Saved once every part has answered, with whatever arrived.
    void Promise.all([venueRequest, eventsRequest, momentsRequest]).then(() => {
      if (!mappedVenue) return;
      writeCache<VenueSnapshot>(venueCacheKey(id || ''), {
        venue: mappedVenue,
        events: eventsData ?? [],
        hasMoreEvents: moreEvents,
        moments: momentsData ?? [],
        followersCount: readCache<VenueSnapshot>(venueCacheKey(id || ''))?.followersCount ?? snapshot?.followersCount ?? 0,
      });
    });

    return () => {
      stale = true;
    };
  }, [id, reloadTick]);

  // Followers and «Siguiendo» need the venue's subject and the session; they
  // load on their own so signing in does not reload the whole page.
  const venueSubjectId = venue?.subject_id ?? null;
  const viewerSubjectId = user ? currentUserProfile?.subject_id ?? null : null;
  const socialKey = user && venueSubjectId ? subjectSocialCacheKey(user.id, venueSubjectId) : '';
  // What this page showed last time (followers, «Siguiendo», the friends who
  // follow it) and the follows saved on the device: «Siguiendo» is right on
  // the first paint, the request below only refreshes it.
  const savedSocial = socialKey ? readCache<SubjectSocial>(socialKey) : undefined;
  const savedFollows = useMemo(() => savedFollowedSubjects(user?.id ?? null), [user?.id]);
  const friends = !socialKey
    ? NO_FRIENDS
    : friendsRead && friendsRead.key === socialKey
      ? friendsRead.friends
      : savedSocial?.friends ?? NO_FRIENDS;
  const knownFollowing: boolean | undefined =
    followRead && followRead.key === socialKey
      ? followRead.following
      : savedSocial
        ? savedSocial.iFollow
        : venueSubjectId && savedFollows
          ? savedFollows.has(venueSubjectId)
          : undefined;
  const isFollowing = knownFollowing === true;
  // Signed in and nothing knows yet whether they follow it: the button holds
  // its place in neither state until the answer (or its failure).
  const followPending =
    viewerPending ||
    (Boolean(user) && Boolean(venueSubjectId) && knownFollowing === undefined && (viewerSubjectId ? socialFailed !== socialKey : authLoading));
  useEffect(() => {
    // Signed out there is nothing to read (and no request).
    if (!venueSubjectId || !viewerSubjectId) return undefined;
    let stale = false;
    // One call: the real follower count (follows only shows your own rows
    // through RLS), whether you follow it and which of your people do. The
    // two separate reads only while subject_social is not deployed.
    friendsService
      .subjectSocial(venueSubjectId)
      .then(social => {
        if (!social) throw new Error('subject_social unavailable');
        if (socialKey) writeCache(socialKey, social);
        return { followers: social.followers, following: social.iFollow, friends: social.friends as Friend[] | undefined };
      })
      .catch(() =>
        Promise.all([
          socialService.getFollowersCount(venueSubjectId),
          socialService.isFollowing(viewerSubjectId, venueSubjectId),
        ]).then(([followers, following]) => ({ followers, following, friends: undefined as Friend[] | undefined })),
      )
      .then(({ followers, following, friends: people }) => {
        if (stale) return;
        setFollowersCount(followers);
        // A tap here while it was on its way is newer than this answer.
        if (!followWriting.current) setFollowRead({ key: socialKey, following });
        if (people) setFriendsRead({ key: socialKey, friends: people });
        const saved = readCache<VenueSnapshot>(venueCacheKey(id || ''));
        if (saved && saved.followersCount !== followers) {
          writeCache<VenueSnapshot>(venueCacheKey(id || ''), { ...saved, followersCount: followers });
        }
      })
      .catch(socialError => {
        console.warn('Failed to load venue social data', socialError);
        if (!stale) setSocialFailed(socialKey);
      });
    return () => {
      stale = true;
    };
  }, [id, socialKey, venueSubjectId, viewerSubjectId]);

  // The next page of the agenda, asked for by its «Ver más». One page at a
  // time; a page that lands after leaving this venue is dropped.
  const currentIdRef = useRef(id);
  currentIdRef.current = id;
  const loadingMoreRef = useRef(false);
  const loadMoreEvents = useCallback(async () => {
    if (!id || !hasMoreEvents || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    try {
      const page = await fetchEventCards({ venueId: id, startIso: startOfTodayIso(), offset: events.length, limit: EVENTS_PAGE });
      if (currentIdRef.current !== id) return;
      const seen = new Set(events.map(event => event.id));
      const next = [...events, ...(page as VenueEvent[]).filter(event => !seen.has(event.id))];
      const more = page.length === EVENTS_PAGE;
      setEvents(next);
      setHasMoreEvents(more);
      const snapshot = readCache<VenueSnapshot>(venueCacheKey(id));
      if (snapshot) writeCache<VenueSnapshot>(venueCacheKey(id), { ...snapshot, events: next, hasMoreEvents: more });
    } catch {
      if (currentIdRef.current === id) setHasMoreEvents(false);
    } finally {
      loadingMoreRef.current = false;
    }
  }, [events, hasMoreEvents, id]);

  // Past concerts, most recent first: read by PastConcertsSection only once it
  // scrolls into view.
  const fetchPastPage = useCallback(
    (offset: number, limit: number) =>
      !id
        ? Promise.resolve([])
        : fetchPastEventCards({ venueId: id, beforeIso: startOfTodayIso(), offset, limit }),
    [id],
  );

  // Shown at the tap, written behind; a failed write puts it back. What the
  // next visit opens with (this page's saved copy and the device's follow
  // list) changes with it.
  const handleFollowToggle = async () => {
    if (!user || !currentUserProfile?.subject_id || !venue?.subject_id) {
      if (!user) askForAccount(navigate, `Crea tu cuenta para seguir ${venue?.name ?? 'esta sala'} y ver su agenda en Inicio.`);
      return;
    }
    if (followWriting.current) return;
    const me = currentUserProfile.subject_id;
    const target = venue.subject_id;
    const key = socialKey;
    const next = !isFollowing;
    const followersNow = followersCount;
    const show = (following: boolean, followers: number) => {
      setFollowRead({ key, following });
      setFollowersCount(followers);
      const saved = readCache<SubjectSocial>(key);
      if (saved) writeCache<SubjectSocial>(key, { ...saved, iFollow: following, followers });
      rememberFollowChange(user.id, me, target, following);
    };
    followWriting.current = true;
    setFollowLoading(true);
    show(next, Math.max(0, followersNow + (next ? 1 : -1)));
    try {
      if (next) {
        await socialService.follow(me, target);
        track('follow', { kind: 'venue' });
        void enableConcertAlerts();
      } else {
        await socialService.unfollow(me, target);
        track('unfollow', { kind: 'venue' });
      }
    } catch (err) {
      console.error('Failed to toggle follow', err);
      show(!next, followersNow);
    } finally {
      followWriting.current = false;
      setFollowLoading(false);
    }
  };

  const directionsUrl = useMemo(() => {
    if (!venue) return null;
    if (venue.latitude != null && venue.longitude != null) {
      return `https://www.google.com/maps/dir/?api=1&destination=${venue.latitude},${venue.longitude}`;
    }
    const query = [venue.name, venue.address, venue.city].filter(Boolean).join(', ');
    return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : null;
  }, [venue]);

  const venueCover = venue ? venue.cover_image_url || (venue.photos || [])[0] || null : null;

  return (
    <AppShell headerProps={null} contentRef={contentRef}>
      <PullToRefreshIndicator {...pull} />
      <DetailHeader
        title={venue?.name || 'Sala'}
        scrollRef={contentRef}
        fallbackHref="/tabs/discover"
        actions={
          venue ? (
            <MapVisibilityMenu type="venue" id={venue.id} name={venue.name} imageUrl={venueCover}>
              <ClaimProfileLink type="venue" entityId={venue.id} subjectId={venue.subject_id} variant="menu" />
            </MapVisibilityMenu>
          ) : null
        }
      />
      {loading && <DetailSkeleton heroHeight={300} />}

      {!loading && error && <div className="p-4"><p className="text-sm text-rose-400">{error}</p></div>}

      {!loading && venue && (
        <div className={NAV_CLEARANCE}>
          <section className="relative h-[300px] w-full overflow-hidden">
            {venueCover ? (
              <img src={venueCover} alt="" className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <GeneratedPoster title={venue.name} variant="hero" />
            )}
            <div className="absolute inset-0 bg-[linear-gradient(to_top,#0d0e12_4%,rgba(13,14,18,0)_60%)]" />
            <div className="absolute inset-x-4 bottom-1.5">
              <PhotoCredit credit={venueCover ? venue.cover_credit : null} className="mb-2" />
              <p className="flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase tracking-[0.06em] text-app-accent">
                <IconMap size={14} />
                {[venueTypeLabel(venue.venue_type), venue.city].filter(Boolean).join(' · ')}
              </p>
              <h1 className={`mt-1.5 font-poster leading-[0.86] text-app-ink ${venue.name.length > 16 ? 'text-[44px]' : 'text-[60px]'}`}>
                {venue.name}
              </h1>
              {venue.address ? <p className="mt-1.5 text-sm text-[#e4e0d8]">{venue.address}</p> : null}
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-2 px-4 pt-3.5">
            {!followPending ? (
            <button
              type="button"
              aria-pressed={isFollowing}
              disabled={followLoading}
              onClick={
                user
                  ? handleFollowToggle
                  : () => askForAccount(navigate, `Crea tu cuenta para seguir ${venue?.name ?? 'esta sala'} y ver su agenda en Inicio.`)
              }
              className={`inline-flex min-h-[46px] items-center gap-1.5 rounded-full px-[18px] text-[15px] font-bold transition disabled:opacity-60 ${
                isFollowing ? 'border border-app-line bg-app-surface text-app-ink' : 'bg-app-accent text-[#14151a]'
              }`}
            >
              {isFollowing ? <IconCheckCircle size={16} className="text-[#25d47b]" /> : null}
              {isFollowing ? 'Siguiendo' : 'Seguir'}
            </button>
            ) : (
              // Whether they follow is not known yet: the button's place, in
              // neither state.
              <SkeletonRegion label="Cargando si la sigues">
                <Skeleton className="h-[46px] w-[104px] rounded-full" />
              </SkeletonRegion>
            )}
            {directionsUrl ? (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[46px] items-center gap-1.5 rounded-full border border-app-line px-[18px] text-[15px] font-semibold text-app-ink"
              >
                <IconDirections size={17} />
                Cómo llegar
              </a>
            ) : null}
            {venue.website_url ? (
              <a
                href={venue.website_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[46px] items-center gap-1.5 rounded-full border border-app-line px-[18px] text-[15px] font-semibold text-app-ink"
              >
                <IconGlobe size={17} />
                Web
              </a>
            ) : null}
            {followersCount > 0 ? (
              <span className="font-mono text-xs text-white/50">
                {followersCount} {followersCount === 1 ? 'seguidor' : 'seguidores'}
              </span>
            ) : null}
          </div>

          <div className="flex px-4 pt-2 empty:hidden">
            {friends.length ? <FriendsProof kind="follows-venue" friends={friends} /> : null}
          </div>

          <div className="px-4 pt-5 empty:hidden">
            <VenueFeedbackSummary venueId={venue.id} />
          </div>

          <VenueAgenda
            venueId={venue.id}
            events={events as EventListItem[]}
            hasMore={hasMoreEvents}
            loading={eventsLoading}
            onLoadMore={loadMoreEvents}
            className="px-4 pt-5"
          />

          <PastConcertsSection
            ownerKey={`venue:${venue.id}`}
            fetchPage={fetchPastPage}
            titleOf={getPrimaryArtistName}
            subtitleOf={event => (getPrimaryArtistName(event) !== event.name ? event.name : null)}
            hideWhenEmpty
            className="px-4 pt-5"
          />

          {/* Only when something was recorded here: no empty section. */}
          {moments.length > 0 ? (
            <section className="px-4 pt-5">
              <h2 className="mb-2.5 font-display text-xl font-bold text-app-ink">Momentos</h2>
              <div className="-mx-4">
                <MomentsByConcert moments={moments} cards={momentCards} />
              </div>
            </section>
          ) : null}
        </div>
      )}
    </AppShell>
  );
};

export default VenueDetail;
