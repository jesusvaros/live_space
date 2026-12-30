import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { friendsService, type SubjectSocial } from '../../services/friends.service';

/**
 * A venue's, artist's or festival's followers and which of the people you
 * follow follow it: one request (subject_social), only with a session. Null
 * signed out, while it loads and when it cannot be read.
 */
export const useSubjectSocial = (subjectId: string | null | undefined): SubjectSocial | null => {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [social, setSocial] = useState<SubjectSocial | null>(null);

  useEffect(() => {
    setSocial(null);
    if (!userId || !subjectId) return undefined;
    let live = true;
    friendsService
      .subjectSocial(subjectId)
      .then(next => {
        if (live) setSocial(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [subjectId, userId]);

  return social;
};
