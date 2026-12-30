import { describe, expect, it } from 'vitest';
import { buildConcertSlides, isDetectionReason, referenceTime, searchConcertSlides } from './concertSlides';

type Gig = { id: string; starts_at: string; ends_at: string | null; city: string; name: string };

const gig = (id: string, startsAt: string, city = 'Madrid', name = id): Gig => ({
  id,
  starts_at: startsAt,
  ends_at: null,
  city,
  name,
});

const NOW = Date.parse('2026-12-30T21:30:00Z');
const inMadrid = (event: Gig) => event.city === 'Madrid';
const build = (input: Partial<Parameters<typeof buildConcertSlides<Gig>>[0]>) =>
  buildConcertSlides<Gig>({
    pinned: null,
    matches: [],
    candidates: [],
    planIds: new Set(),
    isLocal: inMadrid,
    reference: NOW,
    ...input,
  });

describe('buildConcertSlides', () => {
  const tonight = gig('tonight', '2026-12-30T21:00:00Z');
  const sameNight = gig('same-night', '2026-12-30T20:30:00Z');
  const afternoon = gig('afternoon', '2026-12-30T12:00:00Z');
  const lastNight = gig('last-night', '2026-12-29T21:00:00Z');
  const elsewhere = gig('elsewhere', '2026-12-30T21:00:00Z', 'Vigo');
  const candidates = [lastNight, afternoon, sameNight, tonight, elsewhere];

  it('puts what the media says first, ready to publish', () => {
    const slides = build({ candidates, matches: [{ event: sameNight, reason: 'time-place' }] });
    expect(slides[0]).toEqual({ event: sameNight, why: 'time-place', sure: true });
    // The other concert of the night in the same city follows, to swipe to.
    expect(slides.map(slide => slide.event.id)).toEqual(['same-night', 'tonight', 'afternoon']);
    expect(slides[1]).toMatchObject({ why: 'live', sure: false });
  });

  it('takes a plan for tonight as the concert and only offers an older one', () => {
    const slides = build({ candidates, planIds: new Set(['tonight', 'last-night']) });
    expect(slides[0]).toEqual({ event: tonight, why: 'plan', sure: true });
    expect(slides.find(slide => slide.event.id === 'last-night')).toMatchObject({ why: 'plan', sure: false });
  });

  it('finds the plan in another city too', () => {
    const slides = build({ candidates, planIds: new Set(['elsewhere']) });
    expect(slides[0]).toEqual({ event: elsewhere, why: 'plan', sure: true });
  });

  it('never selects a concert just because it is in the city', () => {
    const slides = build({ candidates });
    expect(slides.map(slide => slide.event.id)).toEqual(['same-night', 'tonight', 'afternoon']);
    expect(slides.every(slide => !slide.sure)).toBe(true);
    expect(slides.map(slide => slide.why)).toEqual(['live', 'live', 'city']);
  });

  it('keeps the concert picked by hand first and once', () => {
    const slides = build({ candidates, pinned: elsewhere, matches: [{ event: elsewhere, reason: 'time' }] });
    expect(slides[0]).toEqual({ event: elsewhere, why: 'chosen', sure: true });
    expect(slides.filter(slide => slide.event.id === 'elsewhere')).toHaveLength(1);
  });

  it('offers nothing without a city, a plan or a match', () => {
    expect(build({ candidates, isLocal: () => false })).toEqual([]);
  });

  it('caps the slider', () => {
    const many = Array.from({ length: 30 }, (_, index) => gig(`g${index}`, '2026-12-30T21:00:00Z'));
    expect(build({ candidates: many, limit: 4 })).toHaveLength(4);
  });
});

describe('searchConcertSlides', () => {
  const candidates = [
    gig('a', '2026-12-28T21:00:00Z', 'Vigo', 'Rosalía'),
    gig('b', '2026-12-29T21:00:00Z', 'Madrid', 'Rosalia en acústico'),
    gig('c', '2026-12-30T21:00:00Z', 'Madrid', 'Otra banda'),
  ];
  const search = (query: string) =>
    searchConcertSlides({ candidates, query, textOf: event => [event.name, event.city], isLocal: inMadrid });

  it('ignores accents and case, the city first', () => {
    expect(search('ROSALIA').map(slide => slide.event.id)).toEqual(['b', 'a']);
  });

  it('needs every word', () => {
    expect(search('rosalía vigo').map(slide => slide.event.id)).toEqual(['a']);
    expect(search('rosalía sevilla')).toEqual([]);
  });

  it('waits for a tap: nothing found by text is selected alone', () => {
    expect(search('banda')[0]).toMatchObject({ why: 'search', sure: false });
    expect(search('   ')).toEqual([]);
  });
});

describe('referenceTime', () => {
  it('is the middle capture, or now without media', () => {
    const at = (iso: string) => new Date(iso);
    expect(referenceTime([at('2026-12-01T22:00:00Z'), null, at('2026-12-01T20:00:00Z'), at('2026-12-01T21:00:00Z')], NOW)).toBe(
      Date.parse('2026-12-01T21:00:00Z'),
    );
    expect(referenceTime([null], NOW)).toBe(NOW);
  });
});

describe('isDetectionReason', () => {
  it('tells what came from the media', () => {
    expect(isDetectionReason('time-place')).toBe(true);
    expect(isDetectionReason('plan')).toBe(false);
  });
});
