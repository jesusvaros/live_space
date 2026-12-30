import type { TitleStatus } from '../normalize/titleStatus.js';

export type ArtistRole = 'headliner' | 'support' | 'guest' | 'unknown';
export type EventType = 'concert' | 'festival' | 'session' | 'unknown';

export type NormalizedArtist = {
  rawName: string;
  normalizedName: string;
  displayName: string;
  role?: ArtistRole;
  confidence: number;
};

export type NormalizedVenue = {
  name: string;
  normalizedName: string;
  city?: string;
  websiteUrl?: string;
  sourceUrl?: string;
  confidence: number;
};

export type EventOffer = {
  ticketUrl?: string;
  priceTiers: Array<{ label: string; price: number }>;
  isFree: boolean;
  endsAt?: string;
};

export type NormalizedEvent = {
  canonicalName: string;
  normalizedName: string;
  description?: string;
  startsAt: string | null;
  /** The source gives the day but no time: `startsAt` is anchored at 20:00. */
  timeTbc?: boolean;
  city?: string;
  eventType: EventType;
  sourceUrl?: string;
  sourceExternalId?: string;
  offer?: EventOffer;
  imageUrl?: string;
  tourName?: string;
  /**
   * What the source stamped on the title («CANCELADO», «sold out»…), already
   * taken off `canonicalName` (src/normalize/titleStatus.ts).
   */
  titleStatus?: TitleStatus;
  artists: NormalizedArtist[];
  venue: NormalizedVenue;
  confidence: number;
};

export type AiExtractionPayload = {
  canonical_event_name: string;
  event_type: EventType;
  artists: Array<{
    name: string;
    role: ArtistRole;
    confidence: number;
  }>;
  starts_at_text: string | null;
  city: string | null;
  venue_name: string | null;
  confidence: number;
};

export type VenueRow = {
  id: string;
  name: string;
  city: string;
  website_url: string | null;
  normalized_name: string | null;
};

export type ArtistRow = {
  id: string;
  name: string;
  normalized_name: string | null;
  artist_type: string | null;
  city: string | null;
  country_code: string;
};

export type EventRow = {
  id: string;
  name: string;
  normalized_name: string | null;
  venue_place_id: string;
  starts_at: string;
  time_tbc?: boolean | null;
  created_at?: string | null;
  source_url: string | null;
  source_id: string | null;
  source_external_id: string | null;
  image_url?: string | null;
  image_source?: string | null;
  tour_name?: string | null;
  sold_out?: boolean | null;
  // Fields a manager edited by hand; the pipeline never overwrites them.
  manager_locked_fields?: string[] | null;
};
