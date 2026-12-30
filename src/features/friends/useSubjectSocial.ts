import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { readCache, subjectSocialCacheKey, writeCache } from '../../data/pageCache';
import { friendsService, type SubjectSocial } from '../../services/friends.service';

type Read = { key: string; social: SubjectSocial | null };

/**
 * A venue's, artist's or festival's followers and which of the people you
 * follow follow it: one request (subject_social), only with a session. Null
 * signed out, while it loads for the first time and when it cannot be read.
 * A page seen before starts with what it showed (kept per viewer) and the
 * request refreshes it, so «La siguen Ana y Luis» does not come in late.
 */
export const useSubjectSocial = (subjectId: string | null | undefined): SubjectSocial | null => {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const key = userId && subjectId ? subjectSocialCacheKey(userId, subjectId) : '';
  const [read, setRead] = useState<Read | null>(null);

  useEffect(() => {
    if (!key || !subjectId) return undefined;
    let live = true;
    friendsService
      .subjectSocial(subjectId)
      .then(next => {
        if (next) writeCache(key, next);
        if (live) setRead({ key, social: next });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key, subjectId]);

  if (!key) return null;
  return read && read.key === key ? read.social : readCache<SubjectSocial>(key) ?? null;
};
