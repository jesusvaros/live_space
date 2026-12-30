import { useCallback, useEffect, useState } from 'react';
import { whenIdle } from '../../lib/whenIdle';
import { unreadCount, type Activity } from './activity';
import { ACTIVITY_CHANGED, activityService } from './activity.service';

export type ActivityState = { activity: Activity | null; status: 'loading' | 'ready' | 'error'; reload: () => void };

/** The list for /actividad. */
export const useActivity = (userId: string | null): ActivityState => {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [status, setStatus] = useState<ActivityState['status']>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    setStatus(current => (current === 'ready' ? current : 'loading'));
    activityService
      .load(userId, { fresh: attempt > 0 })
      .then(next => {
        if (!live) return;
        setActivity(next);
        setStatus('ready');
      })
      .catch(() => {
        if (live) setStatus('error');
      });
    return () => {
      live = false;
    };
  }, [userId, attempt]);

  const reload = useCallback(() => setAttempt(value => value + 1), []);
  return { activity, status, reload };
};

/**
 * How many rows are new, for the bell. Asked once the page is idle (never in
 * the way of what the screen itself is loading) and again when the app comes
 * back to the foreground; a failure just leaves the bell without a marker.
 */
export const useUnreadActivity = (userId: string | null) => {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!userId) {
      setCount(0);
      return undefined;
    }
    let live = true;
    const read = () => {
      activityService
        .load(userId)
        .then(activity => {
          if (live) setCount(unreadCount(activity));
        })
        .catch(() => undefined);
    };
    const cancelIdle = whenIdle(read);
    const onVisible = () => {
      if (document.visibilityState === 'visible') read();
    };
    window.addEventListener(ACTIVITY_CHANGED, read);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      cancelIdle();
      window.removeEventListener(ACTIVITY_CHANGED, read);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  return count;
};
