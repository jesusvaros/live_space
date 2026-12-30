import { describe, expect, it } from 'vitest';
import { mergeAiExtraction, normalizeStagingEvent } from './normalizeEvent';
import { sourceStatusAction } from '../pipeline/upsertEvents';
import type { ScrapeSource, StagingEventRecord } from '../types/scrape';

// Captures as the sources really sent them (Sala Pandora and La Riviera).
const pandora = {
  id: 'source',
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

const capture = (title: string, artists: string[] = [title]) =>
  ({
    source_event_id: null,
    extracted_title: title,
    extracted_date_text: '05/03/2027 21:30',
    extracted_starts_at: null,
    extracted_venue_name: 'Sala Pandora',
    extracted_city: 'Sevilla',
    extracted_artist_names: artists,
    raw_payload: {},
    created_at: '2026-12-16T04:20:00.000Z',
  }) as StagingEventRecord;

const normalized = (title: string, artists?: string[]) => normalizeStagingEvent(capture(title, artists), pandora).normalizedEvent;

describe('status words in scraped titles', () => {
  it('names the concert without the stamp and keeps what it said', () => {
    const cancelled = normalized('Las Rodes CANCELADO');
    expect(cancelled).toMatchObject({ canonicalName: 'Las Rodes', normalizedName: 'las rodes', titleStatus: 'cancelled' });
    expect(cancelled.artists.map(artist => artist.displayName)).toEqual(['Las Rodes']);

    expect(normalized('Metrika sold out')).toMatchObject({ canonicalName: 'Metrika', normalizedName: 'metrika', titleStatus: 'sold-out' });
    expect(normalized('The Cat Empire próximamente')).toMatchObject({ canonicalName: 'The Cat Empire', titleStatus: 'coming-soon' });
    expect(normalized('Ojete Calor Nueva Fecha')).toMatchObject({ canonicalName: 'Ojete Calor', titleStatus: 'rescheduled' });
  });

  it('gives the two captures of one concert the same name, so they are one concert', () => {
    // Pandora published «APLAZADO» in November and «CANCELADO» in December:
    // two rows, because the names differed.
    expect(normalized('Las Rodes APLAZADO').normalizedName).toBe(normalized('Las Rodes CANCELADO').normalizedName);
    expect(normalized('Las Rodes APLAZADO').normalizedName).toBe(normalized('Las Rodes').normalizedName);
  });

  it('leaves a plain title without a status', () => {
    const plain = normalized('Las Rodes');
    expect(plain.canonicalName).toBe('Las Rodes');
    expect(plain.titleStatus).toBeUndefined();
  });

  it('cleans the name the model gives back too, and keeps the status', () => {
    const base = normalized('Las Rodes CANCELADO');
    const merged = mergeAiExtraction(
      base,
      {
        canonical_event_name: 'Las Rodes CANCELADO',
        event_type: 'concert',
        artists: [{ name: 'Las Rodes', role: 'headliner', confidence: 0.9 }],
        starts_at_text: null,
        city: 'Sevilla',
        venue_name: 'Sala Pandora',
        confidence: 0.9,
      },
      pandora,
    );
    expect(merged).toMatchObject({ canonicalName: 'Las Rodes', normalizedName: 'las rodes', titleStatus: 'cancelled' });
  });

  it('only cancelled and postponed change the concert; the rest only clean the name', () => {
    expect(sourceStatusAction({ titleStatus: 'cancelled' })).toBe('cancelled');
    expect(sourceStatusAction({ titleStatus: 'postponed' })).toBe('postponed');
    expect(sourceStatusAction({ titleStatus: 'sold-out' })).toBeNull();
    expect(sourceStatusAction({ titleStatus: 'rescheduled' })).toBeNull();
    expect(sourceStatusAction({ titleStatus: 'coming-soon' })).toBeNull();
    expect(sourceStatusAction({})).toBeNull();
  });
});
