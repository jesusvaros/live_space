import React, { useState } from 'react';
import Avatar from '../../../components/ui/Avatar';
import { DiscoverVenue } from '../types';
import { IconMap } from '../../../components/icons';

type VenueRowProps = {
  venue: DiscoverVenue;
  isFollowing: boolean;
  followLoading?: boolean;
  canFollow: boolean;
  onToggleFollow: () => void;
  onOpenProfile: () => void;
};

// One row of a grouped venue list (the list draws the card and dividers).
const VenueRow: React.FC<VenueRowProps> = ({ venue, isFollowing, followLoading, onToggleFollow, onOpenProfile }) => {
  // The venue's own image (never a fan photo) loads lazily, decodes off the
  // main thread and has a fixed 44 px box; the initials avatar stands in when
  // it fails.
  const src = venue.cover_image_url || venue.photos?.[0] || null;
  const [failed, setFailed] = useState<string | null>(null);
  const photo = src && failed !== src ? src : null;
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={onOpenProfile}>
        {photo ? (
          <span className="relative inline-flex shrink-0">
            <img
              src={photo}
              alt={venue.name}
              width={44}
              height={44}
              loading="lazy"
              decoding="async"
              data-own-fallback=""
              onError={() => setFailed(photo)}
              className="h-11 w-11 shrink-0 rounded-xl bg-app-surface object-cover"
            />
            {/* Same pin badge as <Avatar badge kind="venue">. */}
            <span
              aria-hidden
              className="absolute -bottom-0.5 -right-0.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 border-app-bg bg-app-ink text-app-bg"
            >
              <IconMap size={12} />
            </span>
          </span>
        ) : (
          <Avatar name={venue.name} src={null} kind="venue" badge className="h-11 w-11 text-[15px]" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[15px] font-bold text-app-ink">{venue.name}</span>
          <span className="block truncate text-xs text-[#8f8b84]">{[venue.city, venue.address].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
      <button
        type="button"
        disabled={followLoading}
        aria-pressed={isFollowing}
        onClick={onToggleFollow}
        className={`min-h-9 shrink-0 rounded-full px-3.5 text-[13px] font-semibold transition disabled:opacity-60 ${
          isFollowing ? 'border border-app-line text-[#c9c5bd]' : 'bg-app-ink text-app-bg'
        }`}
      >
        {isFollowing ? 'Siguiendo' : 'Seguir'}
      </button>
    </li>
  );
};

export default VenueRow;
