import React from 'react';
import { useNavigate } from 'react-router-dom';
import type { EventListItem } from '../types';
import { getEventCoverSources, getPrimaryArtistName } from '../utils';
import CoverImage from '../../../components/ui/CoverImage';
import GeneratedPoster from '../../../components/ui/GeneratedPoster';
import { IconUser } from '../../../components/icons';
import { goingLabel } from '../goingCounts';
import { dateBlock, startLabel } from '../upcomingListing';

export const UPCOMING_ROW_HEIGHT = 58;

type UpcomingRowsProps = {
  /** In the order they are shown. */
  events: EventListItem[];
  now: Date;
  /** What follows the time: the venue on Inicio, the tour's name on a venue's agenda. */
  detailOf: (event: EventListItem) => string | null;
  goingCounts?: Map<string, number>;
};

// One dense row per concert, the same on Inicio and on a venue's agenda: the
// day in a square block («VIE 5», «HOY»), the poster, who plays, and the time
// («21:30», or «Ahora» while it is on). The whole row opens the concert.
const UpcomingRows: React.FC<UpcomingRowsProps> = ({ events, now, detailOf, goingCounts }) => {
  const navigate = useNavigate();
  return (
    <ul className="divide-y divide-app-line">
      {events.map(event => {
        const artist = getPrimaryArtistName(event);
        const detail = detailOf(event);
        const going = goingLabel(goingCounts?.get(event.id));
        const date = dateBlock(event, now);
        return (
          <li key={event.id}>
            <button
              type="button"
              onClick={() => navigate(`/event/${event.id}`)}
              className="flex w-full items-center gap-2.5 py-1.5 text-left transition hover:bg-app-surface"
              style={{ minHeight: UPCOMING_ROW_HEIGHT }}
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
                <span className="block font-display text-[15px] font-bold leading-snug text-app-ink line-clamp-1">{artist}</span>
                <span className="mt-0.5 block text-[12px] text-[#c9c5bd] line-clamp-1">
                  <span className="font-mono font-semibold text-app-accent">{startLabel(event, now)}</span>
                  {detail ? ` · ${detail}` : ''}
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
  );
};

export default UpcomingRows;
