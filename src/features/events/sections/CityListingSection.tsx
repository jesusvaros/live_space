import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EventListItem } from '../types';
import { getEventCoverSources, getPrimaryArtistName } from '../utils';
import CoverImage from '../../../components/ui/CoverImage';
import GeneratedPoster from '../../../components/ui/GeneratedPoster';
import HomeSectionHeader from './HomeSectionHeader';
import { IconCalendar, IconChevronDown, IconUser } from '../../../components/icons';
import { goingLabel, useGoingCounts } from '../goingCounts';
import { Skeleton, SkeletonRegion } from '../../../components/ui/Skeleton';
import { WEEK_CAP, concertsLabel, dateBlock, groupByWeek, timeLabel, upcomingInCity } from '../upcomingListing';

type CityListingSectionProps = {
  /** The listings; only the chosen city's are shown (the city is picked at the top of Inicio). */
  events: EventListItem[];
  city: string;
  loading: boolean;
  error?: string | null;
};

const ROW_HEIGHT = 58;

const chipClass = (active: boolean) =>
  `inline-flex min-h-10 shrink-0 items-center gap-1.5 border px-3 text-[13px] font-semibold transition ${
    active ? 'border-app-ink bg-app-ink text-app-bg' : 'border-app-line bg-app-surface text-app-ink'
  }`;

// The week chip and the weeks opened with «Ver más», kept while the app is
// open: coming back from a concert finds the list as it was left.
let remembered: { city: string; selected: string | null; expanded: string[] } | null = null;

/** Test helper. */
export const forgetListingView = () => {
  remembered = null;
};

// The city's upcoming concerts by week (Monday to Sunday): a strip of week
// chips to jump to one, then each week as one dense list where every row
// carries its own day («VIE 5») and time. By default every week is shown.
const CityListingSection: React.FC<CityListingSectionProps> = ({ events, city, loading, error }) => {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string | null>(() => (remembered?.city === city ? remembered.selected : null));
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(remembered?.city === city ? remembered.expanded : []),
  );

  // «Now» moves with the data (a refresh, another city), not on every render.
  const now = useMemo(() => new Date(), [events, city]);
  const upcoming = useMemo(() => upcomingInCity(events, city, now), [city, events, now]);
  const weeks = useMemo(() => groupByWeek(upcoming, now), [now, upcoming]);
  // A chosen week that a refresh emptied falls back to every week.
  const activeKey = selected && weeks.some(week => week.key === selected) ? selected : null;
  const shownWeeks = useMemo(
    () =>
      weeks
        .filter(week => !activeKey || week.key === activeKey)
        .map(week => {
          const open = Boolean(activeKey) || expanded.has(week.key) || week.events.length <= WEEK_CAP;
          return { ...week, visible: open ? week.events : week.events.slice(0, WEEK_CAP) };
        }),
    [activeKey, expanded, weeks],
  );

  // Another city starts again from every week, folded.
  const shownCityRef = useRef(city);
  useEffect(() => {
    if (shownCityRef.current === city) return;
    shownCityRef.current = city;
    setSelected(null);
    setExpanded(new Set());
  }, [city]);

  useEffect(() => {
    remembered = { city, selected, expanded: [...expanded] };
  }, [city, expanded, selected]);

  const visibleIds = useMemo(() => shownWeeks.flatMap(week => week.visible.map(event => event.id)), [shownWeeks]);
  const goingCounts = useGoingCounts(visibleIds);

  const total = upcoming.length;

  return (
    <section className="flex flex-col gap-3.5">
      <HomeSectionHeader
        title="Próximos conciertos"
        kicker={total > 0 ? `${total} ${total === 1 ? 'concierto anunciado' : 'conciertos anunciados'}` : `En ${city}`}
        icon={<IconCalendar size={20} />}
      />

      {weeks.length > 1 ? (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5" role="group" aria-label="Semanas">
          <button type="button" aria-pressed={!activeKey} onClick={() => setSelected(null)} className={chipClass(!activeKey)}>
            Todas
            <span className="font-mono text-[11px] opacity-70">{total}</span>
          </button>
          {weeks.map(week => (
            <button
              key={week.key}
              type="button"
              aria-pressed={week.key === activeKey}
              aria-label={`${week.label}, ${concertsLabel(week.events.length)}`}
              onClick={() => setSelected(week.key === activeKey ? null : week.key)}
              className={chipClass(week.key === activeKey)}
            >
              {week.chip}
              <span className="font-mono text-[11px] opacity-70">{week.events.length}</span>
            </button>
          ))}
        </div>
      ) : null}

      {loading && total === 0 ? (
        <SkeletonRegion label="Cargando próximos conciertos" className="flex flex-col gap-3">
          <div className="flex gap-2">
            {[0, 1, 2].map(index => (
              <Skeleton key={index} className="h-10 w-24 shrink-0" />
            ))}
          </div>
          <Skeleton className="h-3 w-28" />
          <div className="divide-y divide-app-line border-y border-app-line">
            {[0, 1, 2, 3, 4, 5].map(index => (
              <div key={index} className="flex items-center gap-2.5 py-1.5" style={{ height: ROW_HEIGHT }}>
                <Skeleton className="h-11 w-11 shrink-0" />
                <Skeleton className="h-11 w-9 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-3/5" />
                  <Skeleton className="h-3 w-2/5" />
                </div>
              </div>
            ))}
          </div>
        </SkeletonRegion>
      ) : error ? (
        <p className="text-sm text-rose-400">{error}</p>
      ) : total === 0 ? (
        <div className="border border-dashed border-app-line p-5 text-center">
          <p className="text-sm text-white/70">No hay conciertos anunciados en {city}.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {shownWeeks.map(week => {
            const hidden = week.events.length - week.visible.length;
            const relative = week.label !== week.range;
            return (
              <section key={week.key} aria-labelledby={`proximos-${week.key}`} className="flex flex-col">
                <div className="flex items-baseline justify-between gap-3 border-b border-app-ink/40 pb-1.5">
                  <h3 id={`proximos-${week.key}`} className="flex min-w-0 items-baseline gap-2">
                    <span aria-hidden="true" className="h-2 w-2 shrink-0 self-center bg-app-ink/70" />
                    <span className="font-display text-[17px] font-bold leading-tight text-app-ink">{week.label}</span>
                    {relative ? (
                      <span className="truncate font-mono text-[11px] font-semibold uppercase text-white/50">{week.range}</span>
                    ) : null}
                  </h3>
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-white/60">
                    {concertsLabel(week.events.length)}
                  </span>
                </div>
                <ul className="divide-y divide-app-line">
                  {week.visible.map(event => {
                    const artist = getPrimaryArtistName(event);
                    const venue = event.venue_place?.name || event.address || city;
                    const extra =
                      event.name && !event.name.toLowerCase().includes(artist.toLowerCase()) ? ` · ${event.name}` : '';
                    const going = goingLabel(goingCounts.get(event.id));
                    const date = dateBlock(event, now);
                    return (
                      <li key={event.id}>
                        <button
                          type="button"
                          onClick={() => navigate(`/event/${event.id}`)}
                          className="flex w-full items-center gap-2.5 py-1.5 text-left transition hover:bg-app-surface"
                          style={{ minHeight: ROW_HEIGHT }}
                        >
                          <span className="sr-only">{date.label}, </span>
                          <span
                            aria-hidden="true"
                            className="flex h-11 w-11 shrink-0 flex-col items-center justify-center border border-app-line bg-app-surface leading-none"
                          >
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
                            <span className="block font-display text-[15px] font-bold leading-snug text-app-ink line-clamp-1">
                              {artist}
                            </span>
                            <span className="mt-0.5 block text-[12px] text-[#c9c5bd] line-clamp-1">
                              <span className="font-mono font-semibold text-app-accent">{timeLabel(event.starts_at)}</span>
                              {` · ${venue}${extra}`}
                            </span>
                          </span>
                          {going ? (
                            <span className="inline-flex shrink-0 items-center gap-1 border border-app-line px-1.5 py-0.5 font-mono text-[11px] font-semibold text-app-ink/80">
                              <IconUser size={12} />
                              {going}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {hidden > 0 ? (
                  <button
                    type="button"
                    onClick={() => setExpanded(current => new Set(current).add(week.key))}
                    className="mt-2 inline-flex min-h-10 w-full items-center justify-center gap-2 border border-app-line px-4 text-[13px] font-semibold text-app-ink"
                  >
                    Ver más
                    <span className="font-mono text-[11px] text-white/55">quedan {hidden}</span>
                    <IconChevronDown size={16} />
                  </button>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default CityListingSection;
