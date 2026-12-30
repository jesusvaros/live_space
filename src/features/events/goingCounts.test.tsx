import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }));

import { adjustGoingCount, primeGoingCount, refreshGoingCount, resetGoingCountsCache, useGoingCounts } from './goingCounts';

const answer = (rows: { event_id: string; going: number }[]) => Promise.resolve({ data: rows, error: null });

describe('useGoingCounts', () => {
  beforeEach(() => {
    resetGoingCountsCache();
    mocks.rpc.mockReset();
  });

  it('has a count seen before on the first render, without asking', () => {
    primeGoingCount('e1', 12);
    const { result } = renderHook(() => useGoingCounts(['e1']));
    expect(result.current.get('e1')).toBe(12);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('asks for the ones it does not have and follows a «Voy» tapped here', async () => {
    mocks.rpc.mockReturnValue(answer([{ event_id: 'e1', going: 4 }]));
    const { result } = renderHook(() => useGoingCounts(['e1', 'e2']));
    expect(result.current.size).toBe(0);
    await waitFor(() => expect(result.current.get('e1')).toBe(4));
    // Not returned: under the minimum, kept as 0.
    expect(result.current.get('e2')).toBe(0);
    act(() => adjustGoingCount('e1', 1));
    expect(result.current.get('e1')).toBe(5);
  });

  it('a saved count is replaced by the server’s, and kept when the server cannot be read', async () => {
    primeGoingCount('e1', 12);
    const { result } = renderHook(() => useGoingCounts(['e1']));
    mocks.rpc.mockReturnValueOnce(answer([{ event_id: 'e1', going: 15 }]));
    await act(async () => {
      expect(await refreshGoingCount('e1')).toBe(15);
    });
    expect(result.current.get('e1')).toBe(15);
    mocks.rpc.mockReturnValueOnce(Promise.resolve({ data: null, error: { message: 'offline' } }));
    await act(async () => {
      expect(await refreshGoingCount('e1')).toBe(15);
    });
    expect(result.current.get('e1')).toBe(15);
    // A newer count is never overwritten by an older saved copy.
    primeGoingCount('e1', 3);
    expect(result.current.get('e1')).toBe(15);
  });
});
