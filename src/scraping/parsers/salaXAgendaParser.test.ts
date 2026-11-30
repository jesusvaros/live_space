import { describe, expect, it } from 'vitest';

import { readFixture } from '../../test/readFixture';
import { parseSalaXHtml, salaXBill, salaXPageUrl } from './salaXAgendaParser';

const source = { name: 'Sala X', city: 'Sevilla', base_url: 'https://lasalax.com/agenda/?category=conciertos-es' };
const now = new Date('2026-11-30T09:00:00Z');

describe('Sala X agenda', () => {
  it('reads the concerts of the first page with date, time, price and poster', () => {
    const events = parseSalaXHtml(readFixture('sala-x-agenda-conciertos.html'), source, now);

    expect(events.map((event) => event.title)).toEqual([
      'The Sadies',
      'María Ruiz',
      'Little Barrie',
      'Pony Bravo',
      'Carmen 113',
      'Arrecí0',
    ]);
    expect(events[0]).toMatchObject({
      sourceEventId: 'https://lasalax.com/evento/the-sadies/',
      sourceEventUrl: 'https://lasalax.com/evento/the-sadies/',
      dateText: '01/12/2026 21:00',
      startsAt: '2026-12-01T21:00:00+01:00',
      venueName: 'Sala X',
      city: 'Sevilla',
      artistNames: ['The Sadies'],
      imageUrl: 'https://lasalax.com/wp-content/uploads/2026/11/TheSadies_Sevilla_FB-scaled.png',
      rawPayload: { cost: '24.40 €', category: 'Conciertos' },
    });
  });

  it('reads a later page and stops on the empty one after the last', () => {
    const events = parseSalaXHtml(readFixture('sala-x-agenda-conciertos-page-4.html'), source, now);
    expect(events.map((event) => event.dateText)).toEqual([
      '06/03/2027 21:00',
      '15/03/2027 21:00',
      '20/03/2027 21:30',
      '30/04/2027 21:00',
      '07/05/2027 21:00',
      '28/05/2027 21:00',
    ]);
    expect(events.find((event) => event.title === 'Delgao - Insólito')?.artistNames).toEqual(['Delgao']);
    expect(events.every((event) => event.imageUrl?.startsWith('https://lasalax.com/wp-content/uploads/'))).toBe(true);

    expect(parseSalaXHtml(readFixture('sala-x-agenda-conciertos-page-5.html'), source, now)).toEqual([]);
    expect(salaXPageUrl(source.base_url, 2)).toBe('https://lasalax.com/agenda/page/2/?category=conciertos-es');
  });

  it('leaves out nights that already happened', () => {
    const events = parseSalaXHtml(readFixture('sala-x-agenda-conciertos.html'), source, new Date('2026-12-10T09:00:00Z'));
    expect(events.map((event) => event.title)).toEqual(['Pony Bravo', 'Carmen 113', 'Arrecí0']);
  });

  it('keeps the anniversary and the tour out of the performer', () => {
    expect(salaXBill('Ciervoss X Aniversario Viernes')).toBe('Ciervoss');
    expect(salaXBill('Delgao - Insólito')).toBe('Delgao');
    expect(salaXBill('Porcelina + Pen Cap Chew')).toBe('Porcelina + Pen Cap Chew');
    expect(salaXBill('Pol 3.14')).toBe('Pol 3.14');
  });
});
