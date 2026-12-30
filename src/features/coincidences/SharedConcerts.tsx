import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconCalendar, IconChevronRight, IconTicket } from '../../components/icons';
import { Modal } from '../../components/ui/AppPrimitives';
import ConcertRow from '../../components/ui/ConcertRow';
import { track } from '../analytics/analytics';
import type { EventListItem } from '../events/types';
import { getPrimaryArtistName } from '../events/utils';
import { concertLine, EMPTY_SHARED, namesPreview, pastLabel, upcomingLabel, type SharedConcerts as Shared } from './shared';
import { fetchSharedConcerts } from './shared.service';

// On someone else's profile: «Vais a coincidir en Morat» and «Habéis
// coincidido en 4 conciertos». One concert opens it; several open the list.
// Renders nothing while loading, on error or when there is nothing in common.

type Kind = 'past' | 'upcoming';

const Line: React.FC<{ icon: React.ReactNode; label: string; detail: string; onOpen: () => void }> = ({ icon, label, detail, onOpen }) => (
  <button type="button" onClick={onOpen} className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left text-app-ink">
    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center border border-app-line text-white/75">
      {icon}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-semibold">{label}</span>
      {detail ? <span className="block truncate text-[12.5px] text-white/50">{detail}</span> : null}
    </span>
    <IconChevronRight size={18} className="shrink-0 text-white/40" />
  </button>
);

const SharedConcerts: React.FC<{ viewerId: string; profileId: string; className?: string }> = ({ viewerId, profileId, className = '' }) => {
  const navigate = useNavigate();
  const [shared, setShared] = useState<Shared>(EMPTY_SHARED);
  const [open, setOpen] = useState<Kind | null>(null);

  useEffect(() => {
    let live = true;
    setShared(EMPTY_SHARED);
    fetchSharedConcerts(viewerId, profileId)
      .then(next => {
        if (!live) return;
        setShared(next);
        if (next.past.length || next.upcoming.length) {
          track('shared_concerts_shown', { past: next.past.length, upcoming: next.upcoming.length });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [viewerId, profileId]);

  if (shared.past.length === 0 && shared.upcoming.length === 0) return null;

  const openKind = (kind: Kind) => {
    const events = shared[kind];
    track('shared_concerts_opened', { kind, count: events.length });
    if (events.length === 1) navigate(`/event/${events[0].id}`);
    else setOpen(kind);
  };
  const listed: EventListItem[] = open ? shared[open] : [];

  return (
    <section aria-label="Conciertos en común" className={className}>
      <div className="border border-app-line bg-app-surface [&>button+button]:border-t [&>button+button]:border-app-line">
        {shared.upcoming.length ? (
          <Line
            icon={<IconCalendar size={16} />}
            label={upcomingLabel(shared.upcoming)}
            detail={shared.upcoming.length === 1 ? concertLine(shared.upcoming[0]) : namesPreview(shared.upcoming)}
            onOpen={() => openKind('upcoming')}
          />
        ) : null}
        {shared.past.length ? (
          <Line
            icon={<IconTicket size={16} />}
            label={pastLabel(shared.past)}
            detail={shared.past.length === 1 ? concertLine(shared.past[0]) : namesPreview(shared.past)}
            onOpen={() => openKind('past')}
          />
        ) : null}
      </div>
      <Modal
        isOpen={open !== null}
        onDidDismiss={() => setOpen(null)}
        initialBreakpoint={0.6}
        title={open === 'upcoming' ? 'Vais a coincidir' : 'Habéis coincidido'}
      >
        <div className="flex flex-col gap-2 p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))]">
          <p className="m-0 mb-1 font-display text-lg font-bold text-app-ink">{open === 'upcoming' ? 'Vais a coincidir' : 'Habéis coincidido'}</p>
          {listed.map(event => (
            <ConcertRow
              key={event.id}
              startsAt={event.starts_at}
              title={getPrimaryArtistName(event)}
              subtitle={concertLine(event)}
              onSelect={() => {
                setOpen(null);
                navigate(`/event/${event.id}`);
              }}
            />
          ))}
        </div>
      </Modal>
    </section>
  );
};

export default SharedConcerts;
