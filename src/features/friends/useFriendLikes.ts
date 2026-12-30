import { useEffect, useMemo, useState } from 'react';
import { friendsService, type FriendLikes } from '../../services/friends.service';

// «Le gusta a Ana y 2 amigos más» on a moment. One request per list of
// moments (post_friend_likes), and only for the moments that have a ♥ that is
// not yours: a list nobody else liked asks for nothing, and neither does
// anyone signed out. Answers are kept for the session (per person), so the
// reel and the viewer of the same concert share them.

/** null: asked, none of your people liked it. */
const known = new Map<string, FriendLikes | null>();
const asking = new Set<string>();
let knownFor: string | null = null;
const listeners = new Set<() => void>();

const forPerson = (userId: string | null) => {
  if (knownFor === userId) return;
  knownFor = userId;
  known.clear();
  asking.clear();
};

export type LikedMoment = { id: string; likes: number | null | undefined; likedByMe: boolean };

/** Whether somebody other than the viewer gave it a ♥ (as the list loaded it). */
export const othersLiked = (moment: LikedMoment) => (moment.likes ?? 0) - (moment.likedByMe ? 1 : 0) > 0;

const NONE = new Map<string, FriendLikes>();

/** `viewerId`: the signed-in person, null signed out (then nothing is asked). */
export const useFriendLikes = (viewerId: string | null | undefined, moments: LikedMoment[]): Map<string, FriendLikes> => {
  const userId = viewerId ?? null;
  const [version, setVersion] = useState(0);
  const candidates = useMemo(() => moments.filter(othersLiked).map(moment => moment.id).sort().join(','), [moments]);

  useEffect(() => {
    const bump = () => setVersion(value => value + 1);
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);

  useEffect(() => {
    forPerson(userId);
    if (!userId || !candidates) return;
    const missing = candidates.split(',').filter(id => !known.has(id) && !asking.has(id));
    if (missing.length === 0) return;
    missing.forEach(id => asking.add(id));
    friendsService
      .friendLikes(missing)
      .then(found => {
        if (knownFor !== userId) return;
        missing.forEach(id => known.set(id, found.get(id) ?? null));
      })
      // Decoration: a failure leaves the line out (and may be asked again later).
      .catch(() => undefined)
      .finally(() => {
        missing.forEach(id => asking.delete(id));
        for (const listener of Array.from(listeners)) listener();
      });
  }, [userId, candidates]);

  return useMemo(() => {
    if (!userId || knownFor !== userId || !candidates) return NONE;
    const map = new Map<string, FriendLikes>();
    for (const id of candidates.split(',')) {
      const likes = known.get(id);
      if (likes) map.set(id, likes);
    }
    return map.size ? map : NONE;
    // `version` moves when an answer lands.
  }, [userId, candidates, version]);
};

/** Test helper. */
export const resetFriendLikes = () => {
  known.clear();
  asking.clear();
  knownFor = null;
};
