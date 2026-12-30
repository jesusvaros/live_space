import React, { useState } from 'react';
import Avatar from '../../../components/ui/Avatar';
import { IconMap } from '../../../components/icons';
import type { SearchHit } from '../services/discoverSearch.service';
import { TIME_TBC_LABEL } from '../../events/upcomingListing';

/** What a row needs to draw itself: a hit, or one kept in «Recientes». */
export type SearchRowItem = Pick<SearchHit, 'kind' | 'id' | 'title' | 'subtitle' | 'city' | 'imageUrl' | 'startsAt' | 'timeTbc'> & {
  upcoming?: number | null;
};

const TIME_ZONE = 'Europe/Madrid';

const part = (date: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-ES', { timeZone: TIME_ZONE, ...options }).format(date).replace(/\./g, '');

const parseDate = (iso: string | null): Date | null => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};

const concerts = (count: number) => (count === 1 ? '1 próximo concierto' : `${count} próximos conciertos`);

/** The line under the name: what tells this result from its neighbours. */
export const searchSubtitle = (item: SearchRowItem, now: Date = new Date()): string => {
  const upcoming = item.upcoming && item.upcoming > 0 ? concerts(item.upcoming) : null;
  if (item.kind === 'artist') return [item.subtitle, upcoming ?? item.city].filter(Boolean).join(' · ');
  if (item.kind === 'venue') return [item.city, upcoming].filter(Boolean).join(' · ');
  if (item.kind === 'profile') {
    const handle = item.subtitle && item.subtitle !== item.title ? `@${item.subtitle}` : null;
    return [handle, item.city].filter(Boolean).join(' · ');
  }
  const date = parseDate(item.startsAt);
  // The leaf beside it has the day and the month; the year only when the
  // month alone could be next year's or the one after.
  const farAway = date ? Math.abs(date.getTime() - now.getTime()) > 300 * 24 * 60 * 60 * 1000 : false;
  // Without an announced time: the day, and that the time is not confirmed
  // (never the 20:00 the start is anchored at).
  const when = date
    ? [part(date, { weekday: 'short' }), item.timeTbc ? null : part(date, { hour: '2-digit', minute: '2-digit' }), farAway ? part(date, { year: 'numeric' }) : null]
        .filter(Boolean)
        .join(' ')
    : null;
  return [when, date && item.timeTbc ? TIME_TBC_LABEL : null, item.subtitle, item.city].filter(Boolean).join(' · ');
};

// Each kind has its own silhouette, so a mixed list reads without labels or
// colours: a square portrait (artist), a wide photo with a pin (venue), a
// calendar leaf with the day (concert) and a round face (person).
const Lead: React.FC<{ item: SearchRowItem }> = ({ item }) => {
  const [failed, setFailed] = useState<string | null>(null);

  if (item.kind === 'event') {
    const date = parseDate(item.startsAt);
    return (
      <span
        aria-hidden="true"
        className="flex h-12 w-12 shrink-0 flex-col items-center justify-center border border-app-line bg-app-surface leading-none text-app-ink"
      >
        <span className="text-[10px] font-bold uppercase tracking-wide text-[#c9c5bd]">{date ? part(date, { month: 'short' }) : '—'}</span>
        <span className="font-poster text-[24px] leading-none">{date ? part(date, { day: 'numeric' }) : '?'}</span>
      </span>
    );
  }

  if (item.kind === 'venue') {
    // The venue's own image (never a fan photo); without one, the pin alone.
    const photo = item.imageUrl && failed !== item.imageUrl ? item.imageUrl : null;
    return (
      <span className="relative flex h-12 w-[72px] shrink-0 items-center justify-center overflow-hidden border border-app-line bg-app-surface text-[#c9c5bd]">
        {photo ? (
          <img
            src={photo}
            alt=""
            width={72}
            height={48}
            loading="lazy"
            decoding="async"
            data-own-fallback=""
            onError={() => setFailed(photo)}
            className="h-full w-full object-cover"
          />
        ) : (
          <IconMap size={20} />
        )}
      </span>
    );
  }

  if (item.kind === 'artist') return <Avatar name={item.title} src={item.imageUrl} kind="artist" className="h-12 w-12 text-[17px]" />;
  return <Avatar name={item.title} src={item.imageUrl} className="h-12 w-12 text-[17px]" />;
};

type SearchResultRowProps = {
  item: SearchRowItem;
  onOpen: () => void;
};

const SearchResultRow: React.FC<SearchResultRowProps> = ({ item, onOpen }) => {
  const subtitle = searchSubtitle(item);
  return (
    <li data-kind={item.kind}>
      <button type="button" onClick={onOpen} className="flex min-h-[60px] w-full items-center gap-3 py-1.5 text-left">
        <Lead item={item} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[15px] font-bold text-app-ink">{item.title}</span>
          {subtitle ? <span className="block truncate text-xs text-[#8f8b84]">{subtitle}</span> : null}
        </span>
      </button>
    </li>
  );
};

export default SearchResultRow;
