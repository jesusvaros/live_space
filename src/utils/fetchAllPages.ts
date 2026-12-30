// PostgREST answers at most 1000 rows per request (Supabase's default "max
// rows"), silently: a query without .range() just loses the rest. This reads
// a whole result in pages.

export const FETCH_PAGE_SIZE = 1000;
export const FETCH_MAX_ROWS = 50_000;

type PageResult<Row> = { data: Row[] | null; error: unknown };

/**
 * Calls `fetchPage(from, to)` (inclusive bounds, as `.range()` takes them)
 * until a page comes back empty, and returns every row. The query must have
 * a deterministic order (a unique column last) or pages overlap.
 *
 * It advances by the rows actually received, so a server cap below
 * `pageSize` still reads everything. Past `maxRows` it throws instead of
 * returning a truncated result.
 */
export const fetchAllPages = async <Row>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<Row>>,
  options: { pageSize?: number; maxRows?: number } = {},
): Promise<Row[]> => {
  const pageSize = options.pageSize ?? FETCH_PAGE_SIZE;
  const maxRows = options.maxRows ?? FETCH_MAX_ROWS;
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await fetchPage(rows.length, rows.length + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) return rows;
    rows.push(...data);
    if (rows.length > maxRows) throw new Error(`fetchAllPages: more than ${maxRows} rows, refusing to go on`);
  }
};
