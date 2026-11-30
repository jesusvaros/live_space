import type { QueryStatus } from '../../lib/queryClient';

// Inicio tells «still loading, nothing saved» (a skeleton with the shape of
// the section) apart from «loaded and empty» (the empty state, or no
// section). A copy saved on an earlier visit counts as loaded: it paints at
// once, with no skeleton in between.

/** A query with nothing to show yet that is on its way (or about to start). */
export const queryPending = (status: QueryStatus, hasData: boolean) =>
  !hasData && (status === 'idle' || status === 'loading');

export type PersonalLoad = {
  /** The session is still being worked out (no saved one). */
  authLoading: boolean;
  signedIn: boolean;
  /** Inicio's personal bundle: its status and whether there is data (maybe saved). */
  personalStatus: QueryStatus;
  hasPersonal: boolean;
};

/** «Voy», «Gente que sigues» and the rest about the viewer: wait for the session and their data. */
export const personalPending = ({ authLoading, signedIn, personalStatus, hasPersonal }: PersonalLoad) =>
  authLoading || (signedIn && queryPending(personalStatus, hasPersonal));

export type FollowsLoad = PersonalLoad & {
  /** Followed artists, venues and festivals the sections already have. */
  entitiesShown: number;
  /** How many the personal data says there are (0 while it is not there). */
  entitiesExpected: number;
};

/**
 * «Lo que sigues»: the personal data, and then the followed artists reaching
 * the sections (a moment later): without this, «Sigue artistas y salas»
 * flashed in between.
 */
export const followsPending = (load: FollowsLoad) =>
  personalPending(load) || (load.signedIn && load.entitiesShown === 0 && load.entitiesExpected > 0);

/** «Para ti» also ranks the city's concerts: wait for them as well. */
export const forYouPending = (load: FollowsLoad & { listingsLoading: boolean }) =>
  followsPending(load) || (load.signedIn && load.listingsLoading);
