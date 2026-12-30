import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  subject: null as string | null,
  fetchFollowedPeopleIds: vi.fn(async (_subject: string) => ['lucia'] as string[]),
  follow: vi.fn(async (_me: string, _them: string) => undefined),
  unfollow: vi.fn(async (_me: string, _them: string) => undefined),
  subjectLookup: vi.fn(async () => ({ data: { id: 'subject-pepe' }, error: null })),
  askForAccount: vi.fn(),
  toast: vi.fn(),
  notify: vi.fn(),
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: mocks.user, profile: mocks.subject ? { subject_id: mocks.subject } : null }),
}));
vi.mock('../../../components/ui/AppPrimitives', () => ({ useToast: () => ({ presentToast: mocks.toast }) }));
vi.mock('../../../auth/askForAccount', () => ({ askForAccount: (...args: unknown[]) => mocks.askForAccount(...args) }));
vi.mock('../../people/photographers.service', () => ({ fetchFollowedPeopleIds: (subject: string) => mocks.fetchFollowedPeopleIds(subject) }));
vi.mock('../../../services/social.service', () => ({
  socialService: { follow: (me: string, them: string) => mocks.follow(me, them), unfollow: (me: string, them: string) => mocks.unfollow(me, them) },
}));
vi.mock('../../friends/followsChanged', () => ({ FOLLOWS_CHANGED: 'follows-changed-test', notifyFollowsChanged: () => mocks.notify() }));
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => mocks.subjectLookup() }) }) }) }),
  },
}));

import { resetViewerFollow, useViewerFollow } from './viewerFollow';

describe('useViewerFollow', () => {
  beforeEach(() => {
    resetViewerFollow();
    mocks.user = { id: 'ana' };
    mocks.subject = 'subject-ana';
    Object.values(mocks).forEach(value => typeof value === 'function' && 'mockClear' in value && value.mockClear());
    mocks.follow.mockImplementation(async () => undefined);
  });

  it('reads who you follow once, whoever asks', async () => {
    const first = renderHook(() => useViewerFollow());
    const second = renderHook(() => useViewerFollow());
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    expect(second.result.current.following.has('lucia')).toBe(true);
    expect(mocks.fetchFollowedPeopleIds).toHaveBeenCalledTimes(1);
    expect(mocks.fetchFollowedPeopleIds).toHaveBeenCalledWith('subject-ana');
  });

  it('follows at once and tells the rest of the app', async () => {
    const { result } = renderHook(() => useViewerFollow());
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.setFollowing('pepe', true);
    });
    expect(result.current.following.has('pepe')).toBe(true);
    expect(mocks.follow).toHaveBeenCalledWith('subject-ana', 'subject-pepe');
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    // Their subject is remembered: unfollowing asks for nothing else.
    await act(async () => {
      await result.current.setFollowing('pepe', false);
    });
    expect(mocks.unfollow).toHaveBeenCalledWith('subject-ana', 'subject-pepe');
    expect(mocks.subjectLookup).toHaveBeenCalledTimes(1);
    expect(result.current.following.has('pepe')).toBe(false);
  });

  it('puts it back and says so when the follow fails', async () => {
    mocks.follow.mockImplementation(async () => {
      throw new Error('offline');
    });
    const { result } = renderHook(() => useViewerFollow());
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.setFollowing('pepe', true);
    });
    expect(result.current.following.has('pepe')).toBe(false);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('asks for an account when signed out, and reads nothing', async () => {
    mocks.user = null;
    mocks.subject = null;
    const { result } = renderHook(() => useViewerFollow());
    expect(result.current.signedIn).toBe(false);
    expect(result.current.ready).toBe(false);
    await act(async () => {
      await result.current.setFollowing('pepe', true);
    });
    expect(mocks.askForAccount).toHaveBeenCalledTimes(1);
    expect(mocks.fetchFollowedPeopleIds).not.toHaveBeenCalled();
    expect(mocks.follow).not.toHaveBeenCalled();
  });
});
