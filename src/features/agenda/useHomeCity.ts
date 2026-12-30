import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import {
  clearCity,
  clearRefusedPush,
  isFollowingLocation,
  persistCity,
  persistProfileSeen,
  persistRefusedPush,
  readProfileSeen,
  readRefusedPush,
  readStoredCity,
  setFollowingLocation,
  subscribeCity,
} from './agendaPrefs';
import { chosenCity, mayPushHomeCity, syncHomeCity } from './homeCity';

// One profile write at a time, however many screens mount the hook.
let pushing: string | null = null;
// A push that failed is not repeated while the app stays open ("<userId>\n<city>"):
// the effect below runs again on every profile or city change.
let failedThisSession: string | null = null;

/**
 * Keeps the device copy of the home city and the profile's equal (see
 * homeCity.ts). Mounted once for the whole app and by every screen that
 * changes the city.
 */
export const useHomeCitySync = () => {
  const { user, profile, updateProfile } = useAuth();
  const storedCity = useSyncExternalStore(subscribeCity, readStoredCity);
  const followingLocation = useSyncExternalStore(subscribeCity, isFollowingLocation);
  const userId = user?.id ?? null;
  // The profile row of this account (not a stale one from another session).
  const profileCity = profile && profile.id === userId ? profile.primary_city ?? null : undefined;

  useEffect(() => {
    if (!userId || profileCity === undefined || pushing) return;
    const action = syncHomeCity({
      storedCity,
      profileCity,
      seenProfileCity: readProfileSeen(userId),
      followingLocation,
    });
    if (action?.kind === 'push') {
      const { city } = action;
      const attempt = `${userId}\n${city}`;
      if (failedThisSession === attempt) return;
      if (!mayPushHomeCity({ refused: readRefusedPush(), userId, city, now: Date.now() })) return;
      pushing = city;
      void updateProfile({ primary_city: city })
        .then(({ error }) => {
          if (!error) {
            clearRefusedPush();
            persistProfileSeen(userId, city);
            return;
          }
          // The device copy still drives the home. updateProfile reports the
          // failure to analytics; a refusal by the server (it has a code) is
          // remembered so the next app opens do not repeat it, while a
          // dropped connection is tried again on the next open.
          failedThisSession = attempt;
          if ((error as { code?: string }).code) persistRefusedPush({ userId, city, at: Date.now() });
        })
        .catch(() => {
          failedThisSession = attempt;
        })
        .finally(() => {
          pushing = null;
        });
      return;
    }
    if (action?.kind === 'pull') persistCity(action.city);
    persistProfileSeen(userId, profileCity);
    // updateProfile changes identity with the auth state; the inputs are what matter.
  },[userId, profileCity, storedCity, followingLocation]);
};

/** The home city the person chose, and the two ways to change it. */
export const useHomeCity = () => {
  useHomeCitySync();
  const { profile } = useAuth();
  const storedCity = useSyncExternalStore(subscribeCity, readStoredCity);
  const followingLocation = useSyncExternalStore(subscribeCity, isFollowingLocation);
  const chosen = chosenCity({ storedCity, profileCity: profile?.primary_city, followingLocation });

  // The device copy changes now; the sync takes it to the profile.
  const setCity = useCallback((city: string) => {
    setFollowingLocation(false);
    persistCity(city);
  }, []);

  // The profile keeps its city (shown in Ajustes, used for notifications);
  // only this device follows the position.
  const followLocation = useCallback(() => {
    clearCity();
    setFollowingLocation(true);
  }, []);

  return { chosen, followingLocation, setCity, followLocation };
};
