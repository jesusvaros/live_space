import { expect, test, type Page, type Route } from '@playwright/test';
import { signInWithFakeBackend, supabaseUrl } from './fakeSession';

// The concert page shows only the actions that make sense now: no buttons
// that cannot be pressed, no link without somewhere to go, and one filled
// button in the bar («Voy» before the concert, uploading once it started).

const EVENT_ID = '30000000-0000-4000-8000-000000000002';

const eventAt = (startsAt: Date) => ({
  id: EVENT_ID,
  venue_place_id: null,
  name: 'Banda Ejemplo',
  starts_at: startsAt.toISOString(),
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
});

const openEvent = async (page: Page, startsAt: Date) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/**`, async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/rest/v1/events' && request.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([eventAt(startsAt)]) });
    }
    if (path === '/rest/v1/rpc/get_event_page') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ setlist: [], schedule: null, can_manage: false, my_save: false, my_attendance: null, moment_count: 0 }),
      });
    }
    return route.fallback();
  });
  await page.goto(`/event/${EVENT_ID}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
};

test('before the concert: no dead buttons, and «Guardar» leaves once you are going', async ({ page }) => {
  await openEvent(page, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));

  const voy = page.getByRole('button', { name: 'Voy', exact: true });
  const save = page.getByRole('button', { name: 'Guardar', exact: true });
  await expect(voy).toBeVisible();
  await expect(save).toBeVisible();
  // No ticket link in the data: no «Comprar» / «Más info».
  await expect(page.getByRole('link', { name: /Comprar|Más info/ })).toHaveCount(0);
  // A week away there is nothing to upload: not even a disabled «Subir».
  await expect(page.getByRole('button', { name: /Subir|Sube/ })).toHaveCount(0);
  await expect(page.locator('main button:disabled')).toHaveCount(0);

  await voy.click();
  await expect(voy).toHaveAttribute('aria-pressed', 'true');
  await expect(save).toHaveCount(0);

  await voy.click();
  await expect(voy).toHaveAttribute('aria-pressed', 'false');
  await expect(save).toBeVisible();
});

test('once it has started the bar leads with uploading and «Voy» stays', async ({ page }) => {
  await openEvent(page, new Date(Date.now() - 60 * 60 * 1000));

  await expect(page.getByRole('button', { name: 'Sube lo que grabaste' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Voy', exact: true })).toBeVisible();
  // Saving a concert that is already on makes no sense.
  await expect(page.getByRole('button', { name: 'Guardar', exact: true })).toHaveCount(0);
});
