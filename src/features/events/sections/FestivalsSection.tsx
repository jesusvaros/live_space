import React from 'react';
import { useNavigate } from 'react-router-dom';
import GeneratedPoster from '../../../components/ui/GeneratedPoster';
import { festivalDateRange } from '../../../services/festival.service';
import { useUpcomingFestivals } from '../hooks/useEventsList';
import HomeSectionHeader from './HomeSectionHeader';
import HomeSectionSkeleton from './HomeSectionSkeleton';
import { IconFlag } from '../../../components/icons';

// Upcoming festivals in every city: poster, dates and place. Hidden when
// there are none; a skeleton holds its place while they load.
const FestivalsSection: React.FC = () => {
  const navigate = useNavigate();
  // Saved across restarts: the row is there on the first paint instead of
  // pushing the listings down when it arrives. It comes with Inicio's public
  // data (one request with the listings and the cities).
  const { festivals, loading } = useUpcomingFestivals();

  if (loading) return <HomeSectionSkeleton variant="posters" wide label="Cargando festivales" />;
  if (festivals.length === 0) return null;

  return (
    <section aria-labelledby="festivales" className="flex flex-col gap-3.5 px-4 pt-8">
      <HomeSectionHeader
        id="festivales"
        title="Festivales"
        kicker="Temporada"
        icon={<IconFlag size={20} />}
      />
      <div className="-mr-4 flex gap-3 overflow-x-auto pr-4">
        {festivals.map(festival => (
          <button
            key={festival.id}
            type="button"
            onClick={() => navigate(`/tabs/festival/${festival.id}`)}
            className="w-[220px] shrink-0 text-left text-app-ink"
          >
            <span className="relative block h-[140px] w-[220px] overflow-hidden rounded-2xl bg-app-surface">
              {festival.coverImageUrl ? (
                <img src={festival.coverImageUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
              ) : (
                <GeneratedPoster title={festival.name} />
              )}
            </span>
            <span className="mt-1.5 block font-mono text-[11px] font-semibold text-app-accent">
              {festivalDateRange(festival)} · {festival.city.toUpperCase()}
            </span>
            <span className="block truncate font-display text-[15px] font-bold">{festival.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
};

export default FestivalsSection;
