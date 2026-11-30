import { expect, test, type Page, type Route } from '@playwright/test';
import { supabaseUrl } from './fakeSession';

// «Próximos conciertos» on Inicio: the city's concerts in order from now,
// under a header per day, a batch at a time; «Hoy / Este finde / Esta
// semana» narrow the same list. Supabase is answered from fixtures.

const SHOTS = process.env.LS_SCREENSHOTS_DIR;
const shot = async (page: Page, name: string, projectName: string) => {
  if (SHOTS && projectName === 'mobile-chromium') await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

const HOUR = 60 * 60 * 1000;
const venues = ['La Riviera', 'Sala El Sol', 'Café Berlín', 'Moby Dick'];
// One concert every 10 hours from an hour from now: 30 over 12 days.
const events = Array.from({ length: 30 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  name: `Banda ${index}`,
  city: 'Madrid',
  starts_at: new Date(Date.now() + HOUR + index * 10 * HOUR).toISOString(),
  ends_at: null,
  venue_place: { id: `v${index % 4}`, name: venues[index % 4], city: 'Madrid' },
}));

test('Inicio lists the upcoming concerts by day, with «Ver más» and quick filters', async ({ page }, info) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('live_space.onboarding_seen', '1');
    window.localStorage.setItem('live_space.city', 'Madrid');
  });
  await page.route(`${supabaseUrl}/**`, async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (path === '/rest/v1/rpc/get_inicio_public') return json({ cities: [{ city: 'Madrid', event_count: 30 }], events, festivals: [] });
    if (path.startsWith('/auth/v1/')) return json({});
    return json([]);
  });
  await page.goto('/tabs/events');

  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Próximos conciertos' }) }).last();
  await expect(section.getByRole('heading', { name: 'Próximos conciertos' })).toBeVisible();
  const rows = section.getByRole('button', { name: /Banda \d+/ });
  await expect(rows).toHaveCount(15);
  await expect(rows.first()).toContainText('Banda 0');
  await expect(section.getByRole('heading', { level: 3 }).first()).toHaveText(/Hoy|Mañana/);
  // No day-by-day selector any more.
  await expect(page.getByRole('tablist', { name: 'Día' })).toHaveCount(0);

  await section.getByRole('heading', { name: 'Próximos conciertos' }).scrollIntoViewIfNeeded();
  await shot(page, 'inicio-proximos', info.project.name);

  await section.getByRole('button', { name: /Ver más/ }).click();
  await expect(rows).toHaveCount(30);
  await expect(section.getByRole('button', { name: /Ver más/ })).toHaveCount(0);

  await section.getByRole('button', { name: /Esta semana/ }).click();
  await expect(section.getByRole('button', { name: /Esta semana/ })).toHaveAttribute('aria-pressed', 'true');
  expect(await rows.count()).toBeLessThan(30);
  await section.getByRole('button', { name: 'Todos' }).click();
  await expect(rows).toHaveCount(15);
});
