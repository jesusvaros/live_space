import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import { dedupeEvent, sharesOnlyTheListing } from '../dedupe/dedupeEvent';
import { normalizeStagingEvent } from '../normalize/normalizeEvent';
import type { NormalizedEvent } from '../types/domain';
import type { ScrapeSource, StagingEventRecord } from '../types/scrape';
import { Logger } from '../utils/logger';
import { renameUpdates, soldOutUpdates, upsertEvent } from './upsertEvents';

// A database in memory with the few calls the event upsert makes, so the
// whole path runs: capture → normalised event → dedupe → insert or update.
type Row = Record<string, unknown>;

const createDatabase = () => {
  const tables: Record<string, Row[]> = { events: [], staging_events: [] };
  const rpcCalls: Array<{ name: string; args: unknown }> = [];
  let sequence = 0;

  const query = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let order: { column: string; ascending: boolean } | null = null;
    let limit: number | null = null;
    let write: { kind: 'insert' | 'update'; values: Row } | null = null;

    const run = (): Row[] => {
      if (write?.kind === 'insert') {
        sequence += 1;
        const row = {
          id: `event-${sequence}`,
          created_at: new Date(Date.UTC(2026, 9, 27, 0, 0, sequence)).toISOString(),
          manager_locked_fields: [],
          sold_out: false,
          ...write.values,
        };
        tables[table].push(row);
        return [row];
      }
      let rows = tables[table].filter(row => filters.every(filter => filter(row)));
      if (write?.kind === 'update') {
        for (const row of rows) Object.assign(row, write.values);
      }
      if (order) {
        const { column, ascending } = order;
        rows = [...rows].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1));
      }
      return limit === null ? rows : rows.slice(0, limit);
    };

    const builder = {
      select: () => builder,
      insert: (values: Row) => {
        write = { kind: 'insert', values };
        return builder;
      },
      update: (values: Row) => {
        write = { kind: 'update', values };
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters.push(row => row[column] === value);
        return builder;
      },
      neq: (column: string, value: unknown) => {
        filters.push(row => row[column] !== value);
        return builder;
      },
      gte: (column: string, value: string) => {
        filters.push(row => String(row[column]) >= value);
        return builder;
      },
      lte: (column: string, value: string) => {
        filters.push(row => String(row[column]) <= value);
        return builder;
      },
      not: (column: string) => {
        filters.push(row => row[column] !== null && row[column] !== undefined);
        return builder;
      },
      order: (column: string, options: { ascending: boolean }) => {
        order = { column, ascending: options.ascending };
        return builder;
      },
      limit: (count: number) => {
        limit = count;
        return builder;
      },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: run(), error: null }),
    };
    return builder;
  };

  const client = {
    from: (table: string) => query(table),
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return { data: 'unchanged', error: null };
    },
  } as unknown as SupabaseClient;

  return { client, tables, rpcCalls };
};

const SOURCE = 'source-pandora';
const VENUE = 'venue-pandora';

const pandora = {
  id: SOURCE,
  source_type: 'venue',
  name: 'Sala Pandora',
  base_url: 'https://pandorasevilla.com/agenda/',
  city: 'Sevilla',
  country_code: 'ES',
  parser_key: 'generic-agenda',
  frequency: 'daily',
  is_active: true,
  metadata: {},
} satisfies ScrapeSource;

// Sala Pandora's captures of Haze, as they arrived: the page is named after
// the title, so a new title is a new URL and a new id.
const haze = (title: string, slug: string, date: string): NormalizedEvent =>
  normalizeStagingEvent(
    {
      source_event_id: `https://pandorasevilla.com/agenda/${slug}/`,
      source_url: `https://pandorasevilla.com/agenda/${slug}/`,
      extracted_title: title,
      extracted_date_text: `${date} 21:00`,
      extracted_starts_at: null,
      extracted_venue_name: 'Sala Pandora',
      extracted_city: 'Sevilla',
      extracted_artist_names: [title],
      raw_payload: {},
      created_at: '2026-10-27T17:48:00.000Z',
    } as StagingEventRecord,
    pandora,
  ).normalizedEvent;

const logger = new Logger('error');
const publish = async (db: ReturnType<typeof createDatabase>, event: NormalizedEvent) => {
  const result = await upsertEvent(db.client, event, VENUE, SOURCE, logger);
  // What processStaging records once the capture is published.
  db.tables.staging_events.push({
    source_id: SOURCE,
    source_event_id: event.sourceExternalId ?? null,
    source_url: event.sourceUrl ?? null,
    published_event_id: result.row.id,
    created_at: new Date().toISOString(),
  });
  return result;
};

describe('a venue that renames its concert', () => {
  it('publishes Haze once per night whatever Sala Pandora calls it', async () => {
    const db = createDatabase();

    // October: two nights on sale.
    const first = await publish(db, haze('Haze 2ª fecha', 'haze-2a-fecha-18-12-2026', '18/12/2026'));
    const second = await publish(db, haze('Haze', 'haze-19-12-2026', '19/12/2026'));
    expect([first.created, second.created]).toEqual([true, true]);

    // The 19th sells out, then the 18th: new titles, new pages.
    const soldOutSecond = await publish(db, haze('Haze Sold Out', 'haze-sold-out-19-12-2026', '19/12/2026'));
    const soldOutFirst = await publish(db, haze('Haze Sold Out - 2ª fecha', 'haze-sold-out-2a-fecha-18-12-2026', '18/12/2026'));

    expect(soldOutSecond).toMatchObject({ created: false, row: { id: second.row.id } });
    expect(soldOutFirst).toMatchObject({ created: false, row: { id: first.row.id } });
    expect(db.tables.events).toHaveLength(2);
    expect(db.tables.events.map(event => [event.name, event.sold_out, event.source_url])).toEqual([
      ['Haze', true, 'https://pandorasevilla.com/agenda/haze-sold-out-2a-fecha-18-12-2026/'],
      ['Haze', true, 'https://pandorasevilla.com/agenda/haze-sold-out-19-12-2026/'],
    ]);
    // «Sold out» is not a cancellation.
    expect(db.rpcCalls).toEqual([]);
  });

  it('keeps finding the concert by the page it had before', async () => {
    const db = createDatabase();
    const first = await publish(db, haze('Haze 2ª fecha', 'haze-2a-fecha-18-12-2026', '18/12/2026'));
    await publish(db, haze('Haze Sold Out - 2ª fecha', 'haze-sold-out-2a-fecha-18-12-2026', '18/12/2026'));

    // The old page is still up and comes back with another description.
    const oldPage = { ...haze('Haze 2ª fecha', 'haze-2a-fecha-18-12-2026', '18/12/2026'), description: 'Segunda fecha en Sevilla' };
    expect(await dedupeEvent(db.client, oldPage, VENUE, SOURCE)).toMatchObject({
      strategy: 'previous_capture',
      match: { id: first.row.id },
    });
    await publish(db, oldPage);
    expect(db.tables.events).toHaveLength(1);
    // It does not take the old page back.
    expect(db.tables.events[0].source_url).toBe('https://pandorasevilla.com/agenda/haze-sold-out-2a-fecha-18-12-2026/');
  });

  it('follows a line-up that grew and a corrected name', async () => {
    const db = createDatabase();
    const wolf = (title: string, slug: string) => ({
      ...haze(title, slug, '08/01/2027'),
      sourceUrl: `https://wolfbarcelona.com/conciertos/${slug}/`,
      sourceExternalId: `https://wolfbarcelona.com/conciertos/${slug}/`,
    });
    const before = await publish(db, wolf('Super Indies', 'superindies'));
    const after = await publish(db, wolf('Super Indies + Dj Coco', 'super-indies-dj-coco'));
    expect(after).toMatchObject({ created: false, updated: true, row: { id: before.row.id } });
    expect(db.tables.events).toHaveLength(1);
    expect(db.tables.events[0]).toMatchObject({
      name: 'Super Indies + Dj Coco',
      normalized_name: 'super indies dj coco',
      source_external_id: 'https://wolfbarcelona.com/conciertos/super-indies-dj-coco/',
    });
  });

  it('marks the concert cancelled when the new title says so', async () => {
    const db = createDatabase();
    const before = await publish(db, haze('Kidd Voodoo', 'kidd-voodoo-15-11-2026', '15/11/2026'));
    const after = await publish(db, haze('Kidd Voodoo CANCELADO', 'kidd-voodoo-cancelado-15-11-2026', '15/11/2026'));
    expect(after.row.id).toBe(before.row.id);
    expect(db.tables.events).toHaveLength(1);
    expect(db.tables.events[0].name).toBe('Kidd Voodoo');
    expect(db.rpcCalls).toEqual([
      { name: 'apply_source_event_status', args: { p_event_id: before.row.id, p_status: 'cancelled' } },
    ]);
  });

  it('still publishes another concert of the same night', async () => {
    const db = createDatabase();
    await publish(db, haze('Namina & The Barbarians', 'namina', '19/11/2026'));
    const other = await publish(db, haze('Brigitte Emaga', 'brigitte-emaga', '19/11/2026'));
    expect(other.created).toBe(true);
    expect(db.tables.events).toHaveLength(2);
  });
});

describe('renameUpdates', () => {
  const current = {
    name: 'Haze 2ª fecha',
    source_id: SOURCE,
    source_url: 'https://pandorasevilla.com/agenda/haze-2a-fecha-18-12-2026/',
    source_external_id: 'https://pandorasevilla.com/agenda/haze-2a-fecha-18-12-2026/',
    starts_at: '2026-12-18T20:00:00.000Z',
    time_tbc: false,
    manager_locked_fields: [] as string[],
  };
  const renamed = haze('Haze Sold Out - 2ª fecha', 'haze-sold-out-2a-fecha-18-12-2026', '18/12/2026');

  it('takes the name and the page the source uses now', () => {
    expect(renameUpdates(renamed, current, SOURCE, 'venue_starts_at_normalized_name')).toEqual({
      name: 'Haze',
      normalized_name: 'haze',
      source_url: renamed.sourceUrl,
      source_external_id: renamed.sourceExternalId,
    });
  });

  it('changes nothing when the concert was found by its own page or id', () => {
    expect(renameUpdates(renamed, current, SOURCE, 'source_url')).toEqual({});
    expect(renameUpdates(renamed, current, SOURCE, 'source_identity')).toEqual({});
    expect(renameUpdates(renamed, current, SOURCE, 'previous_capture')).toEqual({});
  });

  it('leaves a concert of another source, or at another time, as it is', () => {
    expect(renameUpdates(renamed, current, 'another-source', 'venue_starts_at_normalized_name')).toEqual({});
    expect(renameUpdates(renamed, { ...current, starts_at: '2026-12-18T17:00:00.000Z' }, SOURCE, 'fuzzy')).toEqual({});
  });

  it('keeps a name a manager wrote but still follows the page', () => {
    expect(
      renameUpdates(renamed, { ...current, manager_locked_fields: ['name'] }, SOURCE, 'venue_starts_at_normalized_name'),
    ).toEqual({ source_url: renamed.sourceUrl, source_external_id: renamed.sourceExternalId });
  });
});

describe('soldOutUpdates', () => {
  it('marks it once and never clears it', () => {
    expect(soldOutUpdates({ titleStatus: 'sold-out' }, { sold_out: false })).toEqual({ sold_out: true });
    expect(soldOutUpdates({ titleStatus: 'sold-out' }, { sold_out: true })).toEqual({});
    expect(soldOutUpdates({ titleStatus: 'sold-out' })).toEqual({ sold_out: true });
    expect(soldOutUpdates({}, { sold_out: true })).toEqual({});
    expect(soldOutUpdates({ titleStatus: 'extra-date' }, { sold_out: false })).toEqual({});
  });
});

describe('a listing page shared by several concerts', () => {
  // Garaje Beat Club: every entry of «/conciertos-live» carries that URL and
  // its own id. Ten concerts were read as «PRESBICIA» and added their artists.
  const listing = 'https://www.garajebeatclub.es/conciertos-live';
  const entry = (title: string, date: string, id: string): NormalizedEvent => ({
    ...haze(title, 'x', date),
    sourceUrl: listing,
    sourceExternalId: id,
  });

  it('is not the identity of any of them', async () => {
    const db = createDatabase();
    const presbicia = await publish(db, entry('PRESBICIA', '02/01/2027', '2027-01-02::presbicia'));
    const obus = await publish(db, entry('OBÚS + MARISKAL ROMERO DJ', '09/01/2027', '2027-01-09::obús + mariskal romero dj'));
    expect(obus.created).toBe(true);
    expect(obus.row.id).not.toBe(presbicia.row.id);

    // The same entry again is the same concert, by its id.
    const again = await publish(db, entry('PRESBICIA', '02/01/2027', '2027-01-02::presbicia'));
    expect(again.row.id).toBe(presbicia.row.id);
    // And renamed in the listing (its id carries the title), by venue and start.
    const renamed = await publish(db, entry('PRESBICIA + BARRIZAL', '02/01/2027', '2027-01-02::presbicia + barrizal'));
    expect(renamed.row.id).toBe(presbicia.row.id);
    expect(db.tables.events).toHaveLength(2);
  });

  it('does not replace the page of a concert that has its own', async () => {
    const db = createDatabase();
    // The ticket page first, then the listing: same source, same concert.
    const ticketPage = 'https://garajebeatclub.compralaentrada.com/eventos/23249/28142/presbicia-murcia-2027';
    const own = await publish(db, { ...haze('PRESBICIA + BARRIZAL', 'x', '02/01/2027'), sourceUrl: ticketPage, sourceExternalId: ticketPage });
    await publish(db, entry('OBÚS + MARISKAL ROMERO DJ', '09/01/2027', '2027-01-09::obús + mariskal romero dj'));
    const listed = await publish(db, entry('PRESBICIA', '02/01/2027', '2027-01-02::presbicia'));
    expect(listed.row.id).toBe(own.row.id);
    expect(db.tables.events.find(event => event.id === own.row.id)).toMatchObject({
      source_url: ticketPage,
      source_external_id: ticketPage,
    });
    // The listing's entry is found again by its capture.
    expect(await dedupeEvent(db.client, entry('PRESBICIA', '02/01/2027', '2027-01-02::presbicia'), VENUE, SOURCE)).toMatchObject({
      strategy: 'previous_capture',
      match: { id: own.row.id },
    });
  });

  it('a ticket link sent after the concert maps to the concert we had, and creates it when we did not', async () => {
    const db = createDatabase();
    // The venue's agenda brought it while it was upcoming.
    const scraped = await publish(db, haze('Haze', 'haze-19-12-2025', '19/12/2025'));
    // A year later somebody who was there sends its ticket page (another source).
    const ticketPage = 'https://www.ticketmaster.es/event/haze-entradas/1';
    const link = { ...haze('Haze - Sold Out', 'x', '19/12/2025'), sourceUrl: ticketPage, sourceExternalId: ticketPage };
    const sent = await upsertEvent(db.client, link, VENUE, 'suggestions-trusted', logger);
    expect(sent).toMatchObject({ created: false, row: { id: scraped.row.id } });
    expect(db.tables.events).toHaveLength(1);

    // Another night nobody had: created, once, however many times it is sent.
    const otherPage = 'https://www.ticketmaster.es/event/haze-entradas/2';
    const other = { ...haze('Haze', 'y', '20/12/2025'), sourceUrl: otherPage, sourceExternalId: otherPage };
    const created = await upsertEvent(db.client, other, VENUE, 'suggestions-trusted', logger);
    const again = await upsertEvent(db.client, other, VENUE, 'suggestions-trusted', logger);
    expect(created.created).toBe(true);
    expect(again).toMatchObject({ created: false, row: { id: created.row.id } });
    expect(db.tables.events).toHaveLength(2);
  });

  it('only sets apart entries the same source numbers differently', () => {
    const published = { source_id: SOURCE, source_external_id: 'a' };
    expect(sharesOnlyTheListing(published, { sourceExternalId: 'b' }, SOURCE)).toBe(true);
    expect(sharesOnlyTheListing(published, { sourceExternalId: 'a' }, SOURCE)).toBe(false);
    expect(sharesOnlyTheListing(published, { sourceExternalId: undefined }, SOURCE)).toBe(false);
    expect(sharesOnlyTheListing(published, { sourceExternalId: 'b' }, 'another-source')).toBe(false);
    expect(sharesOnlyTheListing({ source_id: SOURCE, source_external_id: null }, { sourceExternalId: 'b' }, SOURCE)).toBe(false);
  });
});
