import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInicioPersonal } from '../hooks/useEventsList';
import EventPosterTile from '../components/EventPosterTile';
import { getEventCoverImage } from '../utils';
import { EventListItem } from '../types';
import HomeSectionHeader from './HomeSectionHeader';
import { IconTicket } from '../../../components/icons';
import HomeSectionSkeleton from './HomeSectionSkeleton';

type GoingSectionProps = {
  userId: string | null;
  /** Their data is on its way and nothing is saved: keep the section's place. */
  loading?: boolean;
};

type Plan = { event: EventListItem; going: boolean };

const EMPTY: Plan[] = [];

// "Voy": the concerts the user said they are going to, then the ones they
// saved, soonest first. Hidden while there are none.
const GoingSection: React.FC<GoingSectionProps> = ({ userId, loading = false }) => {
  const navigate = useNavigate();
  // Tonight's concert stays listed for a few hours after doors.
  const fromIso = useMemo(() => new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(), []);

  // A slice of Inicio's personal data (one request for every section).
  const { personal } = useInicioPersonal();
  const data = useMemo(() => {
    if (!personal) return EMPTY;
    const goingIds = new Set(personal.attendance.filter(row => row.status === 'going').map(row => row.event_id));
    const ids = new Set([...goingIds, ...personal.saves]);
    const list = personal.events
      .filter(event => ids.has(event.id))
      .map(event => ({ event, going: goingIds.has(event.id) }));
    return list.length ? list : EMPTY;
  }, [personal]);

  // Tonight's concert stays a few hours after doors; nothing older.
  const plans = useMemo(() => {
    const list = data || EMPTY;
    const from = Date.parse(fromIso);
    return list.some(plan => Date.parse(plan.event.starts_at) < from)
      ? list.filter(plan => Date.parse(plan.event.starts_at) >= from)
      : list;
  }, [data, fromIso]);
  if (loading && plans.length === 0) return <HomeSectionSkeleton variant="posters" label="Cargando tus planes" />;
  if (!userId || plans.length === 0) return null;

  return (
    <section aria-labelledby="voy" className="flex flex-col gap-3.5 px-4 pt-8">
      <HomeSectionHeader id="voy" title="Voy" kicker="Tus planes" icon={<IconTicket size={20} />} />
      <div className="-mr-4 flex gap-3 overflow-x-auto pr-4">
        {plans.map(({ event, going }) => (
          <EventPosterTile
            key={event.id}
            className="w-[140px] shrink-0"
            event={{ ...event, cover_image_url: getEventCoverImage(event) }}
            badge={going ? 'Voy' : 'Guardado'}
            onSelect={selected => navigate(`/event/${selected.id}`)}
          />
        ))}
      </div>
    </section>
  );
};

export default GoingSection;
