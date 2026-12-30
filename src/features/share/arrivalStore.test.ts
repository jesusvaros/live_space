import { beforeEach, describe, expect, it } from 'vitest';
import { stubLocalStorage } from '../../test/memoryStorage';
import {
  PENDING_FOLLOW_TTL_MS,
  clearPendingFollow,
  markInstallReferrerRead,
  markSharerSeen,
  readPendingFollow,
  savePendingFollow,
  wasInstallReferrerRead,
  wasSharerSeen,
} from './arrivalStore';

const follow = { profileId: 'p1', subjectId: 's1', name: 'Ana' };

describe('arrivalStore', () => {
  beforeEach(() => {
    stubLocalStorage();
  });

  it('remembers whose sheet was shown, whatever the case', () => {
    expect(wasSharerSeen('ana')).toBe(false);
    markSharerSeen('Ana');
    expect(wasSharerSeen('ana')).toBe(true);
    expect(wasSharerSeen('ANA')).toBe(true);
    expect(wasSharerSeen('luis')).toBe(false);
  });

  it('keeps only the latest sharers', () => {
    for (let index = 0; index < 120; index += 1) markSharerSeen(`user${index}`);
    expect(wasSharerSeen('user0')).toBe(false);
    expect(wasSharerSeen('user119')).toBe(true);
    expect(JSON.parse(window.localStorage.getItem('live_space.share.seen') || '[]')).toHaveLength(100);
  });

  it('keeps a follow tapped without an account until the account exists', () => {
    expect(readPendingFollow()).toBeNull();
    savePendingFollow(follow, 1_000);
    expect(readPendingFollow(2_000)).toEqual(follow);
    clearPendingFollow();
    expect(readPendingFollow(2_000)).toBeNull();
  });

  it('forgets it after a day, and anything it cannot read', () => {
    savePendingFollow(follow, 1_000);
    expect(readPendingFollow(1_000 + PENDING_FOLLOW_TTL_MS + 1)).toBeNull();
    // A clock set back: not trusted either.
    expect(readPendingFollow(500)).toBeNull();
    window.localStorage.setItem('live_space.share.pending_follow', '{broken');
    expect(readPendingFollow()).toBeNull();
    window.localStorage.setItem('live_space.share.pending_follow', JSON.stringify({ at: Date.now(), profileId: 'p1' }));
    expect(readPendingFollow()).toBeNull();
    window.localStorage.setItem('live_space.share.seen', '"nope"');
    expect(wasSharerSeen('ana')).toBe(false);
  });

  it('reads the install referrer once per install', () => {
    expect(wasInstallReferrerRead()).toBe(false);
    markInstallReferrerRead();
    expect(wasInstallReferrerRead()).toBe(true);
  });
});
