import type { Page } from 'playwright';

export type SourceType = 'venue' | 'festival' | 'promoter' | 'directory';

export type ParserKey =
  | 'apolo-agenda'
  | 'events-manager-calendar'
  | 'elementor-agenda'
  | 'json-ld-agenda'
  | 'linked-event-cards'
  | 'luz-de-gas-calendar'
  | 'movistar-arena-agenda'
  | 'razzmatazz-agenda'
  | 'siroco-agenda'
  | 'shopify-concerts'
  | 'tribe-events-api'
  | 'generic-agenda'
  | 'wordpress-generic'
  | 'single-event-page'
  | 'resident-advisor-like'
  | 'marula-agenda'
  | 'wolf-agenda'
  | 'sidecar-agenda'
  | 'heliogabal-agenda'
  | 'sala-vol-agenda'
  | 'freedonia-agenda'
  | 'soda-agenda'
  | 'json-ld-bill-agenda'
  | 'sixteen-toneladas-agenda'
  | 'wix-events-warmup'
  | 'repvblicca-agenda'
  | 'jimmy-glass-agenda'
  | 'radio-city-agenda'
  | 'sala-custom-agenda'
  | 'rollercoaster-agenda'
  | 'malandar-agenda'
  | 'honky-tonk-agenda'
  | 'wurlitzer-agenda'
  | 'intruso-agenda'
  | 'maravillas-agenda'
  | 'libertad8-agenda'
  | 'moby-dick-agenda'
  | 'tribe-events-lineup'
  | 'cafe-central-agenda'
  | 'ics-feed'
  | 'rock-blues-agenda'
  | 'planta-baja-agenda'
  | 'garaje-beat-agenda'
  | 'dabadaba-agenda'
  | 'escenario-santander-agenda'
  | 'bar-mutante-agenda'
  | 'sala-x-agenda'
  | 'ultimaentrada-venue';

export type RawScrapedEvent = {
  sourceUrl: string;
  sourceEventUrl?: string;
  sourceEventId?: string;
  title?: string;
  description?: string;
  dateText?: string;
  startsAt?: string | null;
  venueName?: string;
  city?: string;
  artistNames?: string[];
  imageUrl?: string;
  rawPayload: unknown;
};

export type ScrapeSourceMetadata = {
  waitForSelector?: string;
  listItemSelector?: string;
  titleSelector?: string;
  dateSelector?: string;
  descriptionSelector?: string;
  linkSelector?: string;
  artistSelector?: string;
  imageSelector?: string;
  venueSelector?: string;
  citySelector?: string;
  nextButtonSelector?: string;
  officialWebsite?: string;
  icsUrl?: string;
  termsReviewStatus?: 'pending' | 'approved' | 'rejected';
  fixtureVerified?: boolean;
  /** Owns the rows staged from «¿No encuentras un concierto?» links (never scraped). */
  userSuggestions?: boolean;
  autoProbe?: {
    status: 'ready_for_review' | 'needs_parser' | 'unreachable' | 'unsupported';
    parserKey?: ParserKey;
    agendaUrl?: string;
    eventCount: number;
    confidence: number;
    fingerprint?: string;
    deterministic: boolean;
    reason: string;
    sample: Array<{ title?: string; dateText?: string; startsAt?: string | null; url?: string }>;
    probedAt?: string;
  };
  [key: string]: unknown;
};

export type ScrapeSource = {
  id: string;
  source_type: SourceType;
  name: string;
  base_url: string;
  city: string | null;
  country_code: string;
  parser_key: ParserKey;
  frequency: string;
  terms_reviewed_at?: string | null;
  is_active: boolean;
  metadata: ScrapeSourceMetadata;
  created_at?: string;
  updated_at?: string;
};

export type ScrapeRun = {
  id: string;
  source_id: string;
  status: 'pending' | 'running' | 'success' | 'partial' | 'error';
  started_at: string;
  finished_at: string | null;
  raw_count: number;
  normalized_count: number;
  published_count: number;
  metrics: Record<string, unknown>;
  error_message: string | null;
};

export type StagingEventRecord = {
  id: string;
  scrape_run_id: string;
  source_id: string;
  source_url: string;
  raw_payload: unknown;
  raw_hash: string;
  source_event_id: string | null;
  extracted_title: string | null;
  extracted_date_text: string | null;
  extracted_starts_at: string | null;
  extracted_venue_name: string | null;
  extracted_city: string | null;
  extracted_artist_names: string[];
  normalized_payload: unknown;
  confidence: number | null;
  review_status: 'pending' | 'approved' | 'rejected' | 'merged';
  published_event_id: string | null;
  processing_error: string | null;
  created_at: string;
  updated_at: string;
};

export type VenueParser = {
  key: ParserKey;
  canHandle: (url: string, html: string) => boolean;
  parseListPage: (page: Page, source: ScrapeSource) => Promise<RawScrapedEvent[]>;
};
