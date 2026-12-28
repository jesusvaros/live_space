import { describe, expect, it } from 'vitest';

import { readFixture } from '../../test/readFixture';
import { parseSirocoListing, sirocoConcertsUrl, sirocoEvent } from './sirocoAgendaParser';

const source = { name: 'Siroco', city: 'Madrid', base_url: 'https://siroco.es/agenda/' };

describe('Siroco agenda', () => {
  const first = parseSirocoListing(readFixture('siroco-agenda-conciertos.html'));
  const second = parseSirocoListing(readFixture('siroco-agenda-conciertos-2.html'));
  const events = [...first.cards, ...second.cards].map((card) => sirocoEvent(card, source));

  it('asks the server for concerts only', () => {
    expect(sirocoConcertsUrl(source.base_url)).toBe('https://siroco.es/agenda/?tipo=conciertos');
  });

  it('reads the twelve cards of a page and follows the pager to the last one', () => {
    expect(first.cards).toHaveLength(12);
    expect(first.next).toBe('https://siroco.es/agenda/?tipo=conciertos&pagina=2');
    expect(second.cards).toHaveLength(9);
    expect(second.next).toBeUndefined();
  });

  it('turns every card into a concert with its date, time, poster and page', () => {
    expect(events.every(Boolean)).toBe(true);
    expect(events[0]).toMatchObject({
      sourceEventUrl: 'https://siroco.es/eventos/kvartirnik/',
      sourceEventId: 'https://siroco.es/eventos/kvartirnik/',
      title: 'Kvartirnik',
      dateText: '02/01/2027 21:00',
      startsAt: '2027-01-02T21:00:00+01:00',
      venueName: 'Siroco',
      city: 'Madrid',
      imageUrl: 'https://siroco.es/wp-content/uploads/2026/12/kvartirnik-cartel-683x1024.webp',
    });
    expect(events[0]?.rawPayload).toMatchObject({ type: 'Concierto', ticketUrl: 'https://kvartirnikvlc.com/es/concerts/madrid-2027-01-02' });
  });

  it('names the acts without the cycle in front', () => {
    const byTitle = new Map(events.map((event) => [event?.title, event?.artistNames]));
    expect(byTitle.get('Inverfest presenta: Kariátides')).toEqual(['Kariátides']);
    expect(byTitle.get('Beta Session: LUNA')).toEqual(['LUNA']);
    expect(byTitle.get('Danger $$$ + Guaos')).toEqual(['Danger $$$', 'Guaos']);
  });

  it('leaves out the stock picture of cards without a poster', () => {
    const page = parseSirocoListing(readFixture('siroco-agenda.html'));
    const placeholder = page.cards.find((card) => /antipop-kamboya/.test(card.url));
    expect(placeholder).toBeDefined();
    expect(placeholder?.imageUrl).toBeUndefined();
  });

  it('drops club nights and expos of the unfiltered agenda', () => {
    const page = parseSirocoListing(readFixture('siroco-agenda.html'));
    const kept = page.cards.map((card) => sirocoEvent(card, source)).filter(Boolean);
    expect(page.cards).toHaveLength(12);
    expect(kept).toHaveLength(4);
    expect(kept.every((event) => (event?.rawPayload as { type?: string }).type === 'Concierto')).toBe(true);
  });
});
