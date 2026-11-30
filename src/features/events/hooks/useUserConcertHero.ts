import { useEffect, useMemo, useRef, useState } from 'react';
import { EventListItem } from '../types';
import { refreshInicioPersonal, useInicioPersonal } from './useEventsList';
import { PERSIST_MAX_AGE, readPersisted, writePersisted } from '../../../lib/persistentCache';

// The hero last shown to this account, kept across restarts (a few hours):
// Inicio opens on it instead of a pulsing box while it is worked out again.
const HERO_KEY = 'inicio:hero';

const readSavedHero = (userId: string | null) =>
  userId ? readPersisted<UserConcertHeroState>(HERO_KEY, { userId, maxAgeMs: PERSIST_MAX_AGE.hero })?.value ?? null : null;

export type UserConcertHeroState =
  | { kind: 'loading' }
  | { kind: 'cold_start' }
  | { kind: 'upcoming'; event: EventListItem }
  | {
      kind: 'just_attended';
      event: EventListItem;
      hoursSinceEnd: number;
      timeLabel: string;
      size: 'hero' | 'compact';
    };

const DISMISS_KEY = 'live_space.pending_moments.dismissed';

const readDismissed = () => {
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY);
    if (!raw) return {} as Record<string, number>;
    const parsed = JSON.parse(raw) as Record<string, number>;
    return parsed && typeof parsed === 'object' ? parsed : ({} as Record<string, number>);
  } catch {
    return {} as Record<string, number>;
  }
};

const writeDismissed = (map: Record<string, number>) => {
  try {
    window.localStorage.setItem(DISMISS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
};

const getEventEnd = (event: EventListItem) => {
  const start = new Date(event.starts_at);
  if (event.ends_at) return new Date(event.ends_at);
  return new Date(start.getTime() + 6 * 60 * 60 * 1000);
};

const relativeTimeLabel = (hoursSinceEnd: number) => {
  if (hoursSinceEnd < 24) return 'Estuviste ayer';
  if (hoursSinceEnd < 48) return 'Estuviste hace 2 días';
  return 'Estuviste hace poco';
};

export const useUserConcertHero = (options: { now?: Date } = {}) => {
  // A slice of Inicio's personal data (one request for every section): their
  // «Voy» / «Estuve», the cards of those concerts and where they uploaded.
  const { userId, personal, status } = useInicioPersonal();
  const nowMs = options.now ? options.now.getTime() : null;
  // Read at once (not in an effect) so the hero is not worked out twice.
  const [dismissedMap, setDismissedMap] = useState<Record<string, number>>(readDismissed);

  const dismissPendingMoments = (eventId: string) => {
    const next = { ...dismissedMap, [eventId]: Date.now() };
    setDismissedMap(next);
    writeDismissed(next);
  };

  const [hero, setHeroState] = useState<UserConcertHeroState>(() => readSavedHero(userId) ?? { kind: 'loading' });
  // Whose hero is on screen: another account's never stays while loading.
  const heroUserRef = useRef<string | null>(hero.kind === 'loading' ? null : userId);
  const [nextUpcoming, setNextUpcoming] = useState<EventListItem | null>(null);

  useEffect(() => {
    if (!userId) {
      heroUserRef.current = null;
      setHeroState({ kind: 'cold_start' });
      setNextUpcoming(null);
      return;
    }

    const setHero = (next: UserConcertHeroState) => {
      heroUserRef.current = userId;
      setHeroState(next);
      writePersisted(HERO_KEY, next, { userId });
    };

    const run = () => {
      if (heroUserRef.current !== userId) {
        const saved = readSavedHero(userId);
        heroUserRef.current = saved ? userId : null;
        setHeroState(saved ?? { kind: 'loading' });
        setNextUpcoming(null);
      }
      if (!personal) {
        // Offline with nothing loaded: keep the saved hero if there is one.
        if (status === 'error' && heroUserRef.current !== userId) {
          setHeroState({ kind: 'cold_start' });
          setNextUpcoming(null);
        }
        return;
      }
      const now = new Date(nowMs ?? Date.now());
      const attendance = personal.attendance;
      const withMoments = new Set(personal.postEventIds);

      const byId = new Map<string, EventListItem>();
      for (const event of personal.events) byId.set(event.id, event);

      const ensureEvent = (eventId: string) => byId.get(eventId) ?? null;

      // Find most recent attended event ended in last 72h, with no moments and not dismissed.
      const attendedRows = attendance.filter(row => row.status === 'attended');
      const attendedCandidates: { event: EventListItem; hoursSinceEnd: number }[] = [];

      for (const row of attendedRows) {
        const ev = ensureEvent(row.event_id);
        if (!ev) continue;
        const end = getEventEnd(ev);
        const hoursSinceEnd = (now.getTime() - end.getTime()) / (1000 * 60 * 60);
        if (hoursSinceEnd < 0 || hoursSinceEnd > 72) continue;
        attendedCandidates.push({ event: ev, hoursSinceEnd });
      }

      attendedCandidates.sort((a, b) => a.hoursSinceEnd - b.hoursSinceEnd);

      const computeUpcoming = () => {
        const goingRows = attendance.filter(row => row.status === 'going');
        const upcomingCandidates: EventListItem[] = [];
        for (const row of goingRows) {
          const ev = ensureEvent(row.event_id);
          if (!ev) continue;
          const start = new Date(ev.starts_at);
          if (start.getTime() < now.getTime()) continue;
          upcomingCandidates.push(ev);
        }
        upcomingCandidates.sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
        return upcomingCandidates;
      };

      for (const candidate of attendedCandidates) {
        const dismissedAt = dismissedMap[candidate.event.id];
        if (dismissedAt && Date.now() - dismissedAt < 1000 * 60 * 60 * 24 * 7) continue;
        if (withMoments.has(candidate.event.id)) continue;

        const upcomingCandidates = computeUpcoming();
        setNextUpcoming(upcomingCandidates[0] || null);

        const size = candidate.hoursSinceEnd <= 36 ? 'hero' : 'compact';
        const timeLabel = relativeTimeLabel(candidate.hoursSinceEnd);
        setHero({
          kind: 'just_attended',
          event: candidate.event,
          hoursSinceEnd: candidate.hoursSinceEnd,
          timeLabel,
          size,
        });
        return;
      }

      // Upcoming (going)
      const upcomingCandidates = computeUpcoming();
      const upcoming = upcomingCandidates[0] || null;
      setNextUpcoming(upcomingCandidates[1] || null);

      if (upcoming) {
        setHero({ kind: 'upcoming', event: upcoming });
        return;
      }

      setHero({ kind: 'cold_start' });
    };

    run();
  }, [dismissedMap, nowMs, personal, status, userId]);

  // A moment was just uploaded there: read again where they uploaded.
  const refreshMomentsForEvent = (_eventId: string) => {
    void refreshInicioPersonal(userId);
  };

  return useMemo(
    () => ({
      hero,
      nextUpcoming,
      dismissPendingMoments,
      refreshMomentsForEvent,
    }),
    [dismissPendingMoments, hero, nextUpcoming]
  );
};
