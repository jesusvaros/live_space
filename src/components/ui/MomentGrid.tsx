import React from 'react';
import { fromPostRow, openMomentViewer, type MomentRow } from '../../features/moments/viewer';
import { PostWithSetlist } from '../../lib/types';
import { momentStill } from '../../media/imageSize';
import { useInView } from '../../shared/hooks/useInView';
import LazyImage from './LazyImage';
import VideoThumb from './VideoThumb';

type MomentGridProps = {
  moments: (Pick<PostWithSetlist, 'id' | 'media_type' | 'media_url' | 'thumbnail_url' | 'caption'> & MomentRow)[];
  columns?: 3 | 4;
  limit?: number;
  // Small mono tag over each tile (the venue in the profile grid).
  label?: (index: number) => string | null | undefined;
};

type TileProps = {
  moment: MomentGridProps['moments'][number];
  tileWidth: number;
  onClick: () => void;
  className: string;
  children?: React.ReactNode;
};

// One tile: the still at the size it is drawn. A video without a poster has
// its first frame read from the file once the tile is on screen (never a
// <video> per tile, all loading at once).
const Tile: React.FC<TileProps> = ({ moment, tileWidth, onClick, className, children }) => {
  const still = momentStill(moment, tileWidth);
  const [ref, seen] = useInView<HTMLButtonElement>();
  const label = moment.caption || 'Momento';
  return (
    <button ref={ref} type="button" aria-label={label} onClick={onClick} className={className}>
      {still ? (
        <LazyImage src={still} alt="" className="h-full w-full object-cover" />
      ) : seen && moment.media_url ? (
        <VideoThumb src={moment.media_url} label={label} />
      ) : (
        <span role="img" aria-label={label} className="block h-full w-full bg-app-surface" />
      )}
      {children}
    </button>
  );
};

// Portrait tiles of what the audience recorded; tap opens the moment in the
// viewer, the rest of the grid a swipe away.
const MomentGrid: React.FC<MomentGridProps> = ({ moments, columns = 4, limit, label }) => {
  const items = typeof limit === 'number' ? moments.slice(0, limit) : moments;
  return (
    <div className={`grid gap-1 ${columns === 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
      {items.map((moment, index) => {
        const tag = label?.(index);
        return (
          <Tile
            key={moment.id}
            onClick={() => openMomentViewer({ moments: items.map(item => fromPostRow(item)), index })}
            className={`relative aspect-[3/4] overflow-hidden bg-app-surface ${columns === 4 ? 'rounded-lg' : ''}`}
            moment={moment}
            tileWidth={columns === 4 ? 96 : 128}
          >
            {tag ? (
              <span className="absolute bottom-1.5 left-1.5 max-w-[calc(100%-12px)] truncate rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-app-ink">
                {tag}
              </span>
            ) : null}
          </Tile>
        );
      })}
    </div>
  );
};

export default MomentGrid;
