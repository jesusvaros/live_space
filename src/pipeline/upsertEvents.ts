import type { SupabaseClient } from '@supabase/supabase-js';

import { dedupeEvent, type EventDedupeResult } from '../dedupe/dedupeEvent.js';
import type { EventRow, NormalizedEvent } from '../types/domain.js';
import { Logger } from '../utils/logger.js';

const EVENT_SELECT =
  'id,name,normalized_name,venue_place_id,starts_at,time_tbc,source_url,source_id,source_external_id,image_url,image_source,tour_name';

// Only facts the source states overwrite the event; an empty capture never
// clears a ticket link or prices set earlier.
export const offerUpdates = (event: NormalizedEvent): Record<string, unknown> => {
  const updates: Record<string, unknown> = {};
  if (event.offer?.ticketUrl) updates.ticket_url = event.offer.ticketUrl;
  if (event.offer?.priceTiers.length) updates.price_tiers = event.offer.priceTiers;
  if (event.offer?.isFree) updates.is_free = true;
  if (event.offer?.endsAt) updates.ends_at = event.offer.endsAt;
  return updates;
};

// The poster follows the source (a venue may swap a placeholder for the real
// artwork), but a capture without an image never clears one, and a manually
// chosen image is never replaced.
export const imageUpdates = (
  event: Pick<NormalizedEvent, 'imageUrl' | 'tourName'>,
  current: Pick<EventRow, 'image_url' | 'image_source' | 'tour_name'>,
): Record<string, unknown> => {
  const updates: Record<string, unknown> = {};
  if (event.imageUrl && current.image_source !== 'manual' && current.image_url !== event.imageUrl) {
    updates.image_url = event.imageUrl;
    updates.image_source = 'source';
  }
  if (event.tourName && !current.tour_name) updates.tour_name = event.tourName;
  return updates;
};

// A field edited by an artist or venue in the management panel wins over the
// source. The database trigger enforces the same rule for every worker.
export const withoutManagerLocks = (
  updates: Record<string, unknown>,
  current: Pick<EventRow, 'manager_locked_fields'>,
): Record<string, unknown> => {
  const locked = new Set(current.manager_locked_fields ?? []);
  if (locked.size === 0) return updates;
  return Object.fromEntries(
    Object.entries(updates).filter(([key]) => !locked.has(key === 'image_source' ? 'image_url' : key)),
  );
};

// The time of day follows the source in two cases only, so a real time is
// never replaced by a guess:
//  - the event had no time («hora por confirmar») and the source now states
//    one: the start moves to it, with the page the source now links.
//  - the same source that created the event now gives the day without a time
//    (a parser used to fill in "21:00"): the event is marked, its start kept.
// A postponed event keeps its dates (events_protect_schedule_changes).
export const timeUpdates = (
  event: Pick<NormalizedEvent, 'startsAt' | 'timeTbc' | 'sourceUrl'>,
  current: Pick<EventRow, 'starts_at' | 'time_tbc' | 'source_id' | 'source_url' | 'manager_locked_fields'>,
  sourceId: string,
): Record<string, unknown> => {
  if (!event.startsAt || (current.manager_locked_fields ?? []).includes('starts_at')) return {};
  if (current.time_tbc && !event.timeTbc) {
    return {
      starts_at: event.startsAt,
      time_tbc: false,
      ...(event.sourceUrl && event.sourceUrl !== current.source_url ? { source_url: event.sourceUrl } : {}),
    };
  }
  if (!current.time_tbc && event.timeTbc && current.source_id === sourceId) return { time_tbc: true };
  return {};
};

// The venue renamed the concert, and its page with it: «Haze 2ª fecha» is now
// «Haze Sold Out - 2ª fecha» at another URL, «Super Indies» is «Super Indies +
// Dj Coco». The capture was recognised by venue, start and name
// (src/dedupe/eventIdentity.ts), so the concert that exists follows its
// source: it takes the new name and the page and id the source uses now, and
// the next capture finds it by them. Only for the source that owns the event
// and for the same start; a name a manager wrote stays.
const RENAMED_BY_SOURCE: ReadonlySet<EventDedupeResult['strategy']> = new Set([
  'venue_starts_at_normalized_name',
  'venue_starts_at_contained_name',
  'fuzzy',
]);

export const renameUpdates = (
  event: Pick<NormalizedEvent, 'canonicalName' | 'normalizedName' | 'sourceUrl' | 'sourceExternalId' | 'startsAt' | 'timeTbc'>,
  current: Pick<
    EventRow,
    'name' | 'source_id' | 'source_url' | 'source_external_id' | 'starts_at' | 'time_tbc' | 'manager_locked_fields'
  >,
  sourceId: string,
  strategy: EventDedupeResult['strategy'],
): Record<string, unknown> => {
  if (!RENAMED_BY_SOURCE.has(strategy)) return {};
  if (current.source_id && current.source_id !== sourceId) return {};
  const sameStart =
    Boolean(event.startsAt) &&
    (new Date(event.startsAt as string).getTime() === new Date(current.starts_at).getTime() ||
      Boolean(current.time_tbc) ||
      Boolean(event.timeTbc));
  if (!sameStart) return {};

  const updates: Record<string, unknown> = {};
  const nameLocked = (current.manager_locked_fields ?? []).includes('name');
  if (!nameLocked && event.canonicalName && event.canonicalName !== current.name) {
    updates.name = event.canonicalName;
    updates.normalized_name = event.normalizedName;
  }
  if (event.sourceUrl && event.sourceUrl !== current.source_url) updates.source_url = event.sourceUrl;
  if (event.sourceExternalId && event.sourceExternalId !== current.source_external_id) {
    updates.source_external_id = event.sourceExternalId;
  }
  return updates;
};

// A listing («/conciertos-live») is the URL of every entry on it, each with
// its own id. A concert that has a page of its own does not trade it for the
// listing: the entry is remembered by its capture (dedupeEvent: previous
// capture) and only the name follows.
const isSharedPage = async (
  supabase: SupabaseClient,
  event: Pick<NormalizedEvent, 'sourceUrl' | 'sourceExternalId'>,
  sourceId: string,
): Promise<boolean> => {
  if (!event.sourceUrl || !event.sourceExternalId || event.sourceExternalId === event.sourceUrl) return false;
  const { data, error } = await supabase
    .from('staging_events')
    .select('id')
    .eq('source_id', sourceId)
    .eq('source_url', event.sourceUrl)
    .neq('source_event_id', event.sourceExternalId)
    .limit(1);
  if (error) throw error;
  return (data || []).length > 0;
};

// «Sold out» has its own field: the name is clean and the concert says so.
// Never cleared by the scraper: a title without the stamp does not say there
// are tickets again.
export const soldOutUpdates = (
  event: Pick<NormalizedEvent, 'titleStatus'>,
  current?: Pick<EventRow, 'sold_out'>,
): Record<string, unknown> => (event.titleStatus === 'sold-out' && current?.sold_out !== true ? { sold_out: true } : {});

// What a status stamped on the title does to the concert, beyond «sold out»
// (soldOutUpdates). Only the two the schema can hold: cancelled (status
// 'cancelled', cancelled_at) and postponed without a new date («fecha por
// confirmar»: date_tbc, postponed_from). «Nueva fecha», «2ª fecha»,
// «últimas entradas» and «próximamente» only come off the name: there is no
// field for them.
export const sourceStatusAction = (event: Pick<NormalizedEvent, 'titleStatus'>): 'cancelled' | 'postponed' | null =>
  event.titleStatus === 'cancelled' || event.titleStatus === 'postponed' ? event.titleStatus : null;

// Done in the database (apply_source_event_status, migration 20261230190000)
// so it is the same as a manager cancelling or postponing: reservations are
// released, the people going are told, and nothing a person did is undone. A
// failure here never loses the concert: it is logged and the capture goes on.
const applySourceStatus = async (
  supabase: SupabaseClient,
  eventId: string,
  event: NormalizedEvent,
  logger: Logger,
): Promise<void> => {
  const action = sourceStatusAction(event);
  if (!action) return;
  const { data, error } = await supabase.rpc('apply_source_event_status', { p_event_id: eventId, p_status: action });
  if (error) {
    logger.warn('Could not apply the status stamped on the title', { eventId, action, error: error.message });
    return;
  }
  if (data && data !== 'unchanged') logger.info('Applied the status stamped on the title', { eventId, action });
};

export type UpsertEventResult = {
  row: EventRow;
  created: boolean;
  updated: boolean;
};

export const upsertEvent = async (
  supabase: SupabaseClient,
  event: NormalizedEvent,
  venueId: string,
  sourceId: string,
  logger: Logger
): Promise<UpsertEventResult> => {
  if (!event.startsAt) {
    throw new Error('Cannot upsert an event without startsAt.');
  }

  const match = await dedupeEvent(supabase, event, venueId, sourceId);
  if (match.match) {
    const updates: Record<string, unknown> = {};

    if (!match.match.normalized_name) {
      updates.normalized_name = event.normalizedName;
    }
    if (!match.match.source_url && event.sourceUrl) {
      updates.source_url = event.sourceUrl;
    }
    if (!match.match.source_id) {
      updates.source_id = sourceId;
    }
    if (!match.match.source_external_id && event.sourceExternalId) {
      updates.source_external_id = event.sourceExternalId;
    }
    if (event.description) {
      updates.description = event.description;
    }
    Object.assign(updates, offerUpdates(event));
    Object.assign(updates, imageUpdates(event, match.match));
    Object.assign(updates, timeUpdates(event, match.match, sourceId));
    Object.assign(updates, soldOutUpdates(event, match.match));
    // Last: the page the source uses now wins over the one filled in above.
    const renamed = renameUpdates(event, match.match, sourceId, match.strategy);
    if (('source_url' in renamed || 'source_external_id' in renamed) && (await isSharedPage(supabase, event, sourceId))) {
      delete renamed.source_url;
      delete renamed.source_external_id;
    }
    Object.assign(updates, renamed);
    const allowedUpdates = withoutManagerLocks(updates, match.match);
    if (Object.keys(allowedUpdates).length === 0) {
      await applySourceStatus(supabase, match.match.id, event, logger);
      return {
        row: match.match,
        created: false,
        updated: false,
      };
    }

    const { data, error } = await supabase
      .from('events')
      .update(allowedUpdates)
      .eq('id', match.match.id)
      .select(EVENT_SELECT)
      .single();

    if (error) {
      throw error;
    }

    logger.info('Updated event from scraper', {
      eventId: match.match.id,
      strategy: match.strategy,
    });
    await applySourceStatus(supabase, match.match.id, event, logger);

    return {
      row: data as EventRow,
      created: false,
      updated: true,
    };
  }

  const city = event.city || event.venue.city || 'Unknown';
  const { data, error } = await supabase
    .from('events')
    .insert({
      venue_place_id: venueId,
      name: event.canonicalName,
      description: event.description || null,
      source_url: event.sourceUrl || null,
      source_id: sourceId,
      source_external_id: event.sourceExternalId || null,
      normalized_name: event.normalizedName,
      city,
      starts_at: event.startsAt,
      time_tbc: event.timeTbc ?? false,
      genres: [],
      is_free: event.offer?.isFree ?? false,
      price_tiers: event.offer?.priceTiers ?? [],
      ticket_url: event.offer?.ticketUrl ?? null,
      ends_at: event.offer?.endsAt ?? null,
      image_url: event.imageUrl ?? null,
      image_source: event.imageUrl ? 'source' : null,
      tour_name: event.tourName ?? null,
      ...soldOutUpdates(event),
      status: 'published',
      published_at: new Date().toISOString(),
    })
    .select(EVENT_SELECT)
    .single();

  if (error) {
    throw error;
  }

  logger.info('Inserted event from scraper', {
    eventId: (data as EventRow).id,
  });
  await applySourceStatus(supabase, (data as EventRow).id, event, logger);

  return {
    row: data as EventRow,
    created: true,
    updated: false,
  };
};
