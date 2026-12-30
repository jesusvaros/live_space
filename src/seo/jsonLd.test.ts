import { describe, expect, it } from 'vitest';
import { eventJsonLd, eventStartDate, eventWhenText, type SeoEvent } from './jsonLd';

const event = (over: Partial<SeoEvent> = {}): SeoEvent => ({
  id: 'e1',
  name: 'Morat',
  description: null,
  // 20:00 in Madrid (winter, +01:00).
  starts_at: '2026-11-14T19:00:00Z',
  ends_at: null,
  ticket_url: null,
  price_tiers: [],
  is_free: false,
  status: 'published',
  venue: { id: 'v1', name: 'La Riviera', city: 'Madrid', address: null, postal_code: null, latitude: null, longitude: null, website_url: null },
  artists: [],
  ...over,
});

const urls = { event: 'https://example.test/e', artist: () => undefined };

describe('public site dates', () => {
  it('publishes the full start when the time is known', () => {
    expect(eventStartDate(event())).toBe('2026-11-14T20:00:00+01:00');
    expect(eventJsonLd(event({ ends_at: '2026-11-14T21:30:00Z' }), urls)).toMatchObject({
      startDate: '2026-11-14T20:00:00+01:00',
      endDate: '2026-11-14T22:30:00+01:00',
    });
    expect(eventWhenText(event())).toMatch(/14 de noviembre de 2026.*20:00/);
  });

  it('publishes only the day while the time is to be confirmed', () => {
    const tbc = event({ time_tbc: true, ends_at: '2026-11-14T21:30:00Z' });
    expect(eventStartDate(tbc)).toBe('2026-11-14');
    const ld = eventJsonLd(tbc, urls) as Record<string, unknown>;
    expect(ld.startDate).toBe('2026-11-14');
    expect(ld).not.toHaveProperty('endDate');
    const text = eventWhenText(tbc);
    expect(text).toContain('14 de noviembre de 2026');
    expect(text).toContain('hora por confirmar');
    expect(text).not.toContain('20:00');
  });

  it('keeps the Madrid day for a start after midnight UTC', () => {
    // 00:30 in Madrid on the 15th is still the 14th in UTC.
    expect(eventStartDate(event({ time_tbc: true, starts_at: '2026-11-14T23:30:00Z' }))).toBe('2026-11-15');
  });
});
