import { expect, test, type Page } from '@playwright/test';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// Explorar's search: one box for artists, venues, concerts and people, with
// one request per text (search_all) answered here from fixtures.

const ARTIST = '20000000-0000-4000-8000-000000000001';
const VENUE = '10000000-0000-4000-8000-000000000001';
const EVENT = '30000000-0000-4000-8000-000000000001';

const row = (kind: string, id: string, title: string, extra: Record<string, unknown> = {}) => ({
  kind,
  id,
  title,
  subtitle: null,
  city: null,
  image_url: null,
  starts_at: null,
  upcoming: null,
  score: 80,
  pos: 1,
  ...extra,
});

const ROSA = [
  row('artist', ARTIST, 'Rosalía', { subtitle: 'Flamenco · Pop', upcoming: 2, score: 84 }),
  row('venue', VENUE, 'Sala Rosa', { city: 'Madrid', upcoming: 5, score: 66 }),
  row('event', EVENT, 'Rosalía en La Riviera', { subtitle: 'La Riviera', city: 'Madrid', starts_at: '2027-01-15T20:00:00Z', score: 80 }),
  row('profile', OTHER, 'Rosa', { subtitle: 'ruido', city: 'Sevilla', score: 110 }),
];

type Search = { query: string; kinds: string[] | null };

const fakeSearch = async (page: Page, answer: (search: Search) => { rows: unknown[]; delayMs?: number }) => {
  const searches: Search[] = [];
  await page.route(`${supabaseUrl}/rest/v1/rpc/search_all*`, async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    const search = { query: String(body.p_query ?? ''), kinds: body.p_kinds ?? null };
    searches.push(search);
    const { rows, delayMs = 0 } = answer(search);
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
  });
  return searches;
};

test('one search finds artists, venues, concerts and people, and opens what you tap', async ({ page }) => {
  await signInWithFakeBackend(page);
  const searches = await fakeSearch(page, ({ kinds }) => ({ rows: kinds ? ROSA.filter(item => kinds.includes(item.kind)) : ROSA }));

  await page.goto('/tabs/discover');
  await expect(page.getByRole('tab', { name: 'Todo' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('searchbox').fill('rosa');

  // The kind with the best match leads; each kind says something of its own.
  await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('Personas');
  await expect(page.getByRole('region', { name: 'Artistas' })).toContainText('Flamenco · Pop · 2 próximos conciertos');
  await expect(page.getByRole('region', { name: 'Salas' })).toContainText('Madrid · 5 próximos conciertos');
  await expect(page.getByRole('region', { name: 'Conciertos' })).toContainText('La Riviera · Madrid');
  await expect(page.getByRole('region', { name: 'Personas' })).toContainText('@ruido · Sevilla');
  expect(searches).toEqual([{ query: 'rosa', kinds: null }]);

  // A kind's pill shows what «Todo» already had at once, then asks for its list.
  await page.getByRole('tab', { name: 'Conciertos' }).click();
  await expect(page.getByRole('list', { name: 'Conciertos' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Artistas' })).toHaveCount(0);
  await expect.poll(() => searches.at(-1)).toEqual({ query: 'rosa', kinds: ['event'] });

  await page.getByRole('button', { name: /Rosalía en La Riviera/ }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${EVENT}$`));

  // Back in Explorar with the box empty: what was opened is under «Recientes».
  await page.goto('/tabs/discover');
  const recents = page.getByRole('region', { name: 'Recientes' });
  await expect(recents).toContainText('Rosalía en La Riviera');
  await recents.getByRole('button', { name: 'Borrar' }).click();
  await expect(recents).toHaveCount(0);
});

test('a concert without an announced time says so instead of an hour', async ({ page }) => {
  await signInWithFakeBackend(page);
  // time_tbc: starts_at is only an anchor at 20:00 in Madrid.
  const tbc = row('event', EVENT, 'Las Rodes en Sala Rosa', { subtitle: 'Sala Rosa', city: 'Madrid', starts_at: '2027-01-15T19:00:00Z', time_tbc: true, score: 80 });
  await fakeSearch(page, () => ({ rows: [tbc] }));
  await page.goto('/tabs/discover');
  await page.getByRole('searchbox').fill('rodes');
  const concerts = page.getByRole('region', { name: 'Conciertos' });
  await expect(concerts).toContainText('Hora por confirmar · Sala Rosa · Madrid');
  await expect(concerts).not.toContainText('20:00');
});

test('an older answer that arrives last does not replace the newest results', async ({ page }) => {
  await signInWithFakeBackend(page);
  const searches = await fakeSearch(page, ({ query }) =>
    query === 'ro'
      ? { rows: [row('artist', ARTIST, 'Rodrigo Cuevas')], delayMs: 1500 }
      : { rows: [row('artist', ARTIST, 'Rosalía')] },
  );

  await page.goto('/tabs/discover');
  const box = page.getByRole('searchbox');
  await box.fill('ro');
  await expect.poll(() => searches.length).toBe(1);
  await box.fill('rosalia');

  await expect(page.getByRole('button', { name: 'Rosalía' })).toBeVisible();
  await page.waitForTimeout(1800);
  await expect(page.getByRole('button', { name: 'Rosalía' })).toBeVisible();
  await expect(page.getByText('Rodrigo Cuevas')).toHaveCount(0);
});

test('nothing found in a tab offers to search everywhere', async ({ page }) => {
  await signInWithFakeBackend(page);
  await fakeSearch(page, ({ kinds }) => ({ rows: kinds ? [] : [row('artist', ARTIST, 'Rosalía')] }));

  await page.goto('/tabs/discover');
  await page.getByRole('tab', { name: 'Personas' }).click();
  await expect(page.getByText('Busca a alguien')).toBeVisible();
  await page.getByRole('searchbox').fill('rosalia');
  await expect(page.getByText('Sin personas para "rosalia"')).toBeVisible();
  await page.getByRole('button', { name: 'Buscar en todo' }).click();
  await expect(page.getByRole('button', { name: 'Rosalía' })).toBeVisible();
});
