import { describe, expect, it } from 'vitest';

import { readFixture } from '../../test/readFixture';
import {
  isUltimaEntradaConcertTitle,
  parseUltimaEntradaDetail,
  parseUltimaEntradaList,
  ultimaEntradaBill,
  ultimaEntradaEvent,
} from './ultimaentradaVenueParser';

const source = { name: 'Sala La2', city: 'Sevilla', base_url: 'https://www.ultimaentrada.com/recinto/sala-la2-sevilla/' };
const now = new Date('2026-11-30T09:00:00Z');
const base = 'https://www.ultimaentrada.com/comprar-entradas/concierto/';

describe('UltimaEntrada venue page', () => {
  const cards = parseUltimaEntradaList(readFixture('ultimaentrada-recinto-sala-la2.html'));

  it('reads every night of the venue page with banner and time', () => {
    expect(cards).toHaveLength(14);
    expect(cards.find((card) => card.url === `${base}laura-munoz-en-sala-la2-sevilla`)).toEqual({
      url: `${base}laura-munoz-en-sala-la2-sevilla`,
      title: 'Laura Muñoz en Sala La2 Sevilla',
      imageUrl: 'https://www.ultimaentrada.com/img/e/2/5/2/1/2521-medium.jpg',
      dateLabel: 'sábado, 05 diciembre desde las 21:00',
      hour: 21,
    });
  });

  it('only asks for the event page of nights that can be a concert', () => {
    const candidates = cards.filter((card) => isUltimaEntradaConcertTitle(card.title, card.hour)).map((card) => card.title);
    expect(candidates).toEqual([
      'Laura Muñoz en Sala La2 Sevilla',
      'Zambomba La Folklórica en Sala La2',
      'Reality en Sala La2 Sevilla',
      'Elio Toffana en Sala La2 Sevilla',
      'Novena en Sala La2',
      'Guxo en Sala La2 Sevilla',
    ]);
  });

  it('takes the year, the time and the organiser from the event page', () => {
    expect(parseUltimaEntradaDetail(readFixture('ultimaentrada-evento-laura-munoz.html'))).toEqual({
      year: 2026,
      month: 12,
      day: 5,
      hour: 21,
      minute: 0,
      organizer: 'Rocknrolla Producciones',
    });
    // The listing says "viernes, 22 octubre": the event page says 2027.
    expect(parseUltimaEntradaDetail(readFixture('ultimaentrada-evento-guxo.html'))).toMatchObject({ year: 2027, month: 10, day: 22 });
  });

  it('builds the concert and leaves out the nights the venue organises itself', () => {
    const laura = cards.find((card) => card.title.startsWith('Laura'))!;
    const event = ultimaEntradaEvent(laura, parseUltimaEntradaDetail(readFixture('ultimaentrada-evento-laura-munoz.html'))!, source, now);
    expect(event).toMatchObject({
      sourceEventId: `${base}laura-munoz-en-sala-la2-sevilla`,
      title: 'Laura Muñoz',
      dateText: '05/12/2026 21:00',
      startsAt: '2026-12-05T21:00:00+01:00',
      venueName: 'Sala La2',
      city: 'Sevilla',
      artistNames: ['Laura Muñoz'],
      imageUrl: 'https://www.ultimaentrada.com/img/e/2/5/2/1/2521-medium.jpg',
      rawPayload: { ticketUrl: `${base}laura-munoz-en-sala-la2-sevilla`, organizer: 'Rocknrolla Producciones' },
    });

    // A drag collective night organised by "Sala LA2 Sevilla".
    const novena = cards.find((card) => card.title.startsWith('Novena'))!;
    expect(ultimaEntradaEvent(novena, parseUltimaEntradaDetail(readFixture('ultimaentrada-evento-novena.html'))!, source, now)).toBeNull();
  });

  it('keeps the venue out of the performer', () => {
    expect(ultimaEntradaBill('Laura Muñoz en Sala La2 Sevilla', 'Sala La2')).toBe('Laura Muñoz');
    expect(ultimaEntradaBill('Novena en Sala La 2', 'Sala La2')).toBe('Novena');
    expect(ultimaEntradaBill('MOOD PEPAR SALA LA2', 'Sala La2')).toBe('MOOD PEPAR');
    expect(ultimaEntradaBill('Pacífica en Sala X Sevilla', 'Sala X')).toBe('Pacífica');
  });
});
