import { act, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestAppRefresh, useOnResume } from './useAppResume';

vi.mock('../../lib/requestCache', () => ({ whenRequestsSettle: () => Promise.resolve() }));

const Probe: React.FC<{ task: () => void }> = ({ task }) => {
  useOnResume(task, 60_000);
  return null;
};

const comeBack = (awayMs: number) => {
  window.dispatchEvent(new Event('blur'));
  vi.advanceTimersByTime(awayMs);
  // The four events of one return count once.
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('pageshow'));
  document.dispatchEvent(new Event('visibilitychange'));
  document.dispatchEvent(new Event('resume'));
};

describe('useOnResume', () => {
  afterEach(() => vi.useRealTimers());

  it('runs once per return, at most once a minute, and always on pull-to-refresh', async () => {
    vi.useFakeTimers();
    const task = vi.fn();
    render(<Probe task={task} />);

    // Away 40 s, back 40 s after mount: within the minute, skipped.
    act(() => comeBack(40_000));
    expect(task).not.toHaveBeenCalled();

    act(() => comeBack(40_000));
    expect(task).toHaveBeenCalledTimes(1);

    // Pull-to-refresh right after: still runs.
    await act(async () => {
      const done = requestAppRefresh();
      await vi.advanceTimersByTimeAsync(100);
      await done;
    });
    expect(task).toHaveBeenCalledTimes(2);
  });
});
