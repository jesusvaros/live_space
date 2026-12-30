import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Skeleton } from '../components/ui/Skeleton';
import { Modal } from '../components/ui/AppPrimitives';
import DetailHeader from '../components/ui/DetailHeader';
import { IconMore } from '../components/icons';
import { askForAccount } from '../auth/askForAccount';
import ProfileTabSkeleton from '../features/profile/ProfileTabSkeleton';
import { useNavigate, useParams } from 'react-router-dom';
import { Profile, PostWithSetlist } from '../lib/types';
import { friendsService, groupByEvent, type Relation } from '../services/friends.service';
import Avatar from '../components/ui/Avatar';
import FollowPersonButton from '../features/friends/FollowPersonButton';
import { FOLLOWS_CHANGED } from '../features/friends/followsChanged';
import { getMomentViewerSession } from '../features/moments/viewer/viewerStore';
import { getEventCoverImage } from '../features/events/utils';
import { useAuth } from '../contexts/AuthContext';
import AppShell from '../components/AppShell';
import EventPosterTile from '../features/events/components/EventPosterTile';
import MomentsByConcert from '../features/profile/MomentsByConcert';
import PhotoStatsRow from '../features/people/PhotoStatsRow';
import type { EventListItem } from '../features/events/types';
import { fetchEventCards } from '../data/eventQueries';
import { fetchProfilePage, type ProfilePage } from '../data/profilePage';
import { personCacheKey, readCache, writeCache } from '../data/pageCache';
import type { PhotoStats } from '../features/people/photographers.service';
import { useFirstContent } from '../lib/perfTiming';
import BlockUserButton from '../features/blocks/BlockUserButton';
import SharedConcerts from '../features/coincidences/SharedConcerts';
import { blockTargetLabel } from '../features/blocks/blocking';
import { useBlockedUserIds } from '../features/blocks/useBlockedUsers';
import { useOwnPostPublished } from '../features/moments/livePosts';
import { usePullToRefresh } from '../shared/pullToRefresh/usePullToRefresh';
import PullToRefreshIndicator from '../shared/pullToRefresh/PullToRefreshIndicator';

const NO_RELATION: Relation = { iFollow: false, followsMe: false };

const ProfileDetail: React.FC = () => {
  const navigate = useNavigate();
  const { id = '' } = useParams<{ id: string }>();
  const { user, profile: currentUserProfile } = useAuth();
  // Ids, not the objects: a token refresh hands out a new `user` object, and
  // that reloaded the whole page behind the skeleton again.
  const viewerId = user?.id ?? null;
  const mySubjectId = currentUserProfile?.subject_id ?? null;
  const mySubjectRef = useRef(mySubjectId);
  mySubjectRef.current = mySubjectId;
  const cacheKey = personCacheKey(viewerId, id);

  // Seen before (this session or a previous one): paint it now, refresh behind.
  const [initial] = useState(() => readCache<ProfilePage>(cacheKey));
  const [profile, setProfile] = useState<Profile | null>(initial?.profile ?? null);
  // The cards of the moments' concerts (each block's poster and name).
  const [events, setEvents] = useState<EventListItem[]>(initial?.events ?? []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moments, setMoments] = useState<PostWithSetlist[]>(initial?.moments ?? []);
  const [stats, setStats] = useState<PhotoStats | null>(initial?.stats ?? null);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState('');

  const [relation, setRelation] = useState<Relation>(initial?.relation ?? NO_RELATION);
  const [relationRead, setRelationRead] = useState(Boolean(initial));
  const [plans, setPlans] = useState<EventListItem[]>(initial?.plans ?? []);
  const blocked = useBlockedUserIds();
  const isBlocked = Boolean(profile && blocked.has(profile.id));
  useFirstContent('person', Boolean(profile), Boolean(initial));

  const currentIdRef = useRef(id);
  currentIdRef.current = id;
  // Whose page is on screen: a reload for the same person stays silent.
  const shownIdRef = useRef<string | null>(initial ? id : null);

  // Their upcoming concerts once you follow them (and only if they share
  // them). get_profile_page brings them; this is for a follow tapped here and
  // for the fallback without it.
  const plansRequest = useRef(0);
  const loadPlans = (profileId: string) => {
    const request = ++plansRequest.current;
    friendsService
      .going({ friendId: profileId })
      .catch(() => [])
      .then(async rows => {
        const groups = groupByEvent(rows);
        const cards = groups.length ? await fetchEventCards({ eventIds: groups.map(group => group.eventId) }) : [];
        if (request === plansRequest.current && currentIdRef.current === profileId) setPlans(cards);
      })
      .catch(() => undefined);
  };

  // `silent`: a refresh (pull to refresh, their new upload, the account
  // arriving) keeps the page on screen, and a failure keeps what is shown.
  const loadProfile = async (silent = false) => {
    const requestedId = id;
    const key = cacheKey;
    const isMine = viewerId === requestedId;
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const page = await fetchProfilePage(requestedId, mySubjectRef.current);
      if (currentIdRef.current !== requestedId) return;
      setProfile(page.profile);
      setMoments(page.moments);
      setEvents(page.events);
      setStats(page.stats);
      setRelation(page.relation);
      // The fallback reads the relation with the account's subject: without
      // it yet, the effect below reads it once it arrives.
      setRelationRead(!viewerId || isMine || Boolean(mySubjectRef.current) || page.plans !== null);
      plansRequest.current += 1;
      if (page.plans !== null) setPlans(page.plans);
      else if (page.relation.iFollow && viewerId && !isMine) loadPlans(requestedId);
      else setPlans([]);
      shownIdRef.current = requestedId;
      setError('');
      writeCache<ProfilePage>(key, page);
    } catch {
      if (!silent && currentIdRef.current === requestedId) setError('Perfil no encontrado.');
    } finally {
      if (currentIdRef.current === requestedId) setLoading(false);
    }
  };

  useEffect(() => {
    const cached = readCache<ProfilePage>(cacheKey);
    if (cached) {
      setProfile(cached.profile);
      setMoments(cached.moments);
      setEvents(cached.events);
      setStats(cached.stats);
      setRelation(cached.relation);
      setRelationRead(true);
      setPlans(cached.plans ?? []);
      setLoading(false);
      setError('');
      shownIdRef.current = id;
    } else if (shownIdRef.current !== id) {
      setProfile(null);
      setMoments([]);
      setEvents([]);
      setStats(null);
      setRelation(NO_RELATION);
      setPlans([]);
    }
    // Same person on screen (the account arrived, or a saved copy): refresh
    // behind instead of going back to the skeleton.
    void loadProfile(shownIdRef.current === id);
  }, [id, viewerId]);

  // The fallback could not read the relation before the account's subject
  // arrived: read it now, quietly.
  const theirSubjectId = profile?.subject_id ?? null;
  const theirId = profile?.id ?? null;
  useEffect(() => {
    if (!mySubjectId || relationRead || !theirSubjectId || !theirId || theirId === viewerId) return undefined;
    let live = true;
    friendsService
      .relation(mySubjectId, theirSubjectId)
      .then(next => {
        if (!live) return;
        setRelation(next);
        setRelationRead(true);
        if (next.iFollow) loadPlans(theirId);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [mySubjectId, relationRead, theirSubjectId, theirId, viewerId]);

  // «Seguir» tapped on one of their moments, open over this page: the button
  // here reads the relation again.
  useEffect(() => {
    const onFollows = () => {
      if (getMomentViewerSession()) setRelationRead(false);
    };
    window.addEventListener(FOLLOWS_CHANGED, onFollows);
    return () => window.removeEventListener(FOLLOWS_CHANGED, onFollows);
  }, []);

  useOwnPostPublished(post => {
    if (post.authorId === id) void loadProfile(true);
  });
  const contentRef = useRef<HTMLElement | null>(null);
  const pull = usePullToRefresh(contentRef, () => loadProfile(true));

  // «Seguir» / «Siguiendo» tapped here: their plans appear or go.
  const onRelationChange = (next: Relation) => {
    const wasFollowing = relation.iFollow;
    setRelation(next);
    if (!profile) return;
    if (next.iFollow && !wasFollowing) loadPlans(profile.id);
    if (!next.iFollow) {
      plansRequest.current += 1;
      setPlans([]);
    }
  };

  const eventCards = useMemo(() => new Map(events.map(event => [event.id, event])), [events]);

  const externalLinks = useMemo(() => {
    const links = (profile?.external_links || {}) as Record<string, string>;
    return Object.entries(links)
      .map(([key, value]) => ({ key, value }))
      .filter(link => Boolean(link.value));
  }, [profile]);

  const personLabel = profile ? blockTargetLabel(profile) : '';
  const isMine = Boolean(profile && user && profile.id === user.id);
  const nothingToShow = !isBlocked && moments.length === 0 && plans.length === 0;

  return (
    <AppShell headerProps={null} contentRef={contentRef}>
      <PullToRefreshIndicator {...pull} />
      {/* Back on top, like every detail page; blocking is in «Más opciones». */}
      <DetailHeader
        title={profile?.display_name || profile?.username || 'Perfil'}
        scrollRef={contentRef}
        fallbackHref="/tabs/events"
        actions={
          profile && !isMine ? (
            <button
              type="button"
              aria-label="Más opciones"
              aria-haspopup="dialog"
              onClick={() => setMenuOpen(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md"
            >
              <IconMore size={22} />
            </button>
          ) : null
        }
      />
      <div className="pt-[calc(60px+env(safe-area-inset-top,0px))]">
      {loading && (
        // A person's page: round face, name, @usuario, then their moments.
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-4 px-4 pt-4">
            <Skeleton className="h-[72px] w-[72px] shrink-0 rounded-full" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-3.5 w-24" />
            </div>
          </div>
          <ProfileTabSkeleton variant="moments" />
        </div>
      )}

      {!loading && error && <div className="p-4"><p className="text-sm text-rose-400">{error}</p></div>}

      {!loading && profile && (
        <>
          {/* A person: round face, name, @usuario and the follow button. */}
          <header className="flex items-center gap-4 px-4 pt-4">
            <Avatar
              name={profile.display_name || profile.username || 'Perfil'}
              src={profile.avatar_url}
              className="h-[72px] w-[72px] text-[24px]"
            />
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-[24px] font-bold leading-tight text-app-ink">
                {profile.display_name || profile.username || 'Desconocido'}
              </h1>
              {profile.username ? <p className="truncate text-sm text-white/55">@{profile.username}</p> : null}
              {relation.followsMe && !relation.iFollow ? <p className="text-[12px] text-white/45">Te sigue</p> : null}
            </div>
            {isBlocked ? null : user && !isMine && currentUserProfile?.subject_id && profile.subject_id ? (
              <FollowPersonButton
                mySubjectId={currentUserProfile.subject_id}
                theirSubjectId={profile.subject_id}
                relation={relation}
                onChange={onRelationChange}
              />
            ) : null}
            {!user ? (
              <button
                type="button"
                onClick={() => askForAccount(navigate, `Crea tu cuenta para seguir a ${personLabel} y ver lo que sube.`)}
                className="inline-flex min-h-10 items-center rounded-full bg-app-ink px-4 text-[13px] font-semibold text-app-bg"
              >
                Seguir
              </button>
            ) : null}
          </header>
          <PhotoStatsRow profileId={profile.id} stats={stats} className="px-4 pt-4" />
          {profile.bio ? <p className="px-4 pt-4 text-sm text-white/70">{profile.bio}</p> : null}
          {externalLinks.length > 0 ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-2 text-sm">
              {externalLinks.map(link => (
                <a
                  key={link.key}
                  href={link.value}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-9 max-w-full items-center truncate text-white/70 underline decoration-white/20 underline-offset-4"
                >
                  {link.value.replace(/^https?:\/\//, '')}
                </a>
              ))}
            </div>
          ) : null}

          {/* What you have in common: concerts you were both at or are both going to. */}
          {viewerId && !isMine && !isBlocked ? <SharedConcerts viewerId={viewerId} profileId={profile.id} className="px-4 pt-5" /> : null}

          {isBlocked ? (
            <div className="mx-4 mt-5 flex flex-col gap-1 rounded-2xl border border-app-line bg-app-surface p-4">
              <p className="text-sm text-white/70">Has bloqueado a {personLabel}. No ves sus momentos y no ve los tuyos.</p>
              <BlockUserButton profileId={profile.id} label={personLabel} />
            </div>
          ) : null}

          {plans.length ? (
            <section aria-label="Sus planes" className="px-4 pt-6">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-white/45">Va a</p>
              <div className="-mr-4 mt-3 flex gap-3 overflow-x-auto pr-4 pt-1">
                {plans.map(event => (
                  <EventPosterTile
                    key={event.id}
                    className="w-[130px] shrink-0"
                    event={{ ...event, cover_image_url: getEventCoverImage(event) }}
                    onSelect={selected => navigate(`/event/${selected.id}`)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Their moments, one block per concert (each block opens its
              concert): no separate list of the same concerts. */}
          {!isBlocked && moments.length > 0 ? (
            <section aria-label="Sus momentos" className="pt-6">
              <p className="px-4 pb-3 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-white/45">Momentos</p>
              <MomentsByConcert moments={moments} cards={eventCards} />
            </section>
          ) : null}

          {nothingToShow ? (
            <p className="px-4 pt-6 text-sm text-white/55">
              {isMine ? 'Aún no has subido momentos.' : `${personLabel} aún no ha subido momentos.`}
            </p>
          ) : null}
          <div className="h-[calc(32px+env(safe-area-inset-bottom,0px))]" />

          <Modal isOpen={menuOpen} onDidDismiss={() => setMenuOpen(false)} initialBreakpoint={0.35} title={`Opciones de ${personLabel}`}>
            <div className="flex flex-col gap-2 p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))]">
              <p className="m-0 mb-1 truncate text-sm text-white/60">{personLabel}</p>
              <BlockUserButton
                profileId={profile.id}
                label={personLabel}
                className="flex min-h-12 items-center gap-3 rounded-2xl border border-app-line bg-app-surface px-4 text-left text-[15px] font-semibold text-app-ink disabled:opacity-50"
                onBlocked={() => setMenuOpen(false)}
              />
            </div>
          </Modal>
        </>
      )}
      </div>
    </AppShell>
  );
};

export default ProfileDetail;
