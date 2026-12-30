import type { NormalizedEvent } from '../types/domain.js';
import type { ScrapeSource, StagingEventRecord } from '../types/scrape.js';
import { isNonConcertTitle } from './nonConcertFilter.js';

export const AUTO_PUBLISH_CONFIDENCE = 0.95;
export const TRUSTED_SOURCE_CONFIDENCE = 0.9;
export const REVIEW_CONFIDENCE = 0.75;

export type ConfidenceDecision = {
  reviewStatus: 'approved' | 'pending' | 'rejected';
  shouldPublish: boolean;
  reasons: string[];
};

// A link a person sends may be of a concert that already happened: they were
// there and want to upload what they recorded (docs/scraping.md, "Conciertos
// ya pasados"). About 18 months back and no further, so nobody fills the
// catalogue with history. A scraped agenda stays future-only.
export const PAST_LINK_MAX_AGE_MS = 548 * 24 * 60 * 60 * 1000;

export const acceptsPastEvents = (source: Pick<ScrapeSource, 'metadata'>): boolean =>
  source.metadata?.userSuggestions === true;

/** The oldest start a source may bring: now for an agenda, 18 months back for a person's link. */
export const earliestStart = (source: Pick<ScrapeSource, 'metadata'>, now: Date): Date =>
  acceptsPastEvents(source) ? new Date(now.getTime() - PAST_LINK_MAX_AGE_MS) : now;

// What the source and the raw row say about how much the event can be
// trusted, beyond the normalized fields themselves.
export type DecisionContext = {
  structuredDataVerified: boolean;
  sourceEventId: string | null;
  explicitDate: boolean;
  now: Date;
  /** Starts before this are rejected as past (default: `now`). See earliestStart. */
  earliestStart?: Date;
};

export const buildDecisionContext = (
  record: Pick<StagingEventRecord, 'source_event_id' | 'extracted_starts_at' | 'extracted_date_text'>,
  source: Pick<ScrapeSource, 'metadata'>,
  now = new Date(),
): DecisionContext => ({
  structuredDataVerified: source.metadata.structuredDataVerified === true,
  sourceEventId: record.source_event_id,
  explicitDate: Boolean(record.extracted_starts_at) || /\b20\d{2}\b/.test(record.extracted_date_text || ''),
  now,
  earliestStart: earliestStart(source, now),
});

/** Too old for where it came from (pure). */
export const isPastForContext = (startsAt: string | null | undefined, context: Pick<DecisionContext, 'now' | 'earliestStart'>): boolean =>
  Boolean(startsAt) && new Date(startsAt as string).getTime() < (context.earliestStart ?? context.now).getTime();

const isTrustedSourceRecord = (event: NormalizedEvent, context: DecisionContext): boolean =>
  context.structuredDataVerified &&
  Boolean(context.sourceEventId) &&
  context.explicitDate &&
  event.confidence >= TRUSTED_SOURCE_CONFIDENCE &&
  event.eventType === 'concert';

export const decideByConfidence = (
  event: NormalizedEvent,
  context?: DecisionContext,
): ConfidenceDecision => {
  const reasons: string[] = [];
  if (!event.startsAt) reasons.push('missing-starts-at');
  // Structured, verified listings may name no performer (tribute nights,
  // shows); everything else still needs at least one artist.
  const artistlessAllowed = Boolean(
    context?.structuredDataVerified && context.sourceEventId && context.explicitDate,
  );
  if (event.artists.length === 0 && !artistlessAllowed) reasons.push('missing-artists');
  if (!event.venue.normalizedName) reasons.push('missing-venue');

  if (reasons.length > 0 || event.confidence < REVIEW_CONFIDENCE) {
    if (event.confidence < REVIEW_CONFIDENCE) reasons.push('confidence-below-review-threshold');
    return { reviewStatus: 'rejected', shouldPublish: false, reasons };
  }

  if (context && isPastForContext(event.startsAt, context)) {
    return { reviewStatus: 'rejected', shouldPublish: false, reasons: ['past-event'] };
  }
  // With or without context: a row approved earlier is decided again from
  // its stored payload when it is published, and must not slip through.
  if (isNonConcertTitle(event.canonicalName)) {
    return { reviewStatus: 'rejected', shouldPublish: false, reasons: ['non-music'] };
  }

  if (event.confidence < AUTO_PUBLISH_CONFIDENCE) {
    if (context && isTrustedSourceRecord(event, context)) {
      return { reviewStatus: 'approved', shouldPublish: true, reasons: ['trusted-source-rule'] };
    }
    return {
      reviewStatus: 'pending',
      shouldPublish: false,
      reasons: ['human-review-required'],
    };
  }

  return { reviewStatus: 'approved', shouldPublish: true, reasons: [] };
};
