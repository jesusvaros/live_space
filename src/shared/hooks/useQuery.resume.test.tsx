import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestAppRefresh } from './useAppResume';
import { useQuery } from './useQuery';

const comeBack = async (awayMs: number) => {
  window.dispatchEvent(new Event('blur'));
  await vi.advanceTimersByTimeAsync(awayMs);
  window.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(10);
};

describe('useQuery on resume', () => {
  afterEach(() => vi.useRealTimers());

  it('reloads only data older than its ttl, and always on pull-to-refresh', async () => {
    vi.useFakeTimers();
    const queryFn = vi.fn(async () => 'ok');
    const { result } = renderHook(() => useQuery(['resume-test'], queryFn, { ttlMs: 60_000 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(result.current.data).toBe('ok');
    expect(queryFn).toHaveBeenCalledTimes(1);

    // Back after 40 s: still within its minute, nothing is asked.
    await act(() => comeBack(40_000));
    expect(queryFn).toHaveBeenCalledTimes(1);

    // Pull-to-refresh forces it.
    await act(async () => {
      const done = requestAppRefresh();
      await vi.advanceTimersByTimeAsync(100);
      await done;
    });
    expect(queryFn).toHaveBeenCalledTimes(2);

    // Back after 70 s: older than its ttl, reloaded.
    await act(() => comeBack(70_000));
    expect(queryFn).toHaveBeenCalledTimes(3);
  });
});
