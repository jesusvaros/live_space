import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import CoverImage from '../../components/ui/CoverImage';
import GeneratedPoster from '../../components/ui/GeneratedPoster';
import { IconCalendar, IconCheckCircle, IconClock, IconMap, IconMic, IconTicket } from '../../components/icons';
import type { EventListItem } from '../events/types';
import { getEventCoverSources, getPrimaryArtistName } from '../events/utils';
import type { ConcertSlide, SlideWhy } from './concertSlides';

// «¿En qué concierto estás?»: the candidate concerts side by side, one in the
// middle at a time. Swiping to a concert (or tapping it) chooses it; the last
// card is the way out when it is not there. A fixed height, so nothing below
// moves while the concerts load or change.

const SETTLE_MS = 110;

// Why each concert is offered: an icon and a few words, the same ink for all.
const WHY: Record<SlideWhy, { Icon: React.FC<{ size?: number; className?: string }>; text: string } | null> = {
  'time-place': { Icon: IconMap, text: 'Por la hora y el lugar' },
  time: { Icon: IconClock, text: 'Por la hora' },
  place: { Icon: IconMap, text: 'Por el lugar' },
  chosen: { Icon: IconCheckCircle, text: 'Elegido por ti' },
  plan: { Icon: IconTicket, text: 'En tus planes' },
  live: { Icon: IconMic, text: 'Ahora en tu ciudad' },
  city: { Icon: IconCalendar, text: 'En tu ciudad' },
  search: null,
};

type ConcertSliderProps = {
  slides: ConcertSlide<EventListItem>[];
  selectedId: string | null;
  /** Still looking for concerts: placeholders instead of «no está». */
  loading: boolean;
  when: (event: Pick<EventListItem, 'starts_at' | 'time_tbc'>) => string;
  onSelect: (slide: ConcertSlide<EventListItem>) => void;
  onNotFound: () => void;
  labelledBy?: string;
};

// One card in the middle, its neighbours peeking in; a swipe moves one concert.
const CARD = 'relative flex h-[136px] w-full shrink-0 snap-center snap-always overflow-hidden rounded-xl text-left';
const SIDE = 'px-[calc((100%-min(80%,330px))/2)]';

const ConcertSlider: React.FC<ConcertSliderProps> = ({
  slides,
  selectedId,
  loading,
  when,
  onSelect,
  onNotFound,
  labelledBy,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // Only a swipe of the user chooses; putting the slider back at the start
  // when the concerts change must not.
  const userDriven = useRef(false);
  const settleTimer = useRef<number | undefined>(undefined);
  const [current, setCurrent] = useState(0);
  const latest = useRef({ slides, selectedId, onSelect });
  latest.current = { slides, selectedId, onSelect };

  const order = slides.map(slide => slide.event.id).join(',');

  const cards = () => Array.from(scrollerRef.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? []);

  const centred = () => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.clientWidth === 0) return 0;
    const middle = scroller.scrollLeft + scroller.clientWidth / 2;
    let best = 0;
    let bestGap = Number.POSITIVE_INFINITY;
    cards().forEach((card, index) => {
      const gap = Math.abs(card.offsetLeft + card.offsetWidth / 2 - middle);
      if (gap < bestGap) {
        best = index;
        bestGap = gap;
      }
    });
    return best;
  };

  const bring = (index: number, smooth: boolean) => {
    const scroller = scrollerRef.current;
    const card = cards()[index];
    if (!scroller || !card || typeof scroller.scrollTo !== 'function') return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({
      left: card.offsetLeft + card.offsetWidth / 2 - scroller.clientWidth / 2,
      behavior: smooth && !reduce ? 'smooth' : 'auto',
    });
  };

  // New concerts (the media was read, a search, a pick): back to the chosen
  // one, or to the best guess.
  useLayoutEffect(() => {
    userDriven.current = false;
    const index = Math.max(0, slides.findIndex(slide => slide.event.id === selectedId));
    bring(index, false);
    setCurrent(index);
  }, [order]);

  useEffect(() => () => window.clearTimeout(settleTimer.current), []);

  const settle = () => {
    const index = centred();
    setCurrent(index);
    const { slides: now, selectedId: chosen, onSelect: select } = latest.current;
    const slide = now[index];
    if (userDriven.current && slide && slide.event.id !== chosen) select(slide);
  };

  const onScroll = () => {
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(settle, SETTLE_MS);
  };

  const byUser = () => {
    userDriven.current = true;
  };

  const pick = (slide: ConcertSlide<EventListItem>, index: number) => {
    onSelect(slide);
    bring(index, true);
  };

  const total = slides.length + 1;

  return (
    <div>
      <div
        ref={scrollerRef}
        role="radiogroup"
        aria-labelledby={labelledBy}
        aria-busy={loading}
        data-testid="concert-slider"
        onScroll={onScroll}
        onTouchStart={byUser}
        onPointerDown={byUser}
        onWheel={byUser}
        onKeyDown={byUser}
        className={`flex snap-x snap-mandatory gap-2.5 overflow-x-auto overscroll-x-contain ${SIDE} [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
      >
        {slides.length === 0 && loading ? (
          <div data-slide aria-hidden className={`${CARD} animate-pulse border border-app-line bg-app-surface`} />
        ) : null}
        {slides.map((slide, index) => {
          const { event } = slide;
          const selected = event.id === selectedId;
          const title = getPrimaryArtistName(event);
          const venue = [event.venue_place?.name, event.venue_place?.city || event.city].filter(Boolean).join(' · ');
          // «Elegido por ti» only while it is the chosen one.
          const why = slide.why === 'chosen' && !selected ? null : WHY[slide.why];
          return (
            <button
              key={event.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-slide
              data-event-id={event.id}
              onClick={() => pick(slide, index)}
              className={`${CARD} bg-app-surface outline-none transition-[opacity,border-color] duration-200 focus-visible:ring-2 focus-visible:ring-white/50 motion-reduce:transition-none ${
                selected ? 'border-2 border-app-accent' : 'border-2 border-app-line'
              } ${index === current || selected ? 'opacity-100' : 'opacity-60'}`}
            >
              <span className="relative h-full w-[100px] shrink-0 overflow-hidden bg-app-bg">
                <CoverImage
                  sources={getEventCoverSources(event, 'thumb')}
                  className="absolute inset-0 h-full w-full object-cover"
                  fallback={<GeneratedPoster title={title} variant="thumb" />}
                />
              </span>
              <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-2 pl-3 pr-9">
                {why ? (
                  <span className="flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#c9c5bd]">
                    <why.Icon size={12} className="shrink-0" />
                    <span className="truncate">{why.text}</span>
                  </span>
                ) : null}
                <span className="line-clamp-2 font-display text-[17px] font-bold leading-tight text-app-ink">{title}</span>
                {venue ? <span className="truncate text-[13px] text-[#c9c5bd]">{venue}</span> : null}
                <span className="truncate text-[13px] font-semibold text-app-ink">{when(event)}</span>
              </span>
              {/* The shape says it: an empty square to tick, a ticked one once chosen. */}
              <span
                aria-hidden
                className={`absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-md border-2 ${
                  selected ? 'border-app-accent bg-app-accent text-[#14151a]' : 'border-white/35 text-transparent'
                }`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            </button>
          );
        })}
        <button
          type="button"
          data-slide
          onClick={onNotFound}
          className={`${CARD} flex-col justify-center gap-1 border-2 border-dashed border-app-line px-4 outline-none focus-visible:ring-2 focus-visible:ring-white/50`}
        >
          <span className="flex items-center gap-2 font-display text-[17px] font-bold leading-tight text-app-ink">
            <IconTicket size={20} className="shrink-0" />
            No encuentro mi concierto
          </span>
          <span className="text-[13px] leading-snug text-[#c9c5bd]">Pásanos el link de las entradas y lo añadimos.</span>
        </button>
      </div>

      {/* Where you are in the row; the last mark is the way out. */}
      <div aria-hidden className="mt-2.5 flex h-2 items-center justify-center gap-1.5">
        {Array.from({ length: total }, (_, index) => (
          <span
            key={index}
            className={`h-1.5 transition-[width,background-color] duration-200 motion-reduce:transition-none ${
              index === current ? 'w-5 bg-app-ink' : 'w-1.5 bg-white/25'
            } ${index === total - 1 ? 'rounded-full' : ''}`}
          />
        ))}
      </div>
    </div>
  );
};

export default ConcertSlider;
