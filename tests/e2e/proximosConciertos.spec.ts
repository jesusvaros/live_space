import { expect, test, type Page, type Route } from '@playwright/test';
import { supabaseUrl } from './fakeSession';

// «Próximos conciertos» on Inicio: the city's concerts by week (Monday to
// Sunday), a strip of week chips to jump to one, each row with its own day.
// Supabase is answered from fixtures.

const SHOTS = process.env.LS_SCREENSHOTS_DIR;
const shot = async (page: Page, name: string, projectName: string) => {
  if (SHOTS && projectName === 'mobile-chromium') await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const HOUR = 60 * 60 * 1000;
const venues = ['La Riviera', 'Sala El Sol', 'Café Berlín', 'Moby Dick'];
const artists = ['Rigoberta Bandini', 'Carolina Durante', 'Los Planetas', 'Amaral', 'Viva Suecia', 'Arde Bogotá', 'Ginebras'];
// One concert every 8 hours from an hour from now: 60 over 20 days, so at
// least three weeks and one with more than ten.
const events = Array.from({ length: 60 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  name: `${artists[index % artists.length]} · Banda ${index}`,
  city: 'Madrid',
  starts_at: new Date(Date.now() + HOUR + index * 8 * HOUR).toISOString(),
  ends_at: null,
  venue_place: { id: `v${index % 4}`, name: venues[index % 4], city: 'Madrid' },
}));

test('Inicio lists the upcoming concerts by week, with a week strip', async ({ page }, info) => {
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

  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Próximos conciertos' }) }).last();
  await expect(section.getByRole('heading', { name: 'Próximos conciertos' })).toBeVisible();
  const rows = section.getByRole('button', { name: /Banda \d+/ });
  await expect(rows.first()).toContainText('Banda 0');
  await expect(rows.first()).toContainText('Hoy');

  // Weeks, not days: the first one is «Esta semana», with its count.
  const weekHeaders = section.getByRole('heading', { level: 3 });
  await expect(weekHeaders.first()).toContainText('Esta semana');
  expect(await weekHeaders.count()).toBeGreaterThanOrEqual(3);
  await expect(section.getByRole('heading', { level: 3, name: /^La semana que viene/ })).toBeVisible();

  // One city picker only: the one at the top of Inicio.
  await expect(page.getByRole('button', { name: /^Ciudad:/ })).toHaveCount(1);

  const strip = section.getByRole('group', { name: 'Semanas' });
  await expect(strip.getByRole('button', { name: /^Todas/ })).toHaveAttribute('aria-pressed', 'true');

  await section.getByRole('heading', { name: 'Próximos conciertos' }).evaluate(node => node.scrollIntoView({ block: 'start' }));
  await shot(page, 'inicio-semanas', info.project.name);

  // A full week is folded at ten; «Ver más» opens it.
  const folded = await rows.count();
  await section.getByRole('button', { name: /Ver más/ }).first().click();
  expect(await rows.count()).toBeGreaterThan(folded);

  // The strip jumps to one week, and «Todas» brings every week back.
  await strip.getByRole('button', { name: /^La semana que viene/ }).click();
  await expect(strip.getByRole('button', { name: /^La semana que viene/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(weekHeaders).toHaveCount(1);
  await expect(weekHeaders.first()).toContainText('La semana que viene');
  expect(await rows.count()).toBe(21);
  await strip.getByRole('button', { name: /^Todas/ }).click();
  expect(await weekHeaders.count()).toBeGreaterThanOrEqual(3);
});
