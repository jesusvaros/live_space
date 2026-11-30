import { beforeEach, describe, expect, it } from 'vitest';
import {
  RESUME_MIN_MS,
  UNUSED_CHECK_MS,
  hasUsedFeature,
  isDue,
  lastCheckedAt,
  markFeatureUsed,
  readSavedNotices,
  rememberChecked,
  saveNotices,
} from './dockSchedule';
import { stubLocalStorage } from '../../test/memoryStorage';

const now = Date.parse('2026-11-30T20:00:00Z');

describe('isDue', () => {
  it('reads notices (and used features) once per launch', () => {
    expect(isDue({ used: true, firstThisLaunch: true, lastAt: now - 1000, now })).toBe(true);
  });

  it('on resume, waits ten minutes since the last read', () => {
    expect(isDue({ used: true, firstThisLaunch: false, lastAt: now - RESUME_MIN_MS + 1000, now })).toBe(false);
    expect(isDue({ used: true, firstThisLaunch: false, lastAt: now - RESUME_MIN_MS, now })).toBe(true);
  });

  it('checks a feature never used here once a day at most, launch or not', () => {
    expect(isDue({ used: false, firstThisLaunch: true, lastAt: now - UNUSED_CHECK_MS + 1000, now })).toBe(false);
    expect(isDue({ used: false, firstThisLaunch: true, lastAt: now - UNUSED_CHECK_MS, now })).toBe(true);
    expect(isDue({ used: false, firstThisLaunch: true, lastAt: 0, now })).toBe(true);
  });

  it('a clock that went backwards counts as due', () => {
    expect(isDue({ used: false, firstThisLaunch: false, lastAt: now + 60_000, now })).toBe(true);
  });
});

describe('stored state', () => {
  beforeEach(() => {
    stubLocalStorage();
  });

  it('remembers that a feature was used', () => {
    expect(hasUsedFeature('tickets')).toBe(false);
    markFeatureUsed('tickets');
    expect(hasUsedFeature('tickets')).toBe(true);
    expect(hasUsedFeature('merch')).toBe(false);
  });

  it('keeps the last check per user', () => {
    expect(lastCheckedAt('merch', 'u1')).toBe(0);
    rememberChecked('merch', 'u1', now);
    expect(lastCheckedAt('merch', 'u1')).toBe(now);
    expect(lastCheckedAt('merch', 'u2')).toBe(0);
  });

  it('keeps the last notices per user', () => {
    saveNotices('u1', [{ id: 'a' }]);
    expect(readSavedNotices('u1')).toEqual([{ id: 'a' }]);
    expect(readSavedNotices('u2')).toEqual([]);
  });
});
