import React, { useState } from 'react';
import { IconFlag, IconMap, IconMic } from '../icons';
import { devicePixels, sizedImage } from '../../media/imageSize';
import { initials, pickPalette } from './generated';

type AvatarProps = {
  name: string;
  src?: string | null;
  className?: string;
  rounded?: 'full' | 'xl';
  // Artists, venues and festivals are all square (people's profiles stay
  // round). With `badge`, a mic or a pin tells artists from venues at a
  // glance instead of a shape or a text label.
  kind?: 'artist' | 'venue' | 'festival';
  badge?: boolean;
};

const AVATAR_MAX_CSS = 96;

// Photo when there is one (and it loads); otherwise initials on the name's
// poster colours.
const Avatar: React.FC<AvatarProps> = ({ name, src, className = 'h-12 w-12', rounded, kind, badge = false }) => {
  const [failed, setFailed] = useState<string | null>(null);
  const palette = pickPalette(name);
  const shape = (rounded ?? (kind ? 'xl' : 'full')) === 'full' ? 'rounded-full' : 'rounded-xl';
  // No avatar is drawn bigger than this: ask the host for that copy, not
  // the 1000 px original (an artist's picture from Deezer).
  const image = src && failed !== src ? (
    <img
      src={sizedImage(src, devicePixels(AVATAR_MAX_CSS))}
      alt={name}
      loading="lazy"
      onError={() => setFailed(src)}
      className={`${shape} shrink-0 object-cover ${className}`}
    />
  ) : (
    <span
      role="img"
      aria-label={name}
      className={`${shape} flex shrink-0 items-center justify-center ring-1 ring-white/10 font-poster text-[1.1em] leading-none ${className}`}
      style={{ background: palette.ground, color: palette.ink }}
    >
      {initials(name)}
    </span>
  );
  if (!badge || !kind) return image;

  return (
    <span className="relative inline-flex shrink-0">
      {image}
      <span
        aria-hidden
        className="absolute -bottom-0.5 -right-0.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 border-app-bg bg-app-ink text-app-bg"
      >
        {kind === 'artist' ? <IconMic size={12} /> : kind === 'festival' ? <IconFlag size={12} /> : <IconMap size={12} />}
      </span>
    </span>
  );
};

export default Avatar;
