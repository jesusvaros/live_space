import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { askForAccount } from '../../../auth/askForAccount';
import { useToast } from '../../../components/ui/AppPrimitives';
import { useAuth } from '../../../contexts/AuthContext';
import { supabase } from '../../../lib/supabase';
import { socialService } from '../../../services/social.service';
import { track } from '../../analytics/analytics';
import { FOLLOWS_CHANGED, notifyFollowsChanged } from '../../friends/followsChanged';
import { fetchFollowedPeopleIds } from '../../people/photographers.service';

// «Seguir» next to whoever posted a moment. The people the signed-in person
// follows are read once per session (not per moment, not per opening) and
// kept in one shared set, so every card of the viewer agrees and moving
// between moments asks the network for nothing. Follows are stored between
// subjects (public.follows); a moment only carries its author's profile id, so
// their subject is looked up when the button is pressed.

type State = { subjectId: string | null; ids: ReadonlySet<string>; ready: boolean };

const EMPTY: ReadonlySet<string> = new Set();

let state: State = { subjectId: null, ids: EMPTY, ready: false };
const listeners = new Set<() => void>();
// profile id → subject id, for the people already followed or unfollowed here.
const subjects = new Map<string, string>();
let ownChange = false;

const setState = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach(listener => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const load = async (subjectId: string, keep = false) => {
  if (!keep) setState({ subjectId, ids: EMPTY, ready: false });
  try {
    const ids = await fetchFollowedPeopleIds(subjectId);
    if (state.subjectId === subjectId) setState({ ids: new Set(ids), ready: true });
  } catch {
    // Unknown: «Seguir» stays out rather than lying about it, and the next
    // viewer to open asks again.
    if (state.subjectId === subjectId && !keep) setState({ subjectId: null, ready: false });
  }
};

// Followed or unfollowed somewhere else (a profile page): read it again.
if (typeof window !== 'undefined') {
  window.addEventListener(FOLLOWS_CHANGED, () => {
    if (!ownChange && state.subjectId) void load(state.subjectId, true);
  });
}

const subjectOf = async (profileId: string) => {
  const known = subjects.get(profileId);
  if (known) return known;
  const { data, error } = await supabase.from('subjects').select('id').eq('type', 'user').eq('profile_id', profileId).maybeSingle();
  if (error) throw error;
  const id = (data?.id as string | undefined) ?? null;
  if (!id) throw new Error('no_subject');
  subjects.set(profileId, id);
  return id;
};

const apply = (profileId: string, on: boolean) => {
  const next = new Set(state.ids);
  if (on) next.add(profileId);
  else next.delete(profileId);
  setState({ ids: next });
};

/** Test helper. */
export const resetViewerFollow = () => {
  state = { subjectId: null, ids: EMPTY, ready: false };
  subjects.clear();
};

/**
 * Who the signed-in person follows, by profile id, and a way to change it.
 * `ready` is false until the list is known (signed out: never).
 */
export const useViewerFollow = () => {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { presentToast } = useToast();
  const mySubject = user ? profile?.subject_id ?? null : null;

  useEffect(() => {
    if (!mySubject) {
      if (state.subjectId) setState({ subjectId: null, ids: EMPTY, ready: false });
      return;
    }
    if (state.subjectId !== mySubject) void load(mySubject);
  }, [mySubject]);

  const snapshot = useSyncExternalStore(subscribe, () => state, () => state);
  const mine = Boolean(mySubject && snapshot.subjectId === mySubject);

  /** Optimistic; a failure puts it back and says so. Signed out: the account sheet. */
  const setFollowing = useCallback(async (profileId: string, on: boolean) => {
    if (!user) {
      askForAccount(navigate, 'Crea tu cuenta para seguir a gente y ver sus fotos de conciertos.');
      return;
    }
    if (!mySubject || state.subjectId !== mySubject || state.ids.has(profileId) === on) return;
    apply(profileId, on);
    try {
      const theirs = await subjectOf(profileId);
      if (on) {
        await socialService.follow(mySubject, theirs).catch((error: { code?: string } | null) => {
          // Already followed: same outcome.
          if (error?.code !== '23505') throw error;
        });
      } else {
        await socialService.unfollow(mySubject, theirs);
      }
      track(on ? 'follow' : 'unfollow', { kind: 'profile', source: 'moment_viewer' });
      ownChange = true;
      try {
        notifyFollowsChanged();
      } finally {
        ownChange = false;
      }
    } catch {
      if (state.subjectId === mySubject) apply(profileId, !on);
      presentToast({ message: on ? 'No se ha podido seguir. Inténtalo otra vez.' : 'No se ha podido dejar de seguir. Inténtalo otra vez.', position: 'bottom' });
    }
  }, [user, mySubject, navigate, presentToast]);

  return {
    signedIn: Boolean(user),
    ready: mine && snapshot.ready,
    following: mine ? snapshot.ids : EMPTY,
    setFollowing,
  };
};
