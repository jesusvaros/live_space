import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useEventUploads } from '../../media/useUploadQueue';

/**
 * State of «Sube lo que grabaste» on a past concert: this concert's uploads
 * in the queue (progress, errors) and whether the person already has moments
 * here. Once they do (and nothing is uploading or failed) there is no bar.
 */
// How many moments they have on each concert opened this session: going back
// into one, the bar is right on the first paint and the count refreshes behind.
const counted = new Map<string, number>();
const countKey = (eventId: string, userId: string) => `${userId}:${eventId}`;
const countedFor = (eventId: string, userId: string | null) => (userId ? counted.get(countKey(eventId, userId)) ?? null : 0);

export const useEventUploadBar = (eventId: string, userId: string | null) => {
  const { summary, retryAll, clearFailed } = useEventUploads(eventId);
  const [read, setRead] = useState<{ key: string; count: number } | null>(null);
  const key = userId ? countKey(eventId, userId) : '';
  // This concert's count as just read, else the one remembered (null: not known yet).
  const uploaded = read && read.key === key ? read.count : countedFor(eventId, userId);

  // Their moments on this concert; read again each time an upload finishes.
  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    supabase
      .from('posts')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('author_id', userId)
      .in('status', ['published', 'review'])
      .then(({ count, error }) => {
        const next = error ? counted.get(key) ?? 0 : count ?? 0;
        if (!error) counted.set(key, next);
        if (!cancelled) setRead({ key, count: next });
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, key, userId, summary.done]);

  const inProgress =
    summary.state === 'working' || summary.state === 'waiting_network' || summary.state === 'waiting_wifi';
  const failed = summary.state === 'error';
  // Already uploaded here: nothing to offer. Until the count is known the bar
  // waits too, so it never shows a button that then disappears.
  const visible = inProgress || failed || uploaded === 0;

  // Whether they already have moments here (null until known): the stage's
  // compact «+ Subir» turns into a discreet «+ Subir más».
  const alreadyUploaded = uploaded === null ? null : uploaded > 0;

  return { summary, retryAll, clearFailed, inProgress, failed, visible, alreadyUploaded };
};

export type EventUploadBarState = ReturnType<typeof useEventUploadBar>;
