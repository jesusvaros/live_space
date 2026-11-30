import { describe, expect, it } from 'vitest';
import { followsPending, forYouPending, personalPending, queryPending, type FollowsLoad } from './homeLoading';

const signedIn: FollowsLoad = {
  authLoading: false,
  signedIn: true,
  personalStatus: 'loading',
  hasPersonal: false,
  entitiesShown: 0,
  entitiesExpected: 0,
};

describe('queryPending', () => {
  it('is pending only while nothing is there and the request is on its way', () => {
    expect(queryPending('idle', false)).toBe(true);
    expect(queryPending('loading', false)).toBe(true);
    // Loaded and empty: the empty state, not a skeleton.
    expect(queryPending('success', false)).toBe(false);
    expect(queryPending('error', false)).toBe(false);
  });

  it('a saved copy paints at once: no skeleton while it refreshes', () => {
    expect(queryPending('loading', true)).toBe(false);
    expect(queryPending('success', true)).toBe(false);
  });
});

describe('personalPending', () => {
  it('waits for the session before choosing the signed-out view', () => {
    expect(personalPending({ ...signedIn, authLoading: true, signedIn: false, personalStatus: 'idle' })).toBe(true);
  });

  it('signed out: nothing to wait for', () => {
    expect(personalPending({ ...signedIn, signedIn: false, personalStatus: 'idle' })).toBe(false);
  });

  it('signed in: skeleton until their data (or a saved copy) is there', () => {
    expect(personalPending(signedIn)).toBe(true);
    expect(personalPending({ ...signedIn, hasPersonal: true })).toBe(false);
    expect(personalPending({ ...signedIn, personalStatus: 'success', hasPersonal: true })).toBe(false);
  });

  it('a failure with nothing saved shows the sections, not an endless skeleton', () => {
    expect(personalPending({ ...signedIn, personalStatus: 'error' })).toBe(false);
  });
});

describe('followsPending', () => {
  const loaded = { ...signedIn, personalStatus: 'success' as const, hasPersonal: true };

  it('keeps the skeleton until the followed artists reach the section', () => {
    expect(followsPending({ ...loaded, entitiesExpected: 3, entitiesShown: 0 })).toBe(true);
    expect(followsPending({ ...loaded, entitiesExpected: 3, entitiesShown: 3 })).toBe(false);
  });

  it('follows nobody: «Sigue artistas y salas» straight away', () => {
    expect(followsPending({ ...loaded, entitiesExpected: 0, entitiesShown: 0 })).toBe(false);
  });

  it('saved follows paint while the personal data refreshes', () => {
    expect(followsPending({ ...signedIn, personalStatus: 'loading', hasPersonal: true, entitiesShown: 2 })).toBe(false);
  });
});

describe('forYouPending', () => {
  const loaded = { ...signedIn, personalStatus: 'success' as const, hasPersonal: true };

  it('also waits for the city listings when signed in', () => {
    expect(forYouPending({ ...loaded, listingsLoading: true })).toBe(true);
    expect(forYouPending({ ...loaded, listingsLoading: false })).toBe(false);
  });

  it('signed out shows «Entra» without waiting for the listings', () => {
    expect(forYouPending({ ...loaded, signedIn: false, listingsLoading: true })).toBe(false);
  });
});
