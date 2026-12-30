import { describe, expect, it } from 'vitest';

import { normalizeStagingEvent } from '../../normalize/normalizeEvent';
import { readFixture } from '../../test/readFixture';
import type { ScrapeSource, StagingEventRecord } from '../../types/scrape';
import { malandarEvent, malandarYears, parseMalandarDetail, parseMalandarListing } from './malandarAgendaParser';

const source = { name: 'Sala Malandar', city: 'Sevilla', base_url: 'https://salamalandar.com/programacion/' };
const now = new Date('2026-12-01T09:00:00Z');
const event = (slug: string) => `https://salamalandar.com/event/${slug}/`;

describe('Sala Malandar agenda', () => {
  const cards = parseMalandarListing(readFixture('malandar-programacion.html'));

  it('keeps the concert cards of both loops once, in listing order, without the club nights', () => {
    expect(cards).toHaveLength(28);
    expect(cards.some((card) => /kafka-club/.test(card.url))).toBe(false);
    expect(cards[0]).toEqual({
      url: event('ana-chufa-bipolar'),
      day: 3,
      month: 12,
      title: 'Ana Chufa + Bipolar',
      imageUrl: 'https://salamalandar.com/wp-content/uploads/2026/10/gif-ana-chufa-y-bipolar.gif',
    });
    // The list loop has no poster, and the footer logo after the last card is not one.
    expect(cards.at(-1)).toEqual({
      url: event('aslandticos-4'),
      day: 21,
      month: 5,
      title: 'Aslándticos',
      imageUrl: 'https://salamalandar.com/wp-content/uploads/2026/11/aslandticos-en-malandar.jpg',
    });
  });

  it('gives December this year and the new year 2027', () => {
    const years = malandarYears(cards, now);
    const byUrl = new Map(cards.map((card, index) => [card.url, years[index]]));
    expect(byUrl.get(event('ana-chufa-bipolar'))).toBe(2026);
    expect(byUrl.get(event('ofunkillo'))).toBe(2026);
    expect(byUrl.get(event('storm-sweet-hole-2'))).toBe(2027);
    expect(byUrl.get(event('aslandticos-4'))).toBe(2027);
  });

  it('follows the listing order past twelve months and ignores small disorders', () => {
    const dates = [
      { day: 20, month: 2 },
      { day: 16, month: 2 },
      { day: 20, month: 10 },
      { day: 15, month: 11 },
      { day: 3, month: 1 },
    ];
    expect(malandarYears(dates, new Date('2026-12-01T09:00:00Z'))).toEqual([2027, 2027, 2027, 2027, 2028]);
    // A night that already happened and is still listed stays in its year.
    expect(malandarYears([{ day: 28, month: 11 }, { day: 3, month: 12 }], now)).toEqual([2026, 2026]);
  });

  it('reads title, date, time, poster and ticket link from the event page', () => {
    expect(parseMalandarDetail(readFixture('malandar-event-toundra.html'))).toEqual({
      title: 'TOUNDRA',
      day: 19,
      month: 12,
      time: '21:30',
      imageUrl: 'https://salamalandar.com/wp-content/uploads/2026/06/19_12-Toundra.jpg',
      ticketUrl: 'https://www.enterticket.es/eventos/toundra-en-sevilla-956966',
      description: expect.stringMatching(/^Concierto de Toundra en Sevilla\. .* festivales del continente\.$/),
    });
  });

  it('reads the cards in the order of the list, whatever the carousel does in a browser', () => {
    // Swiper moves slides around once the page runs: here the last slide of
    // the carousel (May) ends up in front of the December nights.
    const html = readFixture('malandar-programacion.html');
    const chunks = html.split(/(?=<div\b[^>]*data-elementor-type="loop-item")/);
    const slides = chunks.filter((chunk) => /^<div\b[^>]*\bswiper-slide\b/.test(chunk));
    const lastSlide = slides.at(-1)!;
    expect(lastSlide).toContain('aslandticos-4');
    const firstSlideAt = chunks.indexOf(slides[0]);
    const rotated = [
      ...chunks.slice(0, firstSlideAt),
      lastSlide,
      ...chunks.slice(firstSlideAt).filter((chunk) => chunk !== lastSlide),
    ].join('');
    const rotatedCards = parseMalandarListing(rotated);
    expect(rotatedCards.map((card) => card.url)).toEqual(cards.map((card) => card.url));
    expect(rotatedCards.find((card) => card.url === event('aslandticos-4'))?.imageUrl).toBeTruthy();
    const years = malandarYears(rotatedCards, now);
    expect(years[0]).toBe(2026);
    expect(years.every((year) => year === 2026 || year === 2027)).toBe(true);
  });

  it('keeps the name of a festival night and links each band of its line-up', () => {
    const detail = parseMalandarDetail(readFixture('malandar-event-hypeme-fest.html'));
    expect(detail).toMatchObject({
      title: 'HypeMe! Fest nº7',
      day: 30,
      month: 1,
      time: '18:00',
      description:
        '⚡ HYPEME FEST! — EL CAOS MÁS BONITO DE CADA ENERO VUELVE A MALANDAR.. Este 2027 con Teo Lucadamo, Los Vinagres, Las dianas, Perfecto Miserable y Helicóptero Boom.',
    });
    const raw = malandarEvent({ url: event('hypeme-fest-vii'), day: 30, month: 1 }, detail, 2027, source)!;
    // The parser never turns the name of the night into an artist.
    expect(raw).toMatchObject({ title: 'HypeMe! Fest nº7', artistNames: [], startsAt: '2027-01-30T18:00:00+01:00' });

    const record = {
      id: 'staging',
      scrape_run_id: 'run',
      source_id: 'source',
      source_url: raw.sourceEventUrl,
      raw_payload: { title: raw.title, description: raw.description, payload: raw.rawPayload },
      raw_hash: 'hash',
      source_event_id: raw.sourceEventId,
      extracted_title: raw.title,
      extracted_date_text: raw.dateText,
      extracted_starts_at: raw.startsAt,
      extracted_venue_name: raw.venueName,
      extracted_city: raw.city,
      // What the rows captured before this fix carry.
      extracted_artist_names: ['HypeMe! Fest nº7'],
      normalized_payload: null,
      confidence: null,
      review_status: 'pending',
      published_event_id: null,
      processing_error: null,
      created_at: '2026-12-30T09:00:00Z',
      updated_at: '2026-12-30T09:00:00Z',
    } as StagingEventRecord;
    const scrapeSource = {
      id: 'source',
      source_type: 'venue',
      name: source.name,
      base_url: source.base_url,
      city: source.city,
      country_code: 'ES',
      parser_key: 'malandar-agenda',
      frequency: 'daily',
      is_active: true,
      metadata: { structuredDataVerified: true },
    } as ScrapeSource;
    const { normalizedEvent } = normalizeStagingEvent(record, scrapeSource);
    expect(normalizedEvent.canonicalName).toBe('HypeMe! Fest nº7');
    expect(normalizedEvent.startsAt).toBe('2027-01-30T18:00:00+01:00');
    expect(normalizedEvent.artists.map((artist) => artist.displayName)).toEqual([
      'Teo Lucadamo',
      'Los Vinagres',
      'Las dianas',
      'Perfecto Miserable',
      'Helicóptero Boom',
    ]);
    expect(normalizedEvent.artists.map((artist) => artist.normalizedName)).toEqual([
      'teo lucadamo',
      'los vinagres',
      'las dianas',
      'perfecto miserable',
      'helicoptero boom',
    ]);
  });

  it('builds the concert with the year of its card', () => {
    const card = cards.find((item) => item.url === event('storm-sweet-hole-2'))!;
    const detail = parseMalandarDetail(readFixture('malandar-event-storm-sweet-hole.html'));
    expect(malandarEvent(card, detail, 2027, source)).toMatchObject({
      sourceEventId: event('storm-sweet-hole-2'),
      sourceEventUrl: event('storm-sweet-hole-2'),
      title: 'Storm & Sweet Hole',
      dateText: '08/01/2027 21:00',
      startsAt: '2027-01-08T21:00:00+01:00',
      venueName: 'Sala Malandar',
      city: 'Sevilla',
      imageUrl: 'https://salamalandar.com/wp-content/uploads/2026/11/Storm-y-swett-hole.jpg',
      rawPayload: { ticketUrl: 'https://www.enterticket.es/eventos/storm-sweet-hole-en-sevilla-593954' },
    });
  });

  it('leaves out what the venue files as a concert but is not music', () => {
    const card = { url: event('farol'), day: 15, month: 11 };
    expect(malandarEvent(card, { title: 'FAROL | Skateboarding club', time: '18:00' }, 2026, source)).toBeNull();
    expect(malandarEvent(card, { title: 'Sienna (cancelado)', time: '21:30' }, 2026, source)).toBeNull();
  });
});
