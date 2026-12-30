import React, { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import CoverImage from '../../components/ui/CoverImage';
import LazyImage from '../../components/ui/LazyImage';
import GeneratedPoster from '../../components/ui/GeneratedPoster';
import VideoThumb from '../../components/ui/VideoThumb';
import { IconChevronRight, IconHeartFilled, IconPlay } from '../../components/icons';
import Avatar from '../../components/ui/Avatar';
import { momentStill } from '../../media/imageSize';
import { useInView } from '../../shared/hooks/useInView';
import { getEventCoverSources } from '../events/utils';
import type { EventListItem } from '../events/types';
import { fromPostRow, openMomentViewer, preloadMomentViewer } from '../moments/viewer';
import { useFriendLikes } from '../friends/useFriendLikes';
import { useViewerId } from '../../contexts/AuthContext';
import { proofLabel } from '../friends/socialProof';
import type { FriendLikes } from '../../services/friends.service';
import { concertDateLabel, groupMomentsByConcert, lineupLabel, type MomentConcert, type ProfileMoment } from './profileLayout';


const TILE_CSS_WIDTH = 120;

type MomentTileProps = {
  moment: ProfileMoment;
  onSelect: () => void;
  featured?: 'big' | 'wide' | false;
  order: number;
  /** The people you follow who gave it a ♥. */
  friendLikes?: FriendLikes;
};

// `featured`: the concert's first moment opens it big — 2×2 when three or
// more follow (the small tiles set the row height), two columns wide when it
// is the only one. Tiles fade up one after another.
const MomentTile: React.FC<MomentTileProps> = ({ moment, onSelect, featured = false, order, friendLikes }) => {
  const isVideo = moment.media_type === 'video';
  // A third of the screen wide: that copy, not the 640 px one stored.
  const still = momentStill(moment, TILE_CSS_WIDTH);
  const liked = friendLikes ? proofLabel('likes', friendLikes.friends.map(friend => friend.name), friendLikes.count) : '';
  const label = [moment.caption || (isVideo ? 'Vídeo' : 'Foto'), liked].filter(Boolean).join('. ');
  // A video without a poster has its first frame read from the file itself:
  // only once the tile is really on screen, never for a whole gallery at once.
  const [tileRef, seen] = useInView<HTMLButtonElement>();
  return (
    <button
      ref={tileRef}
      type="button"
      aria-label={label}
      onClick={onSelect}
      className={`relative block w-full overflow-hidden rounded-xl bg-app-surface animate-timeline-fade motion-reduce:animate-none ${
        featured === 'big' ? 'col-span-2 row-span-2' : featured === 'wide' ? 'col-span-2 aspect-[4/5]' : 'aspect-[3/4]'
      }`}
      style={{ animationDelay: `${Math.min(order, 8) * 45}ms` }}
    >
      {still ? (
        // Only the tiles on screen: a concert's row holds every moment of it.
        <LazyImage src={still} alt="" className="h-full w-full object-cover" />
      ) : seen ? (
        <VideoThumb src={moment.media_url} label={label} />
      ) : (
        <span role="img" aria-label={label} className="block h-full w-full bg-app-surface" />
      )}
      {isVideo ? (
        <span
          aria-hidden
          className={`absolute right-1.5 top-1.5 flex items-center justify-center rounded-full bg-black/60 text-white ${featured ? 'h-8 w-8' : 'h-6 w-6'}`}
        >
          <IconPlay size={featured ? 15 : 12} />
        </span>
      ) : null}
      {friendLikes ? (
        // A face and a heart (shapes, no colour of its own): someone you
        // follow liked it. Who, in words, is in the viewer.
        <span aria-hidden data-friend-liked className="absolute bottom-1.5 left-1.5 flex items-center gap-1 bg-black/60 py-0.5 pl-0.5 pr-1.5 text-white">
          <Avatar name={friendLikes.friends[0].name} src={friendLikes.friends[0].avatarUrl} className="h-5 w-5 text-[9px]" />
          <IconHeartFilled size={11} />
        </span>
      ) : null}
    </button>
  );
};

const ConcertHeader: React.FC<{ concert: MomentConcert; count: number; onSelect: () => void }> = ({ concert, count, onSelect }) => {
  const title = lineupLabel(concert.artists, concert.name);
  const meta = [concertDateLabel(concert.startsAt), concert.venueName || concert.city].filter(Boolean).join(' · ');
  return (
    <button type="button" onClick={onSelect} className="flex w-full items-center gap-3 text-left">
      <span className="relative h-[52px] w-[42px] shrink-0 overflow-hidden rounded-lg bg-app-surface">
        <CoverImage
          sources={concert.card ? getEventCoverSources(concert.card, 'thumb') : []}
          className="absolute inset-0 h-full w-full object-cover"
          fallback={<GeneratedPoster title={title} variant="thumb" />}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-base font-bold leading-tight text-app-ink">{title}</span>
        {meta ? (
          <span className="mt-0.5 block truncate font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-app-accent">
            {meta}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 font-mono text-xs font-semibold text-white/55" aria-label={`${count} ${count === 1 ? 'momento' : 'momentos'}`}>
        {count}
        <IconChevronRight size={16} />
      </span>
    </button>
  );
};

type MomentsByConcertProps = {
  moments: ProfileMoment[];
  /** Concert cards by id: lineup and poster for each header. */
  cards?: ReadonlyMap<string, EventListItem>;
};

// The user's moments as a gallery, one block per concert, the latest concert first.
const MomentsByConcert: React.FC<MomentsByConcertProps> = ({ moments, cards }) => {
  const navigate = useNavigate();
  const groups = useMemo(() => groupMomentsByConcert(moments, cards), [moments, cards]);
  // The viewer swipes through them as they are laid out here: concert after
  // concert, each in the order it happened.
  const ordered = useMemo(() => groups.flatMap(group => group.moments), [groups]);
  const open = (id: string) =>
    openMomentViewer({
      moments: ordered.map(moment => fromPostRow(moment, cards?.get(moment.event_id))),
      index: ordered.findIndex(moment => moment.id === id),
    });

  // One request for the whole gallery, none when nobody else liked anything.
  const viewerId = useViewerId();
  const likedMoments = useMemo(
    () => moments.map(moment => ({ id: moment.id, likes: moment.like_count, likedByMe: moment.liked_by_me === true })),
    [moments],
  );
  const friendLikes = useFriendLikes(viewerId, likedMoments);

  useEffect(() => {
    if (moments.length > 0) preloadMomentViewer();
  }, [moments.length > 0]);

  return (
    <div className="flex flex-col gap-6 px-4">
      {groups.map(group => {
        return (
          <section key={group.concert.id} aria-label={lineupLabel(group.concert.artists, group.concert.name)} className="flex flex-col gap-2.5">
            <ConcertHeader
              concert={group.concert}
              count={group.moments.length}
              onSelect={() => navigate(`/event/${group.concert.id}`)}
            />
            {/* Three at a time, all the same size; the rest sideways. */}
            <div className="-mx-4 flex snap-x scroll-px-4 gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
              {group.moments.map((moment, index) => (
                <div key={moment.id} className="w-[calc((100%-0.75rem)/3)] shrink-0 snap-start">
                  <MomentTile moment={moment} order={index} onSelect={() => open(moment.id)} friendLikes={friendLikes.get(moment.id)} />
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
};

export default MomentsByConcert;
