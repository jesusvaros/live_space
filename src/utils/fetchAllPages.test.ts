import { describe, expect, it, vi } from 'vitest';

import { fetchAllPages } from './fetchAllPages';

// A table of `total` rows behind a server that answers at most `cap` per request.
const table = (total: number, cap = 1000) =>
  vi.fn(async (from: number, to: number) => ({
    data: Array.from({ length: Math.max(0, Math.min(to + 1, total, from + cap) - from) }, (_, index) => from + index),
    error: null,
  }));

describe('fetchAllPages', () => {
  it('reads past the first 1000 rows', async () => {
    const fetchPage = table(2472);
    const rows = await fetchAllPages(fetchPage);
    expect(rows).toHaveLength(2472);
    expect(rows[2471]).toBe(2471);
    expect(fetchPage.mock.calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2472, 3471],
    ]);
  });

  it('reads a table that is an exact multiple of the page size', async () => {
    const fetchPage = table(2000);
    expect(await fetchAllPages(fetchPage)).toHaveLength(2000);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('returns an empty list for an empty table or null data', async () => {
    expect(await fetchAllPages(table(0))).toEqual([]);
    expect(await fetchAllPages(async () => ({ data: null, error: null }))).toEqual([]);
  });

  it('keeps going when the server caps pages below the page size', async () => {
    const fetchPage = table(250, 100);
    const rows = await fetchAllPages(fetchPage);
    expect(rows).toEqual(Array.from({ length: 250 }, (_, index) => index));
    expect(fetchPage.mock.calls[1]).toEqual([100, 1099]);
  });

  it('honours a custom page size', async () => {
    const fetchPage = table(5);
    expect(await fetchAllPages(fetchPage, { pageSize: 2 })).toEqual([0, 1, 2, 3, 4]);
    expect(fetchPage.mock.calls[0]).toEqual([0, 1]);
  });

  it('throws the query error', async () => {
    const error = new Error('boom');
    await expect(fetchAllPages(async () => ({ data: null, error }))).rejects.toBe(error);
  });

  it('throws past the upper bound instead of truncating', async () => {
    await expect(fetchAllPages(table(1_000_000), { maxRows: 3000 })).rejects.toThrow(/more than 3000 rows/);
  });
});
