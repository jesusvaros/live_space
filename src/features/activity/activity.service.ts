import { supabase } from '../../lib/supabase';
import { cached, clearCached, setCached } from '../../lib/requestCache';
import { EMPTY_ACTIVITY, mapActivity, type Activity } from './activity';

// Reads «Actividad» (get_activity) and remembers when you last looked
// (mark_activity_seen). One cached copy feeds both the bell in the top bar
// and the page, so opening the page after seeing the bell asks nothing.

const cacheKey = (userId: string) => `activity:${userId}`;
const CACHE_MS = 3 * 60 * 1000;

/** Fired on window when the unread count may have changed. */
export const ACTIVITY_CHANGED = 'live-space:activity-changed';

const announce = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ACTIVITY_CHANGED));
};

/** Before the migration is applied the function does not exist: an empty list, not an error. */
const isMissingFunction = (error: { code?: string; message?: string } | null) =>
  error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function/i.test(error?.message ?? '');

export const activityService = {
  load(userId: string, options: { fresh?: boolean } = {}): Promise<Activity> {
    if (options.fresh) clearCached(cacheKey(userId));
    return cached(
      cacheKey(userId),
      async () => {
        const { data, error } = await supabase.rpc('get_activity', { p_limit: 40 });
        if (error) {
          if (isMissingFunction(error)) return EMPTY_ACTIVITY;
          throw error;
        }
        return mapActivity(data);
      },
      { ttlMs: CACHE_MS },
    );
  },

  /** «Yo también» tapped on a row: the saved copy says «también van» from now on. */
  async markGoing(userId: string, eventId: string): Promise<void> {
    const activity = await this.load(userId).catch(() => null);
    if (!activity) return;
    const items = activity.items.map(item => (item.kind === 'going' && item.eventId === eventId ? { ...item, iGo: true } : item));
    setCached(cacheKey(userId), { ...activity, items }, { ttlMs: CACHE_MS });
  },

  /** Everything on screen is read: the bell loses its marker at once. */
  async markSeen(userId: string, activity: Activity): Promise<void> {
    const seenAt = new Date().toISOString();
    setCached(cacheKey(userId), { ...activity, seenAt }, { ttlMs: CACHE_MS });
    announce();
    const { error } = await supabase.rpc('mark_activity_seen');
    if (error && !isMissingFunction(error)) throw error;
  },
};
