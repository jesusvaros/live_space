import { expect, test, type Page, type Route } from '@playwright/test';
import { signInWithFakeBackend, supabaseUrl } from './fakeSession';

// A slow network on the first visit (nothing saved): Inicio is never blank
// and never shows a wrong empty state; each section keeps its place with a
// skeleton until its data lands. Supabase is answered from fixtures.

const SHOTS = process.env.LS_SCREENSHOTS_DIR;
const shot = async (page: Page, name: string, projectName: string) => {
  if (SHOTS && projectName === 'mobile-chromium') await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const DELAY_MS = 2500;

const slowJson = (body: unknown) => async (route: Route) => {
  await new Promise(resolve => setTimeout(resolve, DELAY_MS));
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
};

test('Inicio shows skeletons while loading, then the content (or its empty state)', async ({ page }, info) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_inicio_public`, slowJson({ cities: [{ city: 'Madrid', event_count: 0 }], events: [], festivals: [] }));
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_inicio_personal`, slowJson({}));
  await page.goto('/tabs/events');

  // Loading: the shape of the sections, not «Busca a tus amigos» or nothing.
  await expect(page.getByRole('status', { name: 'Cargando próximos conciertos' })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Cargando gente que sigues' })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Cargando tus planes' })).toBeVisible();
  await expect(page.getByText('Busca a tus amigos')).toHaveCount(0);
  await expect(page.getByText('Sigue artistas y salas')).toHaveCount(0);
  await shot(page, 'inicio-cargando', info.project.name);

  // Loaded and empty: the empty states, no skeleton left.
  await expect(page.getByText('Busca a tus amigos')).toBeVisible({ timeout: DELAY_MS * 3 });
  await expect(page.getByText(/No hay conciertos anunciados en Madrid/)).toBeVisible();
  await expect(page.getByRole('status', { name: /^Cargando/ })).toHaveCount(0);
  await shot(page, 'inicio-cargado', info.project.name);
});
