import React, { useMemo, useState } from 'react';
import { IconChevronRight } from '../../components/icons';
import type { Friend } from '../../services/friends.service';
import FriendAvatars from './FriendAvatars';
import PeopleSheet from './PeopleSheet';
import { proofLabel, proofSheetTitle, type ProofKind } from './socialProof';

// «Van Ana y 2 amigos más», «La siguen Ana y Luis»: the faces of the people
// you follow and one line, on a concert, a venue or an artist. A tap lists
// them. Renders nothing when there is nobody (and so for anyone signed out:
// the data never arrives).
const FriendsProof: React.FC<{ kind: ProofKind; friends: Friend[]; className?: string }> = ({ kind, friends, className = '' }) => {
  const [open, setOpen] = useState(false);
  const faces = useMemo(() => friends.map(friend => ({ friendId: friend.id, name: friend.name, avatarUrl: friend.avatarUrl })), [friends]);
  if (friends.length === 0) return null;
  const label = proofLabel(kind, friends.map(friend => friend.name));
  return (
    <>
      <button
        type="button"
        data-friends-proof={kind}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={`flex min-h-11 max-w-full items-center gap-2.5 self-start text-left ${className}`}
      >
        <FriendAvatars friends={faces} max={3} />
        <span className="min-w-0 truncate text-[14px] font-semibold text-app-ink">{label}</span>
        <IconChevronRight size={16} className="shrink-0 text-white/40" />
      </button>
      <PeopleSheet isOpen={open} onClose={() => setOpen(false)} title={proofSheetTitle(kind)} people={friends} />
    </>
  );
};

export default FriendsProof;
