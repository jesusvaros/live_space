import { describe, expect, it } from 'vitest';

import { readFixture } from '../../test/readFixture';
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
    });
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
