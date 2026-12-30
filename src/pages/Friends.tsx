import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppShell from '../components/AppShell';
import ShareSheet from '../components/ShareSheet';
import { IconCheckCircle, IconShare, IconUser } from '../components/icons';
import Avatar from '../components/ui/Avatar';
import CoverImage from '../components/ui/CoverImage';
import DetailHeader from '../components/ui/DetailHeader';
import GeneratedPoster from '../components/ui/GeneratedPoster';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { eventCacheKey, writeCache } from '../data/pageCache';
import { searchAll } from '../features/discover/services/discoverSearch.service';
import EventPosterTile from '../features/events/components/EventPosterTile';
import { dateBlock, startLabel } from '../features/events/upcomingListing';
import { getEventCoverImage, getEventCoverSources, getPrimaryArtistName } from '../features/events/utils';
import {
  buildPlans,
  coincidences,
  groupPlansByDate,
  suggestionReason,
  type AmigosPlan,
} from '../features/friends/amigosPlans';
import FollowPersonButton from '../features/friends/FollowPersonButton';
import FriendAvatars from '../features/friends/FriendAvatars';
import PeopleSheet from '../features/friends/PeopleSheet';
import { proofLabel } from '../features/friends/socialProof';
import { friendsService, type AmigosPage, type Person, type Relation } from '../services/friends.service';

// Perfil → «Amigos» (/amigos). «Amigos» are the people you follow. From top
// to bottom: find people, where several of them (or they and you) coincide,
// their upcoming concerts by when («Hoy», «Este finde»…), people you may
// know with the reason, and the people you follow. Everything but the search
// comes in one request (get_amigos_page).

type Row = Person & Relation & { reason?: string };

const NO_RELATION: Relation = { iFollow: false, followsMe: false };
const MIN_SEARCH = 2;

const SectionTitle: React.FC<{ id?: string; children: React.ReactNode; count?: number }> = ({ id, children, count }) => (
  <h2 id={id} className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-white/45">
    {children}
    {count ? <span className="ml-1.5 text-white/35">{count}</span> : null}
  </h2>
);

const PersonRow: React.FC<{
  person: Row;
  mySubjectId: string | null;
  onChange: (relation: Relation) => void;
  onOpen: () => void;
}> = ({ person, mySubjectId, onChange, onOpen }) => (
  <li className="flex items-center gap-3 py-2">
    <button type="button" onClick={onOpen} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left">
      <Avatar name={person.name} src={person.avatarUrl} className="h-11 w-11 text-[15px]" />
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold text-app-ink">{person.name}</span>
        {person.reason || person.username ? (
          <span className={`block text-[13px] text-white/50 ${person.reason ? "line-clamp-2" : "truncate"}`}>{person.reason || `@${person.username}`}</span>
        ) : null}
      </span>
    </button>
    {mySubjectId && person.subjectId ? (
      <FollowPersonButton mySubjectId={mySubjectId} theirSubjectId={person.subjectId} relation={person} onChange={onChange} />
    ) : null}
  </li>
);

// One concert of the agenda: the square date block and the poster as in every
// list of the app, then who goes. The row opens the concert; the faces open
// the list of people.
const PlanRow: React.FC<{ plan: AmigosPlan; now: Date; onOpen: () => void; onPeople: () => void }> = ({ plan, now, onOpen, onPeople }) => {
  const { event, friends, mine } = plan;
  const artist = getPrimaryArtistName(event);
  const date = dateBlock(event, now);
  const venue = event.venue_place?.name || event.city || null;
  return (
    <li className="py-2" data-amigos-plan={event.id}>
      <button type="button" onClick={onOpen} className="flex min-h-[58px] w-full items-center gap-2.5 text-left">
        <span className="sr-only">{date.label}, </span>
        <span aria-hidden="true" className="flex h-11 w-11 shrink-0 flex-col items-center justify-center border border-app-line bg-app-surface leading-none">
          <span className="font-mono text-[9px] font-semibold tracking-[0.08em] text-white/60">{date.weekday}</span>
          <span className="mt-0.5 font-display text-[17px] font-bold text-app-ink">{date.day}</span>
        </span>
        <span className="relative h-11 w-9 shrink-0 overflow-hidden">
          <CoverImage
            sources={getEventCoverSources(event)}
            className="absolute inset-0 h-full w-full object-cover"
            fallback={<GeneratedPoster title={artist} variant="thumb" />}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[15px] font-bold leading-snug text-app-ink line-clamp-1">{artist}</span>
          <span className="mt-0.5 block text-[12px] text-[#c9c5bd] line-clamp-1">
            <span className="font-mono font-semibold text-app-accent">{startLabel(event, now)}</span>
            {venue ? ` · ${venue}` : ''}
          </span>
        </span>
      </button>
      <div className="flex items-center gap-2 pl-[54px]">
        <button type="button" onClick={onPeople} aria-haspopup="dialog" className="flex min-h-11 min-w-0 items-center gap-2 text-left">
          <FriendAvatars friends={friends} max={3} size="h-6 w-6 text-[10px]" />
          <span className="min-w-0 truncate text-[13px] font-semibold text-app-ink">{proofLabel('going', friends.map(friend => friend.name))}</span>
        </button>
        {mine ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 border border-app-line px-1.5 py-0.5 font-mono text-[11px] font-semibold text-app-ink/80">
            <IconCheckCircle size={12} />
            Tú también
          </span>
        ) : null}
      </div>
    </li>
  );
};

const Friends: React.FC = () => {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const contentRef = useRef<HTMLElement | null>(null);
  const mySubjectId = profile?.subject_id ?? null;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<AmigosPage | null>(null);
  const [failed, setFailed] = useState(false);
  // Follows changed on this screen, by profile id: rows keep their place and
  // only their button changes.
  const [changed, setChanged] = useState<Record<string, Relation>>({});
  const [found, setFound] = useState<Row[] | null>(null);
  const [sharing, setSharing] = useState(false);
  const [peopleOf, setPeopleOf] = useState<AmigosPlan | null>(null);
  const now = useMemo(() => new Date(), []);

  useEffect(() => {
    if (!user) return undefined;
    let live = true;
    setFailed(false);
    friendsService
      .amigosPage(mySubjectId)
      .then(next => {
        if (!live) return;
        // Any concert listed here opens at once.
        for (const event of next.events) writeCache(eventCacheKey(event.id), event, { persist: false });
        setPage(next);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [user, mySubjectId]);

  const relationOf = useMemo(() => {
    const known = new Map<string, Relation>();
    for (const person of page?.people || []) known.set(person.id, { iFollow: person.iFollow, followsMe: person.followsMe });
    for (const person of page?.suggestions || []) known.set(person.id, { iFollow: false, followsMe: person.followsMe });
    return (id: string): Relation => changed[id] ?? known.get(id) ?? NO_RELATION;
  }, [page, changed]);

  // People by name or @usuario: the same ranked, accent-blind search as
  // Explorar (search_all, which applies privacy and blocks), people only.
  const term = query.trim().replace(/^@+/, '');
  const searching = term.length >= MIN_SEARCH;
  useEffect(() => {
    if (!searching) {
      setFound(null);
      return undefined;
    }
    // Only the answer to what is typed now counts.
    let live = true;
    const timer = window.setTimeout(() => {
      searchAll(term, 'profile')
        .then(async hits => {
          const people = hits.filter(hit => hit.id !== user?.id);
          const subjects = await friendsService.subjectsOf(people.map(hit => hit.id)).catch(() => new Map<string, string>());
          if (!live) return;
          setFound(
            people.map(hit => ({
              id: hit.id,
              subjectId: subjects.get(hit.id) ?? null,
              name: hit.title,
              username: hit.subtitle,
              avatarUrl: hit.imageUrl,
              ...NO_RELATION,
            })),
          );
        })
        .catch(() => {
          if (live) setFound([]);
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [term, searching, user?.id]);

  const plans = useMemo(() => (page ? buildPlans(page, now) : []), [page, now]);
  const together = useMemo(() => coincidences(plans), [plans]);
  const groups = useMemo(() => groupPlansByDate(plans, now), [plans, now]);
  const following = useMemo(() => (page?.people || []).filter(person => person.iFollow), [page]);
  const suggestions = useMemo<Row[]>(
    () => (page?.suggestions || []).map(person => ({ ...person, iFollow: false, reason: suggestionReason(person) })),
    [page],
  );
  // Nobody either way and nobody to suggest: the page is an invitation.
  const alone = Boolean(page) && following.length === 0 && suggestions.length === 0;
  const myLink = user ? `${window.location.origin}/profile/${user.id}` : '';

  const list = (rows: Row[]) => (
    <ul className="flex flex-col divide-y divide-white/[0.06]">
      {rows.map(person => (
        <PersonRow
          key={person.id}
          person={{ ...person, ...relationOf(person.id) }}
          mySubjectId={mySubjectId}
          onChange={relation => setChanged(previous => ({ ...previous, [person.id]: relation }))}
          onOpen={() => navigate(`/profile/${person.id}`)}
        />
      ))}
    </ul>
  );

  const invite = (
    <button
      type="button"
      onClick={() => setSharing(true)}
      className="inline-flex min-h-11 shrink-0 items-center gap-2 border border-app-line px-3.5 text-[13px] font-semibold text-app-ink"
    >
      <IconShare size={16} /> Invitar
    </button>
  );

  return (
    <AppShell headerProps={null} contentRef={contentRef}>
      <DetailHeader title="Amigos" scrollRef={contentRef} fallbackHref="/tabs/profile" />
      <div className="mx-auto flex max-w-lg flex-col gap-7 px-4 pb-[calc(40px+env(safe-area-inset-bottom,0px))] pt-[calc(72px+env(safe-area-inset-top,0px))]">
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <h1 className="font-display text-2xl font-bold text-app-ink">Amigos</h1>
            {invite}
          </div>
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            aria-label="Buscar personas"
            placeholder="Busca por nombre o @usuario"
            value={query}
            onChange={event => setQuery(event.target.value)}
            className="h-12 w-full border border-app-line bg-app-surface px-4 text-[15px] text-app-ink outline-none placeholder:text-white/40 focus:border-app-accent/70"
          />
        </div>

        {searching ? (
          found === null ? (
            <SkeletonRegion label="Buscando personas">
              <Skeleton className="h-[60px] w-full" />
            </SkeletonRegion>
          ) : found.length ? (
            list(found)
          ) : (
            <p className="text-sm text-white/55">Nadie con ese nombre. Invítale a Live Space con «Invitar».</p>
          )
        ) : !page ? (
          failed ? (
            <p className="text-sm text-white/55">No se ha podido cargar. Revisa tu conexión y vuelve a entrar.</p>
          ) : (
            <SkeletonRegion label="Cargando amigos" className="flex flex-col gap-3">
              <Skeleton className="h-[58px] w-full" />
              <Skeleton className="h-[58px] w-full" />
              <Skeleton className="h-[58px] w-full" />
            </SkeletonRegion>
          )
        ) : alone ? (
          <section aria-labelledby="amigos-vacio" className="flex flex-col items-start gap-4 border border-dashed border-white/25 p-5">
            <span className="flex h-12 w-12 items-center justify-center border border-app-line text-app-ink">
              <IconUser size={22} />
            </span>
            <div>
              <h2 id="amigos-vacio" className="font-display text-xl font-bold text-app-ink">Trae a tu gente</h2>
              <p className="mt-1.5 text-[15px] leading-snug text-white/65">
                Sigue a quien va a conciertos contigo y verás aquí a cuáles va, dónde coincidís y qué le gusta. Búscale arriba o
                envíale tu perfil para que te encuentre.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSharing(true)}
              className="inline-flex min-h-12 items-center gap-2 bg-app-ink px-5 text-[15px] font-bold text-app-bg"
            >
              <IconShare size={18} /> Invitar amigos
            </button>
          </section>
        ) : (
          <>
            {together.length ? (
              <section aria-labelledby="amigos-coinciden" className="flex flex-col gap-3">
                <SectionTitle id="amigos-coinciden">Donde coincidís</SectionTitle>
                <div className="-mr-4 flex gap-3 overflow-x-auto pr-4">
                  {together.map(plan => (
                    <div key={plan.event.id} className="flex w-[140px] shrink-0 flex-col gap-1.5">
                      <EventPosterTile
                        className="w-full"
                        event={{ ...plan.event, cover_image_url: getEventCoverImage(plan.event) }}
                        onSelect={selected => navigate(`/event/${selected.id}`)}
                      />
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        aria-label={`${proofLabel('going', plan.friends.map(friend => friend.name))}${plan.mine ? ', y tú' : ''}`}
                        onClick={() => setPeopleOf(plan)}
                        className="flex min-h-11 items-center gap-2 text-left"
                      >
                        <FriendAvatars friends={plan.friends} max={2} size="h-6 w-6 text-[10px]" />
                        <span className="min-w-0 truncate text-[12px] text-white/65">
                          {plan.friends.length === 1 ? plan.friends[0].name.split(' ')[0] : `${plan.friends.length} amigos`}
                          {plan.mine ? ' y tú' : ''}
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {groups.length ? (
              <section aria-labelledby="amigos-planes" className="flex flex-col gap-4">
                <h2 id="amigos-planes" className="font-display text-xl font-bold text-app-ink">A qué van</h2>
                {groups.map(group => (
                  <div key={group.key} className="flex flex-col gap-1">
                    <SectionTitle count={group.plans.length}>{group.title}</SectionTitle>
                    <ul className="flex flex-col divide-y divide-white/[0.06]">
                      {group.plans.map(plan => (
                        <PlanRow
                          key={plan.event.id}
                          plan={plan}
                          now={now}
                          onOpen={() => navigate(`/event/${plan.event.id}`)}
                          onPeople={() => setPeopleOf(plan)}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            ) : following.length ? (
              <p className="text-[14px] text-white/55">
                La gente que sigues aún no ha marcado conciertos. Cuando alguien diga «Voy», lo verás aquí.
              </p>
            ) : null}

            {suggestions.length ? (
              <section aria-labelledby="amigos-sugerencias" className="flex flex-col gap-1">
                <SectionTitle id="amigos-sugerencias">Quizá conozcas</SectionTitle>
                {list(suggestions)}
              </section>
            ) : null}

            {following.length ? (
              <section aria-labelledby="amigos-sigues" className="flex flex-col gap-1">
                <SectionTitle id="amigos-sigues" count={following.length}>Sigues</SectionTitle>
                {list(following)}
              </section>
            ) : (
              <div className="flex flex-col items-start gap-3 border border-dashed border-white/25 p-4">
                <p className="text-[14px] text-white/65">Aún no sigues a nadie. Sigue a alguien y verás a qué conciertos va.</p>
                <button type="button" onClick={() => setSharing(true)} className="inline-flex min-h-11 items-center gap-2 bg-app-ink px-4 text-[14px] font-bold text-app-bg">
                  <IconShare size={16} /> Invitar amigos
                </button>
              </div>
            )}
          </>
        )}
      </div>
      <PeopleSheet
        isOpen={Boolean(peopleOf)}
        onClose={() => setPeopleOf(null)}
        title="Amigos que van"
        people={(peopleOf?.friends || []).map(friend => {
          const person = page?.people.find(known => known.id === friend.friendId);
          return {
            id: friend.friendId,
            subjectId: person?.subjectId ?? null,
            name: friend.name,
            username: friend.username,
            avatarUrl: friend.avatarUrl,
            ...relationOf(friend.friendId),
          };
        })}
      />
      <ShareSheet isOpen={sharing} onClose={() => setSharing(false)} link={myLink} kind="profile" />
    </AppShell>
  );
};

export default Friends;
