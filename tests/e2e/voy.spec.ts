import { expect, test, type Route } from '@playwright/test';
import { signInWithFakeBackend, supabaseUrl } from './fakeSession';

// «Voy» on a concert page: shown at the tap, and an answer read before the
// tap (a slow get_event_page, refreshing a concert seen before) must not
// switch it back off.

const EVENT_ID = '30000000-0000-4000-8000-000000000001';
const inAWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
inAWeek.setUTCHours(20, 0, 0, 0);

const eventRow = {
  id: EVENT_ID,
  venue_place_id: null,
  name: 'Banda Ejemplo',
  starts_at: inAWeek.toISOString(),
  ends_at: null,
  city: 'Madrid',
  address: null,
  latitude: null,
  longitude: null,
  genres: [],
  is_free: false,
  price_tiers: [],
  ticket_url: null,
  status: 'published',
  created_by: null,
  created_at: '2026-11-01T10:00:00Z',
  image_url: null,
  poster_thumb_url: null,
  poster_url: null,
  share_tag: null,
  festival_id: null,
  timezone: 'Europe/Madrid',
  venue_place: null,
  event_artists: [],
};

test('«Voy» turns on at the tap and a slow page read from before does not undo it', async ({ page }) => {
  await signInWithFakeBackend(page);

  const writes: string[] = [];
  let pageReads = 0;
  let releasePage: (() => void) | null = null;
  const pageAnswered = new Promise<void>(resolve => {
    releasePage = resolve;
  });
  let writeRelease: (() => void) | null = null;
  const notGoing = { setlist: [], schedule: null, can_manage: false, my_save: false, my_attendance: null, moment_count: 0 };

  // Registered after the fake backend: these win for the routes they handle.
  await page.route(`${supabaseUrl}/**`, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/rest/v1/events' && request.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([eventRow]) });
    }
    if (path === '/rest/v1/rpc/get_event_page') {
      pageReads += 1;
      // The first visit learns it (not going). The read of the second visit
      // starts before the tap and is answered only after it.
      if (pageReads > 1) await pageAnswered;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(notGoing) });
    }
    if (path === '/rest/v1/event_attendance' && request.method() !== 'GET') {
      writes.push(request.method());
      // A slow write: the button must not wait for it.
      await new Promise<void>(resolve => {
        writeRelease = resolve;
      });
      return route.fulfill({ status: 201, body: '' });
    }
    return route.fallback();
  });

  await page.goto(`/event/${EVENT_ID}`);
  const voy = page.getByRole('button', { name: 'Voy', exact: true });
  await expect(voy).toHaveAttribute('aria-pressed', 'false');

  // Out and back in: the button is there at once (what the first visit
  // learnt) while the page is read again, slowly.
  await page.getByTestId('bottom-nav').getByRole('link', { name: 'Inicio' }).click();
  await expect(page).toHaveURL(/\/tabs\/events$/);
  // Inicio is drawn (the concert page is gone), not just the address changed.
  await expect(voy).toHaveCount(0);
  await page.goBack();
  await expect(voy).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => pageReads).toBe(2);

  await voy.click();
  // Before the write has landed.
  await expect(voy).toHaveAttribute('aria-pressed', 'true');
  await expect(voy).toBeEnabled();
  await expect.poll(() => writes.length).toBe(1);

  writeRelease!();
  releasePage!();
  // Give the stale answer time to land: still on.
  await page.waitForTimeout(500);
  await expect(voy).toHaveAttribute('aria-pressed', 'true');

  // Tap again: off at once.
  await voy.click();
  await expect(voy).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => writes).toEqual(['POST', 'DELETE']);
  writeRelease!();
});
