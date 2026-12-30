import React from 'react';
import type { FriendLikes } from '../../services/friends.service';
import FriendAvatars from './FriendAvatars';
import { proofLabel } from './socialProof';

// Under a moment's ♥: the faces of the people you follow who liked it and
// «Le gusta a Ana y 2 amigos más». Nothing when none of them did.
const FriendLikesLine: React.FC<{ likes: FriendLikes | null | undefined; className?: string }> = ({ likes, className = '' }) => {
  if (!likes || likes.count === 0 || likes.friends.length === 0) return null;
  return (
    <p data-friend-likes className={`m-0 flex min-w-0 items-center gap-2 text-[13px] font-semibold text-app-ink ${className}`}>
      <span aria-hidden className="shrink-0">
        <FriendAvatars
          friends={likes.friends.slice(0, 2).map(friend => ({ friendId: friend.id, name: friend.name, avatarUrl: friend.avatarUrl }))}
          max={2}
          size="h-5 w-5 text-[9px]"
        />
      </span>
      <span className="min-w-0 truncate">{proofLabel('likes', likes.friends.map(friend => friend.name), likes.count)}</span>
    </p>
  );
};

export default FriendLikesLine;
