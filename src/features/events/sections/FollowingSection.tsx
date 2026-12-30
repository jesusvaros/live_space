import React, { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Avatar from '../../../components/ui/Avatar';
import { IconBell, IconPlus } from '../../../components/icons';
import { FollowedEntity } from '../../../hooks/useFollowedEntities';
import { EventListItem } from '../types';
import { getPrimaryArtistName } from '../utils';
import HomeSectionHeader from './HomeSectionHeader';
import HomeSectionSkeleton from './HomeSectionSkeleton';
import { nextConcertById, orderByNextConcert } from '../followedOrder';
import { TIME_TBC_LABEL } from '../upcomingListing';

type FollowingSectionProps = {
  events: EventListItem[];
  entities: FollowedEntity[];
  signedIn: boolean;
  /** Whom they follow is on its way and nothing is saved. */
  loading?: boolean;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_NEXT = 3;
// Announced in the last few days: flagged so a new date does not go unnoticed.
const NEW_MS = 3 * 24 * 60 * 60 * 1000;

const Chevron = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="shrink-0 opacity-70">
    <path d="M9 6l6 6-6 6" />
  </svg>
);

const sameDay = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate();

const time = (date: Date) => date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const weekday = (date: Date) => date.toLocaleDateString('es-ES', { weekday: 'short' }).replace('.', '').toUpperCase();

type FollowedEvent = { event: EventListItem; reason: string; startsAt: Date };

// "Lo que sigues": followed artists and venues, ringed when they play this
// week, and the next concerts that involve them.
const FollowingSection: React.FC<FollowingSectionProps> = ({ events, entities, signedIn, loading = false }) => {
  const navigate = useNavigate();

  const { upcoming, soonIds } = useMemo(() => {
    const artistIds = new Set(entities.filter(entity => entity.kind === 'artist').map(entity => entity.id));
    const venueIds = new Set(entities.filter(entity => entity.kind === 'venue').map(entity => entity.id));
    const festivalIds = new Set(entities.filter(entity => entity.kind === 'festival').map(entity => entity.id));
    const now = Date.now();
    // Tonight's concert stays listed for a few hours after doors.
    const from = now - 4 * 60 * 60 * 1000;
    const list: FollowedEvent[] = [];
    const soon = new Set<string>();
    for (const event of events) {
      const startsAt = new Date(event.starts_at);
      if (startsAt.getTime() < from) continue;
      const artistMatch = (event.event_artists || []).find(entry => entry.artist?.id && artistIds.has(entry.artist.id));
      const venueMatch = event.venue_place?.id && venueIds.has(event.venue_place.id) ? event.venue_place.id : null;
      const festivalMatch = event.festival_id && festivalIds.has(event.festival_id) ? event.festival_id : null;
      if (!artistMatch && !venueMatch && !festivalMatch) continue;
      const reason = artistMatch ? 'sigues al artista' : festivalMatch ? 'sigues el festival' : 'sigues la sala';
      list.push({ event, reason, startsAt });
      if (startsAt.getTime() - now <= WEEK_MS) {
        if (artistMatch?.artist?.id) soon.add(artistMatch.artist.id);
        if (venueMatch) soon.add(venueMatch);
        if (festivalMatch) soon.add(festivalMatch);
      }
    }
    list.sort((left, right) => left.startsAt.getTime() - right.startsAt.getTime());
    return { upcoming: list.slice(0, MAX_NEXT), soonIds: soon };
  }, [entities, events]);

  // Whoever plays next goes first, each with the day under the name.
  const nextById = useMemo(() => nextConcertById(entities, events, Date.now()), [entities, events]);
  const ordered = useMemo(() => orderByNextConcert(entities, nextById), [entities, nextById]);

  if (loading && entities.length === 0) return <HomeSectionSkeleton variant="avatars" label="Cargando lo que sigues" />;

  if (!signedIn || entities.length === 0) {
    return (
      <p className="px-4 pt-5 text-sm text-white/65">
        <Link to="/tabs/discover" className="font-semibold text-app-accent">Sigue artistas y salas</Link>{' '}
        y aquí verás cuándo tocan.
      </p>
    );
  }

  const today = new Date();

  return (
    <section aria-labelledby="lo-que-sigues" className="flex flex-col gap-3.5 px-4 pt-8">
      <HomeSectionHeader
        id="lo-que-sigues"
        title="Lo que sigues"
        kicker="Artistas y salas"
        icon={<IconBell size={20} />}
        action={
          <Link
            to="/tabs/profile"
            state={{ profileTab: 'following' }}
            className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-app-accent"
          >
            Gestionar
          </Link>
        }
      />

      <div className="-mr-4 flex gap-3.5 overflow-x-auto pr-4">
        {ordered.map(entity => {
          const ringed = soonIds.has(entity.id);
          const nextAt = nextById.get(entity.id);
          const nextDate = nextAt === undefined ? null : new Date(nextAt);
          const nextLabel = !nextDate
            ? null
            : sameDay(nextDate, today)
              ? 'HOY'
              : `${weekday(nextDate)} ${nextDate.getDate()}`;
          return (
            <button
              key={entity.subjectId}
              type="button"
              onClick={() => navigate(`/tabs/${entity.kind}/${entity.id}`)}
              className="flex w-[68px] shrink-0 flex-col items-center gap-1.5 text-app-ink"
            >
              <span className={`rounded-[18px] border-2 p-0.5 ${ringed ? 'border-app-accent' : 'border-app-line'}`}>
                <Avatar name={entity.name} src={entity.imageUrl} kind={entity.kind} badge className="h-[60px] w-[60px] text-[22px]" />
              </span>
              <span className={`w-full truncate text-center text-xs font-semibold ${ringed ? '' : 'text-[#c9c5bd]'}`}>
                {entity.name}
              </span>
              {nextLabel ? (
                <span className="-mt-1 font-mono text-[10px] font-semibold leading-none text-white/60">
                  <span className="sr-only">Próximo concierto: </span>
                  {nextLabel}
                </span>
              ) : null}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => navigate('/tabs/discover')}
          aria-label="Seguir a más artistas o salas"
          className="flex w-[68px] shrink-0 flex-col items-center gap-1.5 text-[#c9c5bd]"
        >
          <span className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-dashed border-app-line">
            <IconPlus size={22} />
          </span>
          <span className="text-xs font-semibold">Seguir más</span>
        </button>
      </div>

      {upcoming.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {upcoming.map(({ event, reason, startsAt }, index) => {
            const isToday = sameDay(startsAt, today);
            const artist = getPrimaryArtistName(event);
            const venue = event.venue_place?.name || event.city;
            if (index === 0 && isToday) {
              return (
                <li key={event.id}>
                  <button
                    type="button"
                    onClick={() => navigate(`/event/${event.id}`)}
                    className="flex w-full items-center gap-3 rounded-2xl bg-app-accent px-3 py-2.5 text-left text-[#14151a]"
                  >
                    <span className="w-[54px] text-center font-poster text-[30px] leading-[0.9]">Hoy</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-base font-bold">{artist} en {venue}</span>
                      <span className="text-[13px]">{event.time_tbc ? TIME_TBC_LABEL : time(startsAt)} · {reason}</span>
                    </span>
                    <Chevron />
                  </button>
                </li>
              );
            }
            return (
              <li key={event.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/event/${event.id}`)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-app-line bg-app-surface px-3 py-2.5 text-left text-app-ink"
                >
                  <span className="w-[54px] text-center">
                    <span className="block font-mono text-[11px] font-semibold text-app-accent">
                      {isToday ? 'HOY' : weekday(startsAt)}
                    </span>
                    <span className="block font-poster text-[26px] leading-none">{startsAt.getDate()}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-display text-base font-bold">{artist}</span>
                      {Date.now() - Date.parse(event.created_at) < NEW_MS ? (
                        <span className="shrink-0 rounded-full bg-app-accent px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#14151a]">
                          Nuevo
                        </span>
                      ) : null}
                    </span>
                    <span className="block truncate text-[13px] text-[#c9c5bd]">{venue} · {reason}</span>
                  </span>
                  <Chevron />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-[13px] text-white/55">Ninguno tiene conciertos anunciados este mes.</p>
      )}
    </section>
  );
};

export default FollowingSection;
