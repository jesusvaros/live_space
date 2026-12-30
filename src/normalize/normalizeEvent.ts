import type { AiExtractionPayload, NormalizedArtist, NormalizedEvent, EventType } from '../types/domain.js';
import type { ScrapeSource, StagingEventRecord } from '../types/scrape.js';
import { cleanArtistName, isEventLabel } from './cleanArtistName.js';
import { lineupFromDescription } from './lineupFromText.js';
import { extractOffer } from './extractOffer.js';
import { extractImageUrl } from './extractImage.js';
import { normalizeArtistNames } from './normalizeArtist.js';
import { cleanupDisplayText, hasExcessiveNoise, normalizeForMatching } from './normalizeText.js';
import { normalizeVenue } from './normalizeVenue.js';
import { splitTitleStatus } from './titleStatus.js';

export type EventNormalizationResult = {
  normalizedEvent: NormalizedEvent;
  needsAi: boolean;
  aiReasons: string[];
};

const MONTHS: Record<string, number> = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
  ene: 0,
  feb: 1,
  mar: 2,
  abr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  ago: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dic: 11,
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  june: 5,
  july: 6,
  august: 7,
  october: 9,
  november: 10,
  december: 11,
};

const SPAIN_TIMEZONE = 'Europe/Madrid';

// The hour a concert is anchored to when its source gives only the day. It
// keeps the event sorted among the evening's concerts and "not started" until
// then; `timeTbc` tells the app not to show it as a real time.
export const UNKNOWN_TIME_HOUR = 20;

const getTimeZoneOffset = (date: Date, timeZone: string): number => {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second)
  );

  return asUtc - date.getTime();
};

const buildMadridDate = (
  year: number,
  month: number,
  day: number,
  hour = UNKNOWN_TIME_HOUR,
  minute = 0
): Date => {
  const seed = new Date(Date.UTC(year, month, day, hour, minute, 0));
  const offset = getTimeZoneOffset(seed, SPAIN_TIMEZONE);
  return new Date(seed.getTime() - offset);
};

const isValidCalendarDate = (year: number, month: number, day: number): boolean => {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 0 || month > 11 || day < 1 || day > 31) return false;
  const candidate = new Date(Date.UTC(year, month, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month &&
    candidate.getUTCDate() === day
  );
};

const readClockTime = (value: string): { hour: number; minute: number } | null => {
  // "20:30" and "20h30" first; a dotted "20.30" only when it is not part of a
  // date such as "29.10.2026", which would otherwise read as 29:10.
  const timeMatch =
    value.match(/(?<!\d)([01]?\d|2[0-3])[:h]([0-5]\d)(?!\d)/i) ??
    value.match(/(?<![\d.])([01]?\d|2[0-3])\.([0-5]\d)(?![\d.])/);
  if (timeMatch) {
    return { hour: Number(timeMatch[1]), minute: Number(timeMatch[2]) };
  }

  const hourOnlyMatch = value.match(/\b(\d{1,2})\s*h\b/i);
  return hourOnlyMatch ? { hour: Number(hourOnlyMatch[1]), minute: 0 } : null;
};

const parseTime = (value: string): { hour: number; minute: number } =>
  readClockTime(value) ?? { hour: UNKNOWN_TIME_HOUR, minute: 0 };

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Whether a date text states a time of day. "12/05/2027" and "2027-05-12" do
 * not: parseDateTextToIso anchors them at UNKNOWN_TIME_HOUR.
 */
export const dateTextHasTime = (input: string | undefined | null): boolean => {
  const value = cleanupDisplayText(input);
  if (!value || ISO_DAY_RE.test(value)) return false;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return true;
  return readClockTime(value) !== null;
};

export const parseDateTextToIso = (
  input: string | undefined | null,
  referenceDate = new Date()
): string | null => {
  const value = cleanupDisplayText(input);
  if (!value) {
    return null;
  }

  // A bare ISO day is a day in Spain, not midnight UTC (01:00 or 02:00 here).
  const isoDay = value.match(ISO_DAY_RE);
  if (isoDay) {
    const [year, month, day] = [Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3])];
    return isValidCalendarDate(year, month, day) ? buildMadridDate(year, month, day).toISOString() : null;
  }

  // The built-in parser is intentionally limited to ISO-like input here.
  // Runtime-dependent parsing of localized strings such as
  // "10 diciembre 2026" can silently produce a different valid date.
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) {
    const directDate = new Date(value);
    if (!Number.isNaN(directDate.getTime())) {
      return directDate.toISOString();
    }
  }

  const monthNameMatch = value
    .toLowerCase()
    .match(/(\d{1,2})\s*(?:(?:lun|mar|mi[eé]|jue|vie|s[aá]b|dom)\s*)?(?:de)?\s*(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|sept|oct|nov|dic|january|february|march|april|june|july|august|october|november|december)(?:\s*(?:de)?\s*(\d{4}))?/i);

  if (monthNameMatch) {
    const { hour, minute } = parseTime(value);
    const day = Number(monthNameMatch[1]);
    const month = MONTHS[monthNameMatch[2].toLowerCase()];
    const year = monthNameMatch[3] ? Number(monthNameMatch[3]) : referenceDate.getUTCFullYear();
    if (!isValidCalendarDate(year, month, day)) return null;
    let parsed = buildMadridDate(year, month, day, hour, minute);
    if (!monthNameMatch[3] && parsed.getTime() < referenceDate.getTime() - 7 * 24 * 60 * 60 * 1000) {
      parsed = buildMadridDate(year + 1, month, day, hour, minute);
    }

    return parsed.toISOString();
  }

  const numericMatch = value.match(/(?:^|\D)(\d{1,2})[/. -](\d{1,2})(?:[/. -](\d{2,4}))?(?=\D|$)/);
  if (numericMatch) {
    const { hour, minute } = parseTime(value);
    const day = Number(numericMatch[1]);
    const month = Number(numericMatch[2]) - 1;
    let year = numericMatch[3] ? Number(numericMatch[3]) : referenceDate.getUTCFullYear();
    if (year < 100) {
      year += 2000;
    }
    if (!isValidCalendarDate(year, month, day)) return null;

    let parsed = buildMadridDate(year, month, day, hour, minute);
    if (!numericMatch[3] && parsed.getTime() < referenceDate.getTime() - 7 * 24 * 60 * 60 * 1000) {
      parsed = buildMadridDate(year + 1, month, day, hour, minute);
    }

    return parsed.toISOString();
  }

  return null;
};

// Only the title decides, and only clear signals: venue prose mentions
// "club" or "festival" all the time, and series names such as "Jazz con
// Sabor a Club 2026" or "Shred Fest 2026: A + B" announce ordinary concerts.
const FESTIVAL_TITLE_RE = /\b(?:festival|line-?up)\b/i;
const SESSION_TITLE_RE =
  /\b(?:dj ?sets?|djs|all night long|after ?hours?|club night|sesi[oó]n(?:es)? (?:de )?dj|dj sessions?|(?:jam|jazz) sessions?)\b|^(?:club|sesi[oó]n|session)\b/i;

const detectEventType = (source: ScrapeSource, title: string, _description?: string): EventType => {
  // A festival night that names its bill ("Festival X: A + B") is a concert.
  if (source.source_type === 'festival' || (FESTIVAL_TITLE_RE.test(title) && !/[:+]/.test(title))) {
    return 'festival';
  }

  if (SESSION_TITLE_RE.test(title)) {
    return 'session';
  }

  if (title) {
    return 'concert';
  }

  return 'unknown';
};

const buildCanonicalName = (title: string | undefined, artists: NormalizedArtist[]): string => {
  if (title) {
    return title;
  }

  if (artists.length > 0) {
    return artists.map((artist) => artist.displayName).join(' + ');
  }

  return 'Untitled event';
};

export const mergeAiExtraction = (
  baseEvent: NormalizedEvent,
  aiPayload: AiExtractionPayload,
  source: ScrapeSource
): NormalizedEvent => {
  const aiArtists = aiPayload.artists
    .map((artist) => {
      const displayName = cleanupDisplayText(artist.name);
      const normalizedName = normalizeForMatching(displayName);
      if (!displayName || !normalizedName) {
        return null;
      }

      return {
        rawName: artist.name,
        displayName,
        normalizedName,
        role: artist.role,
        confidence: artist.confidence,
      };
    })
    .filter(Boolean) as NormalizedArtist[];

  const venue = normalizeVenue({
    name: aiPayload.venue_name || baseEvent.venue.name || source.name,
    city: aiPayload.city || baseEvent.venue.city || source.city,
    sourceUrl: baseEvent.venue.sourceUrl || source.base_url,
    websiteUrl: baseEvent.venue.websiteUrl,
  });

  const startsAt = baseEvent.startsAt || parseDateTextToIso(aiPayload.starts_at_text);
  const timeTbc = baseEvent.startsAt ? baseEvent.timeTbc : Boolean(startsAt) && !dateTextHasTime(aiPayload.starts_at_text);
  // The model reads the same stamped title («Las Rodes CANCELADO»).
  const canonicalName =
    splitTitleStatus(cleanupDisplayText(aiPayload.canonical_event_name)).title || baseEvent.canonicalName;

  return {
    ...baseEvent,
    canonicalName,
    normalizedName: normalizeForMatching(canonicalName),
    startsAt,
    timeTbc,
    city: cleanupDisplayText(aiPayload.city) || baseEvent.city,
    eventType: aiPayload.event_type || baseEvent.eventType,
    artists: aiArtists.length > 0 ? aiArtists : baseEvent.artists,
    venue,
    confidence: Math.max(baseEvent.confidence, aiPayload.confidence),
  };
};

export const normalizeStagingEvent = (
  record: StagingEventRecord,
  source: ScrapeSource
): EventNormalizationResult => {
  // «Las Rodes CANCELADO», «Metrika sold out»: the stamp is a status, not
  // part of the name (titleStatus.ts). Everything below works on the name.
  const stamped = splitTitleStatus(cleanupDisplayText(record.extracted_title));
  const title = stamped.title;
  const rawPayload =
    record.raw_payload && typeof record.raw_payload === 'object'
      ? (record.raw_payload as Record<string, unknown>)
      : {};
  const description = cleanupDisplayText(
    typeof rawPayload.description === 'string' ? rawPayload.description : undefined,
  );
  // Rows captured before parsers cleaned their titles still carry
  // "Morat - YEM World Tour" as the artist, so the rules run here as well.
  const titledArtists = normalizeArtistNames(
    (record.extracted_artist_names || []).flatMap((name) => cleanArtistName(splitTitleStatus(name).title).names),
  );
  // A festival night keeps its own name («HypeMe! Fest nº7») and that name is
  // not an artist; its line-up, when the page spells it out, is in the text.
  const describedLineup =
    titledArtists.artists.length === 0 && isEventLabel(title)
      ? lineupFromDescription(typeof rawPayload.description === 'string' ? rawPayload.description : undefined)
      : [];
  const artistResult = describedLineup.length > 0 ? normalizeArtistNames(describedLineup) : titledArtists;
  const titleCleanup = cleanArtistName(title);
  // Undated texts ("8 septiembre") resolve against the capture date, not the
  // processing date, so reprocessing an old row never jumps it a year ahead.
  const capturedAt = record.created_at ? new Date(record.created_at) : new Date();
  const referenceDate = Number.isNaN(capturedAt.getTime()) ? new Date() : capturedAt;
  const dateSourceText = record.extracted_date_text || description || title;
  const startsAt = record.extracted_starts_at || parseDateTextToIso(dateSourceText, referenceDate);
  // A parser passes `startsAt` only when the source states the time; a date
  // text without one ("12/05/2027", an all-day calendar entry) is a day whose
  // time is not known yet.
  const timeTbc = Boolean(startsAt) && !record.extracted_starts_at && !dateTextHasTime(dateSourceText);
  // A link sent by a user is a ticket page, not the venue's website: a venue
  // created from it gets no website rather than the suggestions source URL.
  const fromUserSuggestion = source.metadata.userSuggestions === true;
  const venue = normalizeVenue({
    name: record.extracted_venue_name || source.name,
    city: record.extracted_city || source.city,
    sourceUrl: fromUserSuggestion ? null : source.base_url,
    websiteUrl:
      !fromUserSuggestion && typeof source.metadata.officialWebsite === 'string' ? source.metadata.officialWebsite : null,
  });
  const eventType = detectEventType(source, title || '', description);
  const canonicalName = buildCanonicalName(title, artistResult.artists);
  const normalizedName = normalizeForMatching(canonicalName);

  const aiReasons = [...artistResult.reasons];
  if (!startsAt) {
    aiReasons.push('date-unparsed');
  }
  if (title && hasExcessiveNoise(title)) {
    aiReasons.push('title-noisy');
  }
  if (eventType === 'festival') {
    aiReasons.push('festival-like-title');
  }
  if (eventType === 'session') {
    aiReasons.push('session-like-title');
  }

  const confidencePieces = [
    startsAt ? 1 : 0.35,
    venue.confidence,
    artistResult.artists.length > 0
      ? artistResult.artists.reduce((sum, artist) => sum + artist.confidence, 0) / artistResult.artists.length
      : 0.2,
    normalizedName ? 0.95 : 0.25,
  ];
  const heuristicConfidence =
    confidencePieces.reduce((sum, value) => sum + value, 0) / confidencePieces.length;
  const isVerifiedStructuredRecord = Boolean(
    source.metadata.structuredDataVerified === true &&
      record.source_event_id &&
      startsAt &&
      !artistResult.ambiguous &&
      // A structured listing without a performer (a tribute night, a show)
      // is still a real event; it is published without artists.
      aiReasons.every((reason) => reason === 'no-artists-detected'),
  );

  return {
    normalizedEvent: {
      canonicalName,
      normalizedName,
      description: description || undefined,
      startsAt,
      timeTbc,
      city: cleanupDisplayText(record.extracted_city) || source.city || venue.city,
      eventType,
      sourceUrl: record.source_url || source.base_url,
      sourceExternalId: record.source_event_id || undefined,
      offer: extractOffer(record.raw_payload, record.source_url, startsAt),
      imageUrl: extractImageUrl(record.raw_payload) ?? undefined,
      tourName: titleCleanup.tourName ?? undefined,
      ...(stamped.status ? { titleStatus: stamped.status } : {}),
      artists: artistResult.artists,
      venue,
      confidence: isVerifiedStructuredRecord ? Math.max(heuristicConfidence, 0.97) : heuristicConfidence,
    },
    needsAi: aiReasons.length > 0,
    aiReasons: Array.from(new Set(aiReasons)),
  };
};
