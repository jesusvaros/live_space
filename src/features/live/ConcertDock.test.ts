import { describe, expect, it } from 'vitest';
import { isLive, reminderAt, ticketIsLive } from './ConcertDock';

const HOUR = 60 * 60 * 1000;
const start = Date.parse('2026-11-24T21:00:00Z');
const order = (expiresAt: string | null) => ({
  expiresAt,
  event: { name: 'Lobo', startsAt: new Date(start).toISOString(), endsAt: null, venueName: null, city: null },
});

describe('isLive', () => {
  it('floats the code from three hours before the concert until the reservation is released', () => {
    const o = order('2026-11-25T03:00:00Z');
    expect(isLive(o, start - 4 * HOUR)).toBe(false);
    expect(isLive(o, start - 2 * HOUR)).toBe(true);
    expect(isLive(o, start + 5 * HOUR)).toBe(true);
    expect(isLive(o, start + 7 * HOUR)).toBe(false);
  });

  it('without an expiry, keeps it for ten hours after the start', () => {
    expect(isLive(order(null), start + 9 * HOUR)).toBe(true);
    expect(isLive(order(null), start + 11 * HOUR)).toBe(false);
  });

  it('never floats an order without its concert', () => {
    expect(isLive({ expiresAt: null, event: null }, start)).toBe(false);
  });
});

describe('ticketIsLive', () => {
  const startsAt = '2026-12-01T21:00:00Z';
  const at = (iso: string) => Date.parse(iso);
  it('floats from 3 h before doors to 6 h after', () => {
    expect(ticketIsLive({ startsAt }, at('2026-12-01T17:59:00Z'))).toBe(false);
    expect(ticketIsLive({ startsAt }, at('2026-12-01T18:00:00Z'))).toBe(true);
    expect(ticketIsLive({ startsAt }, at('2026-12-02T03:00:00Z'))).toBe(true);
    expect(ticketIsLive({ startsAt }, at('2026-12-02T03:01:00Z'))).toBe(false);
  });
});

describe('a concert without an announced time (time_tbc)', () => {
  // Anchored at 20:00 of its day, on this machine's clock.
  const anchor = new Date(2026, 11, 1, 20, 0, 0);
  const startsAt = anchor.toISOString();
  const local = (hour: number, minute = 0) => new Date(2026, 11, 1, hour, minute, 0).getTime();

  it('reminds at noon that day, not half an hour before a made-up 20:00', () => {
    expect(reminderAt({ startsAt, timeTbc: true }).getTime()).toBe(local(12));
    expect(reminderAt({ startsAt }).getTime()).toBe(local(19, 30));
  });

  it('has the ticket and the merch code at hand from noon', () => {
    expect(ticketIsLive({ startsAt, timeTbc: true }, local(11, 59))).toBe(false);
    expect(ticketIsLive({ startsAt, timeTbc: true }, local(12))).toBe(true);
    expect(ticketIsLive({ startsAt }, local(12))).toBe(false);
    const tbcOrder = { expiresAt: null, event: { name: 'Lobo', startsAt, timeTbc: true, endsAt: null, venueName: null, city: null } };
    expect(isLive(tbcOrder, local(13))).toBe(true);
    expect(isLive({ ...tbcOrder, event: { ...tbcOrder.event, timeTbc: false } }, local(13))).toBe(false);
  });
});
