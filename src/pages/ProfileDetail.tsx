import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Skeleton } from '../components/ui/Skeleton';
import ProfileTabSkeleton from '../features/profile/ProfileTabSkeleton';
import { useNavigate, useParams } from 'react-router-dom';
import { Event, Profile, VenuePlace, PostWithSetlist, Artist } from '../lib/types';
import { friendsService, groupByEvent, type Relation } from '../services/friends.service';
import Avatar from '../components/ui/Avatar';
import FollowPersonButton from '../features/friends/FollowPersonButton';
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
import { blockTargetLabel } from '../features/blocks/blocking';
import { useBlockedUserIds } from '../features/blocks/useBlockedUsers';
import { useOwnPostPublished } from '../features/moments/livePosts';
import { usePullToRefresh } from '../shared/pullToRefresh/usePullToRefresh';
import PullToRefreshIndicator from '../shared/pullToRefresh/PullToRefreshIndicator';

type ProfileEvent = Event & {
  organizer?: Profile | null;
  venue_place?: VenuePlace | null;
  event_artists?: { artist: Artist | null }[];
};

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
  const [events, setEvents] = useState<ProfileEvent[]>((initial?.events ?? []) as ProfileEvent[]);
  const [venuePlaces] = useState<VenuePlace[]>([]);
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
      setEvents(page.events as ProfileEvent[]);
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
      setEvents(cached.events as ProfileEvent[]);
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

  const eventCards = useMemo(() => new Map(events.map(event => [event.id, event as EventListItem])), [events]);

  const externalLinks = useMemo(() => {
    const links = (profile?.external_links || {}) as Record<string, string>;
    return Object.entries(links)
      .map(([key, value]) => ({ key, value }))
      .filter(link => Boolean(link.value));
  }, [profile]);

  return (
    <AppShell contentRef={contentRef}>
      <PullToRefreshIndicator {...pull} />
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
            {user && profile.id !== user.id && currentUserProfile?.subject_id && profile.subject_id ? (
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
                onClick={() => navigate('/welcome')}
                className="inline-flex min-h-10 items-center rounded-full bg-app-ink px-4 text-[13px] font-semibold text-app-bg"
              >
                Seguir
              </button>
            ) : null}
          </header>
          <PhotoStatsRow profileId={profile.id} stats={stats} className="px-4 pt-4" />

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

              <div className="flex flex-col gap-8 p-4 pb-[calc(32px+env(safe-area-inset-bottom,0px))]">
                {isBlocked ? (
                  <p className="rounded-2xl border border-app-line bg-app-surface p-4 text-sm text-white/70">
                    Has bloqueado a {blockTargetLabel(profile)}. No ves sus momentos y no ve los tuyos.
                  </p>
                ) : null}
                {profile.bio && <p className="text-sm text-white/70">{profile.bio}</p>}

                {externalLinks.length > 0 && (
                  <section className="space-y-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-white/65">Enlaces</p>
                    <div className="space-y-2 text-sm">
                      {externalLinks.map(link => (
                        <a
                          key={link.key}
                          href={link.value}
                          target="_blank"
                          rel="noreferrer"
                          className="block text-white/70 hover:text-white"
                        >
                          {link.value.replace(/^https?:\/\//, '')}
                        </a>
                      ))}
                    </div>
                  </section>
                )}

                {profile.role === 'venue' && venuePlaces.length > 0 && (
                  <section className="space-y-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-white/65">Salas</p>
                    <div className="space-y-6">
                      {venuePlaces.map(venue => (
                        <div key={venue.id} className="space-y-2">
                          <div>
                            <p className="font-display text-lg font-bold text-white">{venue.name}</p>
                            <p className="text-sm text-white/70">{venue.address || venue.city}</p>
                            {(venue.venue_type || venue.capacity) && (
                              <p className="text-xs text-white/55">
                                {venue.venue_type || 'Sala'}{venue.capacity ? ` · aforo ${venue.capacity}` : ''}
                              </p>
                            )}
                          </div>
                          {venue.website_url && (
                            <a
                              href={venue.website_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] font-semibold uppercase tracking-[0.22em] text-white/70 hover:text-white"
                            >
                              {venue.website_url.replace(/^https?:\/\//, '')}
                            </a>
                          )}
                          {(venue.photos || []).length > 0 && (
                            <div className="-mx-4 flex gap-2 overflow-x-auto pb-1">
                              {venue.photos.slice(0, 8).map((url, index) => (
                                <div key={`${url}-${index}`} className="h-28 w-44 flex-shrink-0 overflow-hidden bg-white/5">
                                  <img src={url} alt="Sala" className="h-full w-full object-cover" />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <section className="space-y-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-white/65">Eventos</p>
                    <p className="mt-1 text-sm text-white/55">Conciertos vinculados a este perfil.</p>
                  </div>
                  {events.length === 0 ? (
                    <p className="text-sm text-white/55">Aún no hay eventos.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {events.map(event => (
                        <EventPosterTile
                          key={event.id}
                          event={event}
                          className="w-full"
                          onSelect={selected => navigate(`/event/${selected.id}`)}
                        />
                      ))}
                    </div>
                  )}
                </section>

                {isBlocked ? null : <section className="space-y-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-white/65">Momentos</p>
                    <p className="mt-1 text-sm text-white/55">Lo que ha subido, concierto a concierto.</p>
                  </div>
                  {moments.length === 0 ? (
                    <p className="text-sm text-white/55">Aún no hay momentos.</p>
                  ) : (
                    <div className="-mx-4">
                      <MomentsByConcert moments={moments} cards={eventCards} />
                    </div>
                  )}
                </section>}

                <BlockUserButton profileId={profile.id} label={blockTargetLabel(profile)} />

                <button
                  type="button"
                  className="bg-white/10 px-4 py-3 text-sm font-semibold text-white"
                  onClick={() => navigate(-1)}
                >
                  Volver
                </button>
              </div>
            </>
          )}
    </AppShell>
  );
};

export default ProfileDetail;
