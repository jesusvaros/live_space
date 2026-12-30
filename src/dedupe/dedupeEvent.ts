import type { SupabaseClient } from '@supabase/supabase-js';

import type { EventRow, NormalizedEvent } from '../types/domain.js';
import { matchSameConcert, sameLocalDay } from './eventIdentity.js';

export type EventDedupeResult = {
  match: EventRow | null;
  strategy:
    | 'source_url'
    | 'source_identity'
    | 'previous_capture'
    | 'venue_starts_at_normalized_name'
    | 'venue_starts_at_contained_name'
    | 'fuzzy'
    | 'none';
  confidence: number;
};

// `*` rather than a column list so the match carries manager_locked_fields
// when that migration is applied, and still works on a database without it.
const EVENT_SELECT = '*';

// A concert of the same local day is at most a day away; the day itself is
// checked in Spain's time by matchSameConcert (a 00:30 concert is 23:30 UTC
// of the day before).
const DAY_WINDOW_MS = 26 * 60 * 60 * 1000;

/**
 * A page shared by several concerts (a venue's listing, «/conciertos-live»)
 * is not the identity of any of them: the source gives each its own id. Two
 * captures of one source with the same URL and different ids are different
 * entries of that page, and which concert each is, is left to the rest.
 * Without this, every concert of the listing was read as the first one
 * published and added its artists to it.
 */
export const sharesOnlyTheListing = (
  candidate: Pick<EventRow, 'source_id' | 'source_external_id'>,
  event: Pick<NormalizedEvent, 'sourceExternalId'>,
  sourceId: string,
): boolean =>
  candidate.source_id === sourceId &&
  Boolean(candidate.source_external_id) &&
  Boolean(event.sourceExternalId) &&
  candidate.source_external_id !== event.sourceExternalId;

export const dedupeEvent = async (
  supabase: SupabaseClient,
  event: NormalizedEvent,
  venueId: string,
  sourceId: string
): Promise<EventDedupeResult> => {
  if (event.sourceUrl) {
    const { data, error } = await supabase
      .from('events')
      .select(EVENT_SELECT)
      .eq('source_url', event.sourceUrl)
      .order('created_at', { ascending: true })
      .limit(5);

    if (error) {
      throw error;
    }

    const sameEntry = ((data || []) as EventRow[]).find(row => !sharesOnlyTheListing(row, event, sourceId));
    if (sameEntry) {
      return {
        match: sameEntry,
        strategy: 'source_url',
        confidence: 1,
      };
    }
  }

  if (event.sourceExternalId) {
    const { data, error } = await supabase
      .from('events')
      .select(EVENT_SELECT)
      .eq('source_id', sourceId)
      .eq('source_external_id', event.sourceExternalId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (data) {
      return {
        match: data as EventRow,
        strategy: 'source_identity',
        confidence: 0.99,
      };
    }
  }

  // The concert this entry of the source was published as before. An event
  // keeps one URL and one id, but its source may have used several: the page
  // was renamed and the old one is still up, or two published twins were
  // merged and the capture of the one that went now belongs to the other
  // (migration 20261231200000). staging_events remembers every one of them.
  // Only for the same day: an id a source reuses for another date says
  // nothing about this capture.
  const previous = await previousCapture(supabase, event, sourceId);
  if (previous) {
    return {
      match: previous,
      strategy: 'previous_capture',
      confidence: 0.97,
    };
  }

  if (event.startsAt) {
    const start = new Date(event.startsAt).getTime();
    const { data: dayCandidates, error: dayCandidatesError } = await supabase
      .from('events')
      .select(EVENT_SELECT)
      .eq('venue_place_id', venueId)
      .gte('starts_at', new Date(start - DAY_WINDOW_MS).toISOString())
      .lte('starts_at', new Date(start + DAY_WINDOW_MS).toISOString())
      .order('created_at', { ascending: true })
      .limit(200);

    if (dayCandidatesError) {
      throw dayCandidatesError;
    }

    const found = matchSameConcert(
      { name: event.canonicalName, startsAt: event.startsAt, timeTbc: event.timeTbc },
      (dayCandidates || []) as EventRow[],
    );
    if (found) {
      return found;
    }
  }

  return {
    match: null,
    strategy: 'none',
    confidence: 0,
  };
};

const previousCapture = async (
  supabase: SupabaseClient,
  event: NormalizedEvent,
  sourceId: string,
): Promise<EventRow | null> => {
  const byId = Boolean(event.sourceExternalId);
  if (!byId && !event.sourceUrl) return null;

  const { data: captures, error } = await supabase
    .from('staging_events')
    .select('published_event_id')
    .eq('source_id', sourceId)
    .eq(byId ? 'source_event_id' : 'source_url', byId ? event.sourceExternalId : event.sourceUrl)
    .not('published_event_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;

  const eventId = (captures?.[0] as { published_event_id?: string | null } | undefined)?.published_event_id;
  if (!eventId) return null;

  const { data, error: eventError } = await supabase.from('events').select(EVENT_SELECT).eq('id', eventId).maybeSingle();
  if (eventError) throw eventError;
  const remembered = (data as EventRow | null) ?? null;
  if (!remembered) return null;
  if (event.startsAt && !sameLocalDay(remembered.starts_at, event.startsAt)) return null;
  return remembered;
};
