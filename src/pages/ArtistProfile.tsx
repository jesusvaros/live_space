import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DetailSkeleton, Spinner } from '../components/ui/AppPrimitives';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { PostWithSetlist } from '../lib/types';
import AppShell from '../components/AppShell';
import { usePullToRefresh } from '../shared/pullToRefresh/usePullToRefresh';
import PullToRefreshIndicator from '../shared/pullToRefresh/PullToRefreshIndicator';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ArtistProfileArtist, ArtistProfileEvent } from '../components/artist/types';
import ArtistHero from '../components/artist/ArtistHero';
import AboutSection from '../components/artist/AboutSection';
import ConcertRow from '../components/ui/ConcertRow';
import MomentsByConcert from '../features/profile/MomentsByConcert';
import { useMomentConcertCards } from '../features/profile/useMomentConcertCards';
import { fetchEventCards, fetchPastEventCards } from '../data/eventQueries';
import { fetchPostCards } from '../data/postQueries';
import { artistCacheKey, eventCacheKey, primeCache, readCache, writeCache } from '../data/pageCache';
import { useFirstContent } from '../lib/perfTiming';
import { useRouteEntityId } from '../hooks/useRouteEntityId';
import { useFollowedSubjects } from '../hooks/useFollowedSubjects';
import FriendsProof from '../features/friends/FriendsProof';
import { useSubjectSocial } from '../features/friends/useSubjectSocial';
import DetailHeader from '../components/ui/DetailHeader';
import MapVisibilityMenu from '../features/hiddenMap/MapVisibilityMenu';
import ClaimProfileLink from '../components/pro/ClaimProfileLink';
import PastConcertsSection from '../features/events/PastConcertsSection';
import type { EventListItem } from '../features/events/types';
import { NAV_CLEARANCE } from '../components/BottomNav';
import { askForAccount } from '../auth/askForAccount';
import { TIME_TBC_LABEL } from '../features/events/upcomingListing';

type ArtistTab = 'shows' | 'moments' | 'about';

// How many moments the profile shows (the latest).
const ARTIST_MOMENTS_MAX = 24;

type ArtistSnapshot = {
  artist: ArtistProfileArtist;
  upcoming: ArtistProfileEvent[];
  /** How many concerts already happened; their cards load in «Conciertos pasados». */
  pastCount: number;
  moments: PostWithSetlist[];
};

const startOfTodayIso = () => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
};

type ArtistProfileProps = {
  artistId?: string;
  embedded?: boolean;
};

// Only what the hero and the «Sobre» tab show (no external ids, mirror
// columns or fan-photo fallbacks).
const ARTIST_COLUMNS =
  'artist_id,subject_id,name,artist_type,city,bio,avatar_url,avatar_credit,genres,external_links,created_at,updated_at';

const ArtistProfile: React.FC<ArtistProfileProps> = ({ artistId, embedded }) => {
  const routeId = useRouteEntityId();
  const id = artistId || routeId;
  const navigate = useNavigate();
  const { managedEntities, activeWorkspace } = useWorkspace();
  const { canFollow, followsKnown, isFollowing, isToggling, toggleFollowSubject } = useFollowedSubjects();
  const contentRef = useRef<HTMLElement | null>(null);
  // Pull down from the top: the page loads again (what is shown stays until it answers).
  const [reloadTick, setReloadTick] = useState(0);
  const pull = usePullToRefresh(contentRef, () => {
    setReloadTick(tick => tick + 1);
  });

  const initial = readCache<ArtistSnapshot>(artistCacheKey(id || ''));
  const [artist, setArtist] = useState<ArtistProfileArtist | null>(initial?.artist ?? null);
  const [upcomingShows, setUpcomingShows] = useState<ArtistProfileEvent[]>(initial?.upcoming ?? []);
  const [pastCount, setPastCount] = useState(initial?.pastCount ?? 0);
  const [moments, setMoments] = useState<PostWithSetlist[]>(initial?.moments ?? []);
  const momentCards = useMomentConcertCards(moments);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState('');
  useFirstContent('artist', Boolean(artist));
  const [activeTab, setActiveTab] = useState<ArtistTab>('shows');
  // Which of the people you follow follow this artist (nothing signed out).
  const social = useSubjectSocial(artist?.subject_id);

  useEffect(() => {
    const loadArtist = async () => {
      // Seen before in this session: paint it now, refresh behind.
      const cached = readCache<ArtistSnapshot>(artistCacheKey(id || ''));
      // Its concerts open at once too (cards restored from a previous session).
      if (cached) primeCache(cached.upcoming as EventListItem[], eventCacheKey);
      setArtist(cached?.artist ?? null);
      setUpcomingShows(cached?.upcoming ?? []);
      setPastCount(cached?.pastCount ?? 0);
      setMoments(cached?.moments ?? []);
      setLoading(!cached);
      setError('');
      try {
        // The profile, its upcoming concerts and the ids and dates of all of
        // them (for the moments and the count) do not depend on each other.
        // Past concerts' cards wait for «Conciertos pasados» to scroll in.
        const today = startOfTodayIso();
        const [{ data: artistRow, error: artistError }, { data: artistEvents }, upcomingRows] = await Promise.all([
          supabase.from('v_subject_artists').select(ARTIST_COLUMNS).eq('artist_id', id).maybeSingle(),
          supabase
            .from('event_artists')
            .select('event_id,events!inner(starts_at)')
            .eq('artist_id', id)
            .eq('events.status', 'published'),
          id
            ? (fetchEventCards({ artistId: id, startIso: today }) as Promise<ArtistProfileEvent[]>).catch(error => {
                console.warn('Failed to load upcoming concerts', error);
                return [] as ArtistProfileEvent[];
              })
            : Promise.resolve([] as ArtistProfileEvent[]),
        ]);

        if (artistError || !artistRow) {
          throw artistError || new Error('Artist not found');
        }

        const normalizedArtist: ArtistProfileArtist = {
          id: (artistRow as any).artist_id || (artistRow as any).id || id,
          name: artistRow.name,
          artist_type: artistRow.artist_type,
          city: artistRow.city,
          bio: artistRow.bio,
          avatar_url: artistRow.avatar_url,
          avatar_credit: (artistRow as any).avatar_credit ?? null,
          genres: artistRow.genres || [],
          external_links: artistRow.external_links || {},
          created_at: artistRow.created_at,
          updated_at: artistRow.updated_at,
          subject_id: artistRow.subject_id,
        };

        const eventIds = (artistEvents || []).map(row => row.event_id).filter(Boolean);
        const past = (artistEvents || []).filter((row: any) => {
          const event = Array.isArray(row.events) ? row.events[0] : row.events;
          return Boolean(event?.starts_at) && new Date(event.starts_at) < new Date(today);
        }).length;

        // The profile and its concerts show now; the moments (they need the
        // event ids) follow.
        const upcoming = upcomingRows;
        setArtist(normalizedArtist);
        setUpcomingShows(upcoming);
        setPastCount(past);
        setLoading(false);

        const allMoments = eventIds.length > 0
          // The latest ones only: the server cuts the list, not the phone.
          ? await fetchPostCards({ eventIds, from: 0, to: ARTIST_MOMENTS_MAX - 1 })
              .then(rows => rows as PostWithSetlist[])
              .catch(momentsError => {
                console.warn('Failed to load artist moments', momentsError);
                return cached?.moments ?? [];
              })
          : [];
        setMoments(allMoments);
        writeCache<ArtistSnapshot>(artistCacheKey(id || ''), { artist: normalizedArtist, upcoming, pastCount: past, moments: allMoments });
      } catch (err) {
        console.error('Failed to load artist profile', err);
        if (!cached) {
          setError('Artista no encontrado.');
          setArtist(null);
          setUpcomingShows([]);
          setPastCount(0);
          setMoments([]);
        }
      } finally {
        setLoading(false);
      }
    };

    loadArtist();
  }, [id, reloadTick]);

  const isManager = useMemo(() => {
    if (!artist) return false;
    return Boolean(
      activeWorkspace?.type === 'artist' && activeWorkspace.artist?.id === artist.id
    ) || managedEntities.some(entity => entity.type === 'artist' && entity.artist?.id === artist.id);
  }, [activeWorkspace, artist, managedEntities]);

  const externalLinks = useMemo(() => {
    const links = (artist?.external_links || {}) as Record<string, string>;
    const normalized = {
      spotify: links.spotify,
      apple_music: links.apple_music || (links as any).appleMusic,
      instagram: links.instagram,
      youtube: links.youtube,
      tiktok: links.tiktok,
      bandcamp: links.bandcamp,
      website: links.website,
    };
    return Object.entries(normalized)
      .map(([key, value]) => ({ key, value }))
      .filter(link => Boolean(link.value));
  }, [artist]);

  const limitedUpcoming = upcomingShows.slice(0, 5);

  // Past concerts, most recent first: read by PastConcertsSection only once it
  // scrolls into view.
  const fetchPastPage = useCallback(
    (offset: number, limit: number) =>
      !id
        ? Promise.resolve([] as EventListItem[])
        : fetchPastEventCards({ artistId: id, beforeIso: startOfTodayIso(), offset, limit }),
    [id],
  );

  const playedCount = pastCount + upcomingShows.length;

  const handleToggleFollow = async () => {
    if (!artist?.subject_id) return;
    if (!canFollow) {
      askForAccount(navigate, `Crea tu cuenta para seguir a ${artist.name} y ver cuándo toca.`);
      return;
    }
    await toggleFollowSubject(artist.subject_id, 'artist');
  };

  // Info only when it has something to say; its managers always see it to
  // fill it in.
  const hasInfo = Boolean(artist?.bio) || externalLinks.length > 0 || isManager;
  const tabs: { key: ArtistTab; label: string }[] = [
    { key: 'shows', label: 'Conciertos' },
    // Only when there is something to watch: an empty tab makes the profile look dead.
    ...(moments.length > 0 ? [{ key: 'moments' as const, label: 'Momentos' }] : []),
    ...(hasInfo ? [{ key: 'about' as const, label: 'Info' }] : []),
  ];

  const concertSubtitle = (event: ArtistProfileEvent) => {
    const time = event.time_tbc
      ? TIME_TBC_LABEL
      : new Date(event.starts_at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    return [event.venue_place?.city || event.city, time].filter(Boolean).join(' · ');
  };

  const renderTabContent = () => {
    if (!artist) return null;

    if (activeTab === 'moments') {
      return moments.length ? (
        // The same gallery as a person's profile: one block per concert.
        <div className="-mx-4">
          <MomentsByConcert moments={moments} cards={momentCards} />
        </div>
      ) : (
        <p className="text-sm text-white/60">Aún nadie ha subido momentos de sus conciertos.</p>
      );
    }

    if (activeTab === 'about') {
      return (
        <AboutSection
          artist={artist}
          isManager={isManager}
          externalLinks={externalLinks}
          pastCount={pastCount}
          onShowConcerts={() => setActiveTab('shows')}
          onEditLinks={() => navigate('/ajustes/perfil')}
          onCreateShow={() => navigate('/create-event', { state: { from: `/tabs/artist/${id}` } })}
        />
      );
    }

    return (
      <div className="flex flex-col gap-2">
        {limitedUpcoming.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-app-line p-4 text-sm text-white/60">
            No hay conciertos anunciados. Cuando se anuncien, aparecerán aquí.
          </p>
        ) : (
          limitedUpcoming.map(event => (
            <ConcertRow
              key={event.id}
              startsAt={event.starts_at}
              title={event.venue_place?.name || event.address || 'Sala por confirmar'}
              subtitle={concertSubtitle(event)}
              onSelect={() => navigate(`/event/${event.id}`)}
            />
          ))
        )}

        <PastConcertsSection
          ownerKey={`artist:${artist.id}`}
          fetchPage={fetchPastPage}
          titleOf={event => event.venue_place?.name || event.address || 'Sala'}
          subtitleOf={event => event.venue_place?.city || event.city || null}
          hideWhenEmpty
          className="pt-4"
          headingClassName="font-display text-lg font-bold text-app-ink"
        />

      </div>
    );
  };

  // A single tab is not a choice: no bar then.
  const tabBar = tabs.length < 2 ? null : (
    <div role="tablist" aria-label="Secciones del artista" className="flex gap-1 rounded-full border border-app-line bg-app-surface p-1">
      {tabs.map(tab => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={activeTab === tab.key}
          onClick={() => setActiveTab(tab.key)}
          className={`min-h-10 flex-1 rounded-full text-[13px] font-semibold transition-colors ${
            activeTab === tab.key ? 'bg-app-line text-app-ink' : 'text-[#a9a59d]'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );

  if (embedded) {
    return (
      <div className="p-4">
        {loading && (
          <div className="flex items-center justify-center py-12">
            <Spinner />
          </div>
        )}
        {!loading && error && <p className="text-sm text-rose-400">{error}</p>}
        {!loading && artist && (
          <div className="space-y-4">
            <ArtistHero
              artist={artist}
              isManager={isManager}
              playedCount={playedCount}
              externalLinks={externalLinks}
              onEdit={() => navigate('/tabs/profile?edit=artist')}
            />
            {tabBar}
            <div>{renderTabContent()}</div>
          </div>
        )}
      </div>
    );
  }

  return (
    <AppShell headerProps={null} contentRef={contentRef} contentWrapperClassName={false}>
      <PullToRefreshIndicator {...pull} />
      <DetailHeader
        title={artist?.name || 'Artista'}
        scrollRef={contentRef}
        fallbackHref="/tabs/discover"
        actions={
          artist ? (
            <MapVisibilityMenu type="artist" id={artist.id} name={artist.name} imageUrl={artist.avatar_url}>
              <ClaimProfileLink type="artist" entityId={artist.id} subjectId={artist.subject_id} variant="menu" />
            </MapVisibilityMenu>
          ) : null
        }
      />
      {loading && <DetailSkeleton heroHeight={360} />}

      {!loading && error && <div className="p-4"><p className="text-sm text-rose-400">{error}</p></div>}

      {!loading && artist && (
        <>
          <ArtistHero
            artist={artist}
            isManager={isManager}
            playedCount={playedCount}
            externalLinks={externalLinks}
            immersive
            isFollowing={artist.subject_id ? isFollowing(artist.subject_id) : false}
            followPending={!followsKnown}
            followLoading={artist.subject_id ? isToggling(artist.subject_id) : false}
            onToggleFollow={handleToggleFollow}
            onEdit={() => navigate('/tabs/profile?edit=artist')}
          />

          {social?.friends.length ? (
            <div className="flex px-4 pt-2">
              <FriendsProof kind="follows-artist" friends={social.friends} />
            </div>
          ) : null}

          <div className={`px-4 pt-4 ${NAV_CLEARANCE}`}>
            {tabBar}
            <div className="pt-3.5">{renderTabContent()}</div>
          </div>
        </>
      )}
    </AppShell>
  );
};

export default ArtistProfile;
