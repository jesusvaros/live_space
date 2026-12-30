import { describe, expect, it } from 'vitest';

import { INSTALL_FRESH_MS, installShareTarget } from './installReferrer';

const EVENT = '30000000-0000-4000-8000-000000000002';
const NOW = Date.UTC(2026, 11, 30);

describe('installShareTarget', () => {
  it('opens the shared concert of a fresh install', () => {
    expect(
      installShareTarget({ referrer: `utm_source=share&utm_medium=link&c=${EVENT}&de=ana`, installBeginSeconds: NOW / 1000 - 60 }, NOW),
    ).toEqual({ eventId: EVENT, sharer: 'ana', momentId: null });
  });

  it('ignores an organic install', () => {
    expect(installShareTarget({ referrer: 'utm_source=google-play&utm_medium=organic', installBeginSeconds: NOW / 1000 }, NOW)).toBeNull();
    expect(installShareTarget({}, NOW)).toBeNull();
  });

  it('ignores an install from long ago (Play keeps the referrer for 90 days)', () => {
    const old = (NOW - INSTALL_FRESH_MS - 1000) / 1000;
    expect(installShareTarget({ referrer: `c=${EVENT}`, installBeginSeconds: old }, NOW)).toBeNull();
  });

  it('trusts the referrer when the store gives no install time', () => {
    expect(installShareTarget({ referrer: `c=${EVENT}`, installBeginSeconds: 0 }, NOW)).toEqual({ eventId: EVENT, sharer: null, momentId: null });
    expect(installShareTarget({ referrer: `c=${EVENT}` }, NOW)).toEqual({ eventId: EVENT, sharer: null, momentId: null });
  });
});
