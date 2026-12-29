import React, { useEffect, useMemo, useState } from 'react';
import type { EventListItem } from './types';
import { getPrimaryArtistName } from './utils';
import UpcomingRows, { UPCOMING_ROW_HEIGHT } from './components/UpcomingRows';
import { groupByWeek } from './upcomingListing';
import { Skeleton, SkeletonRegion } from '../../components/ui/Skeleton';
import { IconChevronDown } from '../../components/icons';
import { Spinner } from '../../components/ui/AppPrimitives';

/** Rows shown before «Ver más»: the next few dates, with the past concerts and the moments still within reach. */
export const AGENDA_CAP = 6;

// Agendas opened with «Ver más», kept while the app is open: coming back from
// a concert finds the venue's list as long as it was left.
const opened = new Set<string>();

/** Test helper. */
export const forgetOpenedAgendas = () => opened.clear();

type VenueAgendaProps = {
  venueId: string;
  /** The venue's upcoming concerts loaded so far, earliest first. */
  events: EventListItem[];
  /** The venue has more concerts than the ones loaded. */
  hasMore: boolean;
  loading: boolean;
  /** Loads the next page; resolves when it has been added to `events`. */
  onLoadMore: () => Promise<void>;
  className?: string;
};

// A venue's «Próximos conciertos»: the same dense list as Inicio, in date
// order under week headers («Esta semana», «La semana que viene», «8–14 dic»),
// each row with its day and time. The first few dates, then «Ver más» opens
// what is loaded and brings the next page.
const VenueAgenda: React.FC<VenueAgendaProps> = ({ venueId, events, hasMore, loading, onLoadMore, className }) => {
  const [open, setOpen] = useState(() => opened.has(venueId));
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => {
    setOpen(opened.has(venueId));
  }, [venueId]);

  // «Now» moves with the data (a refresh, the next page), not on every render.
  const now = useMemo(() => new Date(), [events]);
  const shown = open ? events : events.slice(0, AGENDA_CAP);
  const weeks = useMemo(() => groupByWeek(shown, now), [now, shown]);
  const folded = events.length - shown.length;

  const showMore = () => {
    if (!open) {
      opened.add(venueId);
      setOpen(true);
      return;
    }
    if (loadingMore) return;
    setLoadingMore(true);
    void onLoadMore().finally(() => setLoadingMore(false));
  };

  return (
    <section aria-label="Próximos conciertos" className={className}>
      {/* Nothing announced: one quiet line, no heading over an empty block. */}
      {events.length === 0 && !loading ? null : (
        <div className="mb-2.5 flex items-baseline justify-between gap-3">
          <h2 id="agenda-sala" className="font-display text-xl font-bold text-app-ink">
            Próximos conciertos
          </h2>
          {events.length > 0 ? (
            <span
              className="shrink-0 font-mono text-[11px] font-semibold text-white/60"
              aria-label={`${events.length}${hasMore ? ' o más' : ''} anunciados`}
            >
              {events.length}
              {hasMore ? '+' : ''}
            </span>
          ) : null}
        </div>
      )}

      {events.length === 0 && loading ? (
        <SkeletonRegion label="Cargando conciertos" className="divide-y divide-app-line border-y border-app-line">
          {[0, 1, 2].map(index => (
            <div key={index} className="flex items-center gap-2.5 py-1.5" style={{ height: UPCOMING_ROW_HEIGHT }}>
              <Skeleton className="h-11 w-11 shrink-0" />
              <Skeleton className="h-11 w-9 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-3/5" />
                <Skeleton className="h-3 w-2/5" />
              </div>
            </div>
          ))}
        </SkeletonRegion>
      ) : events.length === 0 ? (
        <p className="text-sm text-white/55">No hay conciertos anunciados ahora mismo.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {weeks.map(week => (
            <div key={week.key} role="group" aria-labelledby={`agenda-${week.key}`}>
              <h3
                id={`agenda-${week.key}`}
                className="flex items-baseline gap-2 border-b border-app-ink/40 pb-1.5"
              >
                <span aria-hidden="true" className="h-2 w-2 shrink-0 self-center bg-app-ink/70" />
                <span className="font-display text-[15px] font-bold leading-tight text-app-ink">{week.label}</span>
                {week.label !== week.range ? (
                  <span className="truncate font-mono text-[11px] font-semibold uppercase text-white/50">{week.range}</span>
                ) : null}
              </h3>
              <UpcomingRows
                events={week.events}
                now={now}
                detailOf={event => {
                  const artist = getPrimaryArtistName(event);
                  return event.name && !event.name.toLowerCase().includes(artist.toLowerCase()) ? event.name : null;
                }}
              />
            </div>
          ))}
          {folded > 0 || (open && hasMore) ? (
            <button
              type="button"
              onClick={showMore}
              disabled={loadingMore}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 border border-app-line px-4 text-[13px] font-semibold text-app-ink disabled:opacity-60"
            >
              Ver más conciertos
              {folded > 0 ? (
                <span className="font-mono text-[11px] text-white/55">
                  quedan {folded}
                  {hasMore ? '+' : ''}
                </span>
              ) : null}
              {loadingMore ? <Spinner className="h-4 w-4" /> : <IconChevronDown size={16} />}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
};

export default VenueAgenda;
