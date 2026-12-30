import { describe, expect, it } from 'vitest';

import { inAllowedCategories, mapTribeEvent, type TribeEvent } from '../scraping/parsers/tribeEventsApiParser';
import { readFixture } from '../test/readFixture';
import type { RawScrapedEvent } from '../types/scrape';
import { DAILY_FILLER_RUN, dailyFillerTitles, dropNonConcerts, nonConcertReason } from './nonConcertFilter';

const NOW = new Date('2026-12-30T10:00:00Z');

const raw = (title: string, dateText: string): RawScrapedEvent => ({
  sourceUrl: 'https://example.test/',
  sourceEventUrl: `https://example.test/${encodeURIComponent(title)}/${encodeURIComponent(dateText)}`,
  title,
  dateText,
  rawPayload: {},
});

const pad = (value: number) => String(value).padStart(2, '0');
/** `count` nights in a row from 1 January 2027, every `step` days. */
const nights = (title: string, count: number, step = 1): RawScrapedEvent[] =>
  Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(2027, 0, 1 + index * step));
    return raw(title, `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} 21:00`);
  });

describe('nonConcertReason', () => {
  it.each([
    ['CELEBRA TU EVENTO EN CAFÉ LA PALMA', 'private-hire-ad'],
    ['Celebra tu cumpleaños con nosotros', 'private-hire-ad'],
    ['Alquiler de sala', 'private-hire-ad'],
    ['Evento privado', 'private-hire-ad'],
    ['Fiestas privadas y celebraciones', 'private-hire-ad'],
    ['Reserva tu mesa para Nochevieja', 'private-hire-ad'],
    ['Tarjeta regalo Sala Apolo', 'voucher'],
    ['Gift Card', 'voucher'],
    ['Bono regalo 50 €', 'voucher'],
    ['DICIEMBRE 2026', 'agenda-placeholder'],
    ['Programación de enero', 'agenda-placeholder'],
    ['Cerrado', 'venue-closed'],
    ['Sala cerrada por vacaciones', 'venue-closed'],
    ['Real Madrid vs Baskonia - Jornada 6 Liga Endesa', 'sports'],
    ['Girls & Gays: Stand Up Comedy', 'comedy'],
    ['La Cuota Comedy', 'comedy'],
    ['Noche de monólogos', 'comedy'],
    ['Miguel Lago (comedia)', 'comedy'],
    ['Cineclub: Stop Making Sense', 'screening'],
    ['Expo: Chico Salvaje', 'exhibition'],
  ])('%s → %s', (title, reason) => {
    expect(nonConcertReason(title)).toBe(reason);
  });

  it.each([
    'Zahara',
    'The Divine Comedy',
    'Abril',
    'Julio Iglesias Jr.',
    'Cerrado por Derribo (tributo a Sabina)',
    'Bono', // not a voucher
    'La Reserva + Los Privados',
    'ESPECIAL CENA NOCHEVIEJA',
    'NOCHEVIEJA 2026',
    'Camina Cantabria La Solana - Tanxugueiras - The Gift',
    'Band of Friends a Rory Gallagher celebration',
    'Exposé',
    'FORWARD: KARLOS SENSE',
    'Los Enemigos presentan su nuevo disco',
    '',
  ])('keeps «%s»', (title) => {
    expect(nonConcertReason(title)).toBeNull();
  });
});

describe('dailyFillerTitles', () => {
  it('flags a title listed every day and leaves residencies and weekly nights alone', () => {
    const events = [
      ...nights('Chico Salvaje', DAILY_FILLER_RUN),
      // Café Central books a trio for two weeks at most.
      ...nights('José Luis Gutiérrez Trío', DAILY_FILLER_RUN - 1),
      // A weekly jam for a whole year is many dates, never consecutive.
      ...nights('Funked Up Sundazed Jam', 52, 7),
      raw('Zahara', '03/01/2027 21:00'),
    ];
    expect([...dailyFillerTitles(events, NOW)]).toEqual(['chico salvaje']);
  });

  it('counts a day once and ignores case, accents and events without a date', () => {
    const events = [
      ...nights('ABIERTO TODOS LOS DÍAS', DAILY_FILLER_RUN - 1),
      // The same 14 days again under another spelling: still 14 days.
      ...nights('Abierto todos los dias', DAILY_FILLER_RUN - 1),
      raw('Abierto todos los días', 'próximamente'),
    ];
    expect(dailyFillerTitles(events, NOW).size).toBe(0);
    events.push(raw('abierto todos los días', '15/01/2027'));
    expect([...dailyFillerTitles(events, NOW)]).toEqual(['abierto todos los dias']);
  });
});

describe('dropNonConcerts', () => {
  it('drops ads and daily fillers from a capture and reports them', () => {
    const { kept, dropped } = dropNonConcerts(
      [
        raw('Zahara', '03/01/2027 21:00'),
        raw('Celebra tu evento en Café La Palma', '03/01/2027'),
        raw('Celebra tu evento en Café La Palma', '04/01/2027'),
        ...nights('Chico Salvaje', 20),
      ],
      NOW,
    );
    expect(kept.map((event) => event.title)).toEqual(['Zahara']);
    expect(dropped).toEqual([
      { title: 'Celebra tu evento en Café La Palma', reason: 'private-hire-ad', count: 2 },
      { title: 'Chico Salvaje', reason: 'daily-filler', count: 20 },
    ]);
  });

  // Trimmed from the venue's Tribe Events API as captured in December 2026:
  // the hire ad and the members' club as all-day entries on every day of the
  // year, the exhibition and the month's poster at 00:00, and the real
  // programme (a concert at 22:00, a club night the venue lists at 23:59).
  const fixture = JSON.parse(readFixture('cafe-la-palma-tribe-events.json')) as { events: TribeEvent[] };
  const map = (events: TribeEvent[]) =>
    events.flatMap((event) => mapTribeEvent(event, 'https://cafelapalma.com/', 'Café La Palma', 'Madrid') ?? []);

  it('Café La Palma: the category allowlist keeps the concerts and the club nights', () => {
    const events = map(inAllowedCategories(fixture.events, ['Concierto', 'Clubbing']));
    expect(events.map((event) => [event.title, event.dateText])).toEqual([
      ['ACTO REFLEJO + UNDEREEL', '14/01/2027 22:00'],
      // A real session at the time the venue states: kept as it is.
      ['SILVERMOON SESSIONS: ANGELO FE + LOLO PERALTA + COLOMBOI', '14/01/2027 23:59'],
    ]);
    expect(dropNonConcerts(events, NOW).dropped).toEqual([]);
  });

  it('Café La Palma: without the allowlist the title rules still stop the ad and the poster', () => {
    const { kept, dropped } = dropNonConcerts(map(fixture.events), NOW);
    expect(dropped.map((entry) => [entry.title, entry.reason, entry.count])).toEqual([
      ['CELEBRA TU EVENTO EN CAFÉ LA PALMA', 'private-hire-ad', 2],
      ['ENERO 2027', 'agenda-placeholder', 1],
    ]);
    expect(kept.map((event) => event.title)).not.toContain('CELEBRA TU EVENTO EN CAFÉ LA PALMA');
  });
});
