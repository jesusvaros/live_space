import { describe, expect, it } from 'vitest';
import type { ScrapeSource, StagingEventRecord } from '../types/scrape';
import { dateTextHasTime, normalizeStagingEvent, parseDateTextToIso } from './normalizeEvent';

describe('Madrid event dates', () => {
  it('uses the Europe/Madrid summer offset', () => {
    expect(parseDateTextToIso('17 julio 2026 20:30')).toBe('2026-07-17T18:30:00.000Z');
  });

  it('uses the Europe/Madrid winter offset', () => {
    expect(parseDateTextToIso('10 diciembre 2026 20:30')).toBe('2026-12-10T19:30:00.000Z');
  });

  it('accepts Spanish hour-only labels', () => {
    expect(parseDateTextToIso('28 noviembre 2026 a las 19H')).toBe('2026-11-28T18:00:00.000Z');
  });

  it('accepts compact agenda dates with weekday and abbreviated month', () => {
    expect(parseDateTextToIso('23 Mie Sep Camille Jackson 20:30h', new Date('2026-09-21T12:00:00Z'))).toBe(
      '2026-09-23T18:30:00.000Z',
    );
  });

  it('rolls an undated past month into the next year', () => {
    expect(parseDateTextToIso('10 enero 20:00', new Date('2026-07-17T12:00:00Z'))).toBe(
      '2027-01-10T19:00:00.000Z',
    );
  });

  it('rejects incomplete or impossible numeric dates instead of normalizing overflow', () => {
    expect(parseDateTextToIso('Viernes 11 20:30')).toBeNull();
    expect(parseDateTextToIso('32 julio 2026 20:30')).toBeNull();
  });
});

describe('staging date reference', () => {
  it('resolves undated text against the capture date, not the processing date', () => {
    const source = {
      id: 'source',
      source_type: 'venue',
      name: 'Jamboree',
      base_url: 'https://jamboreejazz.com/',
      city: 'Barcelona',
      country_code: 'ES',
      parser_key: 'generic-agenda',
      frequency: 'daily',
      is_active: true,
      metadata: {},
    } satisfies ScrapeSource;
    const record = {
      source_event_id: null,
      extracted_title: 'Camille Jackson',
      extracted_date_text: '8 septiembre 20:30',
      extracted_starts_at: null,
      extracted_venue_name: 'Jamboree',
      extracted_city: 'Barcelona',
      extracted_artist_names: ['Camille Jackson'],
      raw_payload: {},
      created_at: '2026-08-29T04:20:00.000Z',
    } as StagingEventRecord;

    expect(normalizeStagingEvent(record, source).normalizedEvent.startsAt).toBe('2026-09-08T18:30:00.000Z');
  });
});

describe('verified structured events', () => {
  it('auto-publish confidence applies only to complete, unambiguous official records', () => {
    const source = {
      id: 'source',
      source_type: 'venue',
      name: 'La Riviera',
      base_url: 'https://salariviera.com/conciertossalariviera/',
      city: 'Madrid',
      country_code: 'ES',
      parser_key: 'tribe-events-api',
      frequency: 'daily',
      is_active: true,
      metadata: { structuredDataVerified: true },
    } satisfies ScrapeSource;
    const record = {
      source_event_id: '40643',
      extracted_title: 'Jet',
      extracted_date_text: '23/07/2026 20:30',
      extracted_starts_at: null,
      extracted_venue_name: 'La Riviera',
      extracted_city: 'Madrid',
      extracted_artist_names: ['Jet'],
      raw_payload: {},
    } as StagingEventRecord;

    expect(normalizeStagingEvent(record, source).normalizedEvent.confidence).toBe(0.97);
    // A "+" bill is split into its artists, headliner first.
    expect(normalizeStagingEvent({
      ...record,
      extracted_artist_names: ['Editors + Big Sleep'],
    }, source).normalizedEvent.artists.map((artist) => artist.displayName)).toEqual(['Editors', 'Big Sleep']);
    expect(normalizeStagingEvent({
      ...record,
      extracted_title: 'Jamboree Jam Session',
      extracted_artist_names: ['Jamboree Jam Session'],
    }, source).normalizedEvent.confidence).toBeLessThan(0.95);
  });
});

describe('a day without a time', () => {
  const source = {
    id: 'source',
    source_type: 'venue',
    name: 'Movistar Arena',
    base_url: 'https://www.movistararena.es/programacion/',
    city: 'Madrid',
    country_code: 'ES',
    parser_key: 'movistar-arena-agenda',
    frequency: 'daily',
    is_active: true,
    metadata: { structuredDataVerified: true },
  } satisfies ScrapeSource;
  const record = (fields: Partial<StagingEventRecord>) =>
    ({
      source_event_id: '3167:2027-05-08',
      extracted_title: 'Scorpions',
      extracted_date_text: null,
      extracted_starts_at: null,
      extracted_venue_name: 'Movistar Arena',
      extracted_city: 'Madrid',
      extracted_artist_names: ['Scorpions'],
      raw_payload: {},
      created_at: '2026-12-30T04:20:00.000Z',
      ...fields,
    }) as StagingEventRecord;

  it('tells a date text with a time from one without', () => {
    for (const text of ['08/05/2027 20:30', '8 mayo 21h', '8 mayo 21.30', '2027-05-08T20:30:00+02:00', '2027-05-08 00:00']) {
      expect(dateTextHasTime(text), text).toBe(true);
    }
    for (const text of ['08/05/2027', '8/5/2027', '08.05.2027', '8 de mayo de 2027', '2027-05-08', '', null]) {
      expect(dateTextHasTime(text), String(text)).toBe(false);
    }
  });

  it('reads a bare ISO day as that day in Spain, not midnight UTC', () => {
    expect(parseDateTextToIso('2027-05-08')).toBe('2027-05-08T18:00:00.000Z');
    expect(parseDateTextToIso('2027-02-30')).toBeNull();
  });

  it('anchors a day without a time at 20:00 and marks it «hora por confirmar»', () => {
    const { normalizedEvent } = normalizeStagingEvent(record({ extracted_date_text: '8/5/2027' }), source);
    expect(normalizedEvent.startsAt).toBe('2027-05-08T18:00:00.000Z');
    expect(normalizedEvent.timeTbc).toBe(true);
    // Still a complete record of a verified source: published, not held back.
    expect(normalizedEvent.confidence).toBeGreaterThanOrEqual(0.95);
  });

  it('trusts a stated time, midnight included', () => {
    const withText = normalizeStagingEvent(record({ extracted_date_text: '06/01/2027 00:00' }), source).normalizedEvent;
    expect(withText.startsAt).toBe('2027-01-05T23:00:00.000Z');
    expect(withText.timeTbc).toBe(false);

    const withInstant = normalizeStagingEvent(
      record({ extracted_date_text: '2027-05-08T20:30:00+02:00', extracted_starts_at: '2027-05-08T20:30:00+02:00' }),
      source,
    ).normalizedEvent;
    expect(withInstant.timeTbc).toBe(false);
  });

  it('has no opinion when there is no date at all', () => {
    const { normalizedEvent } = normalizeStagingEvent(record({ extracted_date_text: 'Próximamente' }), source);
    expect(normalizedEvent.startsAt).toBeNull();
    expect(normalizedEvent.timeTbc).toBe(false);
  });
});
