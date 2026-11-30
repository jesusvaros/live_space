import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EventListItem } from '../types';
import { getEventCoverSources, getPrimaryArtistName } from '../utils';
import CoverImage from '../../../components/ui/CoverImage';
import GeneratedPoster from '../../../components/ui/GeneratedPoster';
import HomeSectionHeader from './HomeSectionHeader';
import { IconCalendar, IconChevronDown, IconUser } from '../../../components/icons';
import { goingLabel, useGoingCounts } from '../goingCounts';
import { CityButton } from '../../agenda/CityPicker';
import { Skeleton, SkeletonRegion } from '../../../components/ui/Skeleton';
import { ConcertRowSkeleton } from './HomeSectionSkeleton';
import { UPCOMING_BATCH, UPCOMING_FILTERS, UpcomingFilter, applyFilter, groupByDay, upcomingInCity } from '../upcomingListing';

type CityListingSectionProps = {
  /** The listings; only the chosen city's are shown. */
  events: EventListItem[];
  city: string;
  /** Opens the home's city picker (the same one as the top of Inicio). */
  onOpenCityPicker: () => void;
  loading: boolean;
  error?: string | null;
};

const timeLabel = (iso: string) =>
  new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

const EMPTY_WHEN: Record<Exclude<UpcomingFilter, 'all'>, string> = {
  today: 'hoy',
  weekend: 'este finde',
  week: 'esta semana',
};

// The city's upcoming concerts in order from now, under a header per day,
// a batch at a time. «Hoy», «Este finde» and «Esta semana» narrow the same
// list; by default it is the whole list.
const CityListingSection: React.FC<CityListingSectionProps> = ({ events, city, onOpenCityPicker, loading, error }) => {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<UpcomingFilter>('all');
  const [shown, setShown] = useState(UPCOMING_BATCH);

  // «Now» moves with the data (a refresh, another city), not on every render.
  const now = useMemo(() => new Date(), [events, city]);
  const upcoming = useMemo(() => upcomingInCity(events, city, now), [city, events, now]);
  const counts = useMemo(
    () => new Map(UPCOMING_FILTERS.map(option => [option.key, applyFilter(upcoming, option.key, now).length])),
    [now, upcoming],
  );
  const filtered = useMemo(() => applyFilter(upcoming, filter, now), [filter, now, upcoming]);
  const visible = useMemo(() => filtered.slice(0, shown), [filtered, shown]);
  const days = useMemo(() => groupByDay(visible, now), [now, visible]);
  const remaining = filtered.length - visible.length;

  // Another city or filter starts again from the first batch.
  useEffect(() => {
    setShown(UPCOMING_BATCH);
  }, [city, filter]);
  useEffect(() => {
    setFilter('all');
  }, [city]);

  const visibleIds = useMemo(() => visible.map(event => event.id), [visible]);
  const goingCounts = useGoingCounts(visibleIds);

  const total = upcoming.length;

  return (
    <section className="flex flex-col gap-3.5">
      <HomeSectionHeader
        title="Próximos conciertos"
        kicker={total > 0 ? `${total} ${total === 1 ? 'concierto anunciado' : 'conciertos anunciados'}` : 'En tu ciudad'}
        icon={<IconCalendar size={20} />}
      />

      {/* The city (its pin and pill shape) first, then the quick filters of the same list. */}
      <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4">
        <CityButton label={city} onClick={onOpenCityPicker} className="max-w-[60%] shrink-0" />
        {total > 0 ? (
          <div className="flex shrink-0 gap-2" role="group" aria-label="Cuándo">
            {UPCOMING_FILTERS.map(option => {
              const active = option.key === filter;
              const count = counts.get(option.key) ?? 0;
              const empty = option.key !== 'all' && count === 0;
              return (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={active}
                  disabled={empty && !active}
                  onClick={() => setFilter(option.key)}
                  className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 border px-3 text-[13px] font-semibold transition ${
                    active ? 'border-app-ink bg-app-ink text-app-bg' : 'border-app-line bg-app-surface text-app-ink'
                  } ${empty && !active ? 'opacity-45' : ''}`}
                >
                  {option.label}
                  {option.key !== 'all' ? <span className="font-mono text-[11px] opacity-70">{count}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {loading && total === 0 ? (
        <SkeletonRegion label="Cargando próximos conciertos" className="space-y-2">
          <Skeleton className="h-3 w-16" />
          {[0, 1, 2, 3].map(index => (
            <ConcertRowSkeleton key={index} height={90} />
          ))}
        </SkeletonRegion>
      ) : error ? (
        <p className="text-sm text-rose-400">{error}</p>
      ) : filtered.length === 0 ? (
        <div className="border border-dashed border-app-line p-5 text-center">
          {filter === 'all' ? (
            <p className="text-sm text-white/70">No hay conciertos anunciados en {city}.</p>
          ) : (
            <>
              <p className="text-sm text-white/70">
                No hay conciertos anunciados en {city} {EMPTY_WHEN[filter]}.
              </p>
              <button
                type="button"
                className="mt-3 min-h-11 border border-app-line px-4 text-sm font-semibold text-white"
                onClick={() => setFilter('all')}
              >
                Ver todos los próximos
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {days.map(day => (
            <section key={day.key} aria-labelledby={`proximos-${day.key}`} className="flex flex-col gap-2">
              <h3
                id={`proximos-${day.key}`}
                className="flex items-center gap-2 border-b border-app-line pb-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-white/60"
              >
                <span aria-hidden="true" className="h-2 w-2 shrink-0 bg-app-ink/60" />
                {day.label}
              </h3>
              <ul className="space-y-2">
                {day.events.map(event => {
                  const artist = getPrimaryArtistName(event);
                  const venue = event.venue_place?.name || event.address || city;
                  const subtitle =
                    event.name && !event.name.toLowerCase().includes(artist.toLowerCase()) ? `${venue} · ${event.name}` : venue;
                  const going = goingLabel(goingCounts.get(event.id));
                  return (
                    <li key={event.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/event/${event.id}`)}
                        className="flex w-full items-center gap-3 border border-app-line bg-app-surface p-2 text-left transition hover:border-white/25"
                      >
                        <div className="relative h-[72px] w-[58px] shrink-0 overflow-hidden">
                          <CoverImage
                            sources={getEventCoverSources(event)}
                            className="absolute inset-0 h-full w-full object-cover"
                            fallback={<GeneratedPoster title={artist} variant="thumb" />}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-[11px] font-semibold text-app-accent">{timeLabel(event.starts_at)}</p>
                          <p className="mt-0.5 font-display text-base font-bold leading-snug text-app-ink line-clamp-1">
                            {artist}
                          </p>
                          <p className="mt-0.5 text-[13px] text-[#c9c5bd] line-clamp-1">{subtitle}</p>
                        </div>
                        {going ? (
                          <span className="inline-flex shrink-0 items-center gap-1 self-start border border-app-line px-2 py-1 font-mono text-[11px] font-semibold text-app-ink/80">
                            <IconUser size={12} />
                            {going}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {remaining > 0 ? (
            <button
              type="button"
              onClick={() => setShown(count => count + UPCOMING_BATCH)}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 border border-app-line px-4 text-sm font-semibold text-app-ink"
            >
              Ver más
              <span className="font-mono text-[11px] text-white/55">quedan {remaining}</span>
              <IconChevronDown size={16} />
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
};

export default CityListingSection;
