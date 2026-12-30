import { supabase } from '../../lib/supabase';
import { cached } from '../../lib/requestCache';
import { mapEventCard } from '../../data/eventQueries';
import { EMPTY_SHARED, splitShared, type SharedConcerts } from './shared';

/** Before the migration is applied the function does not exist: nothing to show, not an error. */
const isMissingFunction = (error: { code?: string; message?: string } | null) =>
  error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function/i.test(error?.message ?? '');

/** The concerts `viewerId` and `profileId` share. Cached a few minutes per pair. */
export const fetchSharedConcerts = (viewerId: string, profileId: string): Promise<SharedConcerts> =>
  cached(
    `shared_concerts:${viewerId}:${profileId}`,
    async () => {
      const { data, error } = await supabase.rpc('shared_concerts', { p_profile_id: profileId });
      if (error) {
        if (isMissingFunction(error)) return EMPTY_SHARED;
        throw error;
      }
      return splitShared((Array.isArray(data) ? data : []).map(mapEventCard));
    },
    { ttlMs: 5 * 60 * 1000 },
  );
