import { expect, test, type Route } from '@playwright/test';
import { supabaseUrl } from './fakeSession';

// «Volver» lands where the list was left, the bottom bar returns to a tab as
// it was, and tapping the tab you are on goes to its top (app/scrollMemory).
// Supabase is answered from fixtures.

const HOUR = 60 * 60 * 1000;
const events = Array.from({ length: 60 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  name: `Banda ${index}`,
  city: 'Madrid',
  starts_at: new Date(Date.now() + HOUR + index * 8 * HOUR).toISOString(),
  ends_at: null,
  venue_place: { id: 'v1', name: 'La Riviera', city: 'Madrid' },
}));

test('coming back to Inicio finds the list where it was left', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('live_space.onboarding_seen', '1');
    window.localStorage.setItem('live_space.city', 'Madrid');
  });
  await page.route(`${supabaseUrl}/**`, async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (path === '/rest/v1/rpc/get_inicio_public') return json({ cities: [{ city: 'Madrid', event_count: 60 }], events, festivals: [] });
    if (path.startsWith('/auth/v1/')) return json({});
    return json([]);
  });
  await page.goto('/tabs/events');

  const scroller = page.locator('[data-scroll-root]');
  const top = () => scroller.evaluate(node => Math.round(node.scrollTop));
  await expect(page.getByRole('button', { name: /Banda \d+/ }).first()).toBeVisible();
  // Far down the list, whatever the weekday folds.
  const row = page.getByRole('button', { name: /Banda \d+/ }).nth(14);
  // «Ver más» opened and a row far down the list in view.
  await page.getByRole('button', { name: /Ver más/ }).first().click();
  const rows = await page.getByRole('button', { name: /Banda \d+/ }).count();
  await row.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await expect.poll(top).toBeGreaterThan(300);
  const left = await top();

  await row.click();
  await expect(page).toHaveURL(/\/event\//);
  await page.goBack();
  await expect(page).toHaveURL(/\/tabs\/events$/);
  await expect.poll(top).toBe(left);
  expect(await page.getByRole('button', { name: /Banda \d+/ }).count()).toBe(rows);

  // Another tab and back from the bottom bar: Inicio as it was left.
  const nav = page.getByTestId('bottom-nav');
  await nav.getByRole('link', { name: 'Explorar' }).click();
  await expect(page).toHaveURL(/\/tabs\/discover$/);
  await nav.getByRole('link', { name: 'Inicio' }).click();
  await expect(page).toHaveURL(/\/tabs\/events$/);
  await expect.poll(top).toBe(left);

  // The tab you are on: to the top.
  await nav.getByRole('link', { name: 'Inicio' }).click();
  await expect.poll(top).toBe(0);
});
