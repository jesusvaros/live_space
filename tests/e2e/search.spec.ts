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

// Nothing found: the screen becomes the way to tell us what is missing.

const sent = (backend: { calls: { method: string; path: string; body: string | null }[] }, table: string) =>
  backend.calls.filter(call => call.method === 'POST' && call.path.startsWith(`/rest/v1/${table}`)).map(call => JSON.parse(call.body || 'null'));

test('nothing found in «Todo»: the three ways to add it, the likeliest first, and a venue goes in by name', async ({ page }) => {
  const backend = await signInWithFakeBackend(page);
  await fakeSearch(page, () => ({ rows: [] }));

  await page.goto('/tabs/discover');
  await page.getByRole('searchbox').fill('Sala Polar');
  await expect(page.getByRole('heading', { name: 'No tenemos «Sala Polar»' })).toBeVisible();

  const add = page.getByRole('region', { name: 'Añadir lo que falta' });
  await expect(add.getByRole('button')).toHaveText([/Sugerir la sala «Sala Polar»/, /Añadir este concierto/, /Sugerir el artista «Sala Polar»/]);
  // Big enough to tap, and inside the screen.
  for (const button of await add.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(56);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  }

  await add.getByRole('button', { name: /Sugerir la sala/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Sugerir una sala' });
  await expect(sheet.getByLabel('Nombre de la sala')).toHaveValue('Sala Polar');
  await sheet.getByLabel(/Ciudad/).fill('Burgos');
  await sheet.getByRole('button', { name: 'Enviar sugerencia' }).click();
  await expect(sheet.getByRole('heading', { name: 'Gracias, lo revisamos' })).toBeVisible();
  expect(sent(backend, 'name_suggestions')).toEqual([{ kind: 'venue', name: 'Sala Polar', city: 'Burgos' }]);

  await sheet.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Borrar búsqueda' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
});

test('nothing found in «Conciertos»: the ticket link, with what was searched as its note', async ({ page }) => {
  const backend = await signInWithFakeBackend(page);
  await fakeSearch(page, () => ({ rows: [] }));

  await page.goto('/tabs/discover');
  await page.getByRole('tab', { name: 'Conciertos' }).click();
  await page.getByRole('searchbox').fill('biznaga burgos');
  await expect(page.getByRole('heading', { name: 'Ningún concierto para «biznaga burgos»' })).toBeVisible();

  const add = page.getByRole('region', { name: 'Añadir lo que falta' });
  await expect(add.getByRole('button')).toHaveCount(1);
  await add.getByRole('button', { name: /Añadir este concierto/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Pásanos el link del concierto' });
  await expect(sheet).toContainText('Buscabas «biznaga burgos»');
  await sheet.getByPlaceholder('https://').fill('https://dice.fm/event/biznaga');
  await sheet.getByRole('button', { name: 'Enviar' }).click();
  await expect(sheet.getByRole('heading', { name: '¡Recibido!' })).toBeVisible();
  expect(sent(backend, 'event_link_suggestions')).toEqual([{ url: 'https://dice.fm/event/biznaga', note: 'Buscaba: biznaga burgos' }]);
});

test('nothing found in a tab: what the other tabs have («Quizá quisiste decir») and its own way to add', async ({ page }) => {
  await signInWithFakeBackend(page);
  const searches = await fakeSearch(page, ({ kinds }) => ({ rows: kinds ? [] : [row('venue', VENUE, 'Sala Rosa', { city: 'Madrid', score: 30 })] }));

  await page.goto('/tabs/discover');
  await page.getByRole('tab', { name: 'Artistas' }).click();
  await page.getByRole('searchbox').fill('sala roza');
  await expect(page.getByRole('heading', { name: 'Ningún artista para «sala roza»' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Añadir lo que falta' }).getByRole('button')).toHaveText([/Sugerir el artista «sala roza»/]);
  // One request for the tab, one for the rest: no more.
  await expect(page.getByRole('region', { name: 'Quizá quisiste decir' })).toContainText('Sala Rosa');
  expect(searches).toEqual([
    { query: 'sala roza', kinds: ['artist'] },
    { query: 'sala roza', kinds: null },
  ]);

  await page.getByRole('region', { name: 'Quizá quisiste decir' }).getByRole('button', { name: /Sala Rosa/ }).click();
  await expect(page).toHaveURL(new RegExp(`/tabs/venue/${VENUE}$`));
});

test('results that are not it: a small way to add at the end', async ({ page }) => {
  await signInWithFakeBackend(page);
  await fakeSearch(page, () => ({ rows: ROSA }));

  await page.goto('/tabs/discover');
  await page.getByRole('searchbox').fill('rosa');
  const more = page.getByRole('region', { name: '¿No está lo que buscas?' });
  await expect(more.getByRole('button')).toHaveText(['Artista', 'Concierto', 'Sala']);
  await more.getByRole('button', { name: 'Añadir artista' }).click();
  await expect(page.getByRole('dialog', { name: 'Sugerir un artista' }).getByLabel('Nombre del artista o la banda')).toHaveValue('rosa');
});

test('without an account: the suggestion waits for the account, nothing is sent', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('live_space.onboarding_seen', '1'));
  const posts: string[] = [];
  await page.route(`${supabaseUrl}/**`, route => {
    if (route.request().method() === 'POST' && route.request().url().includes('/rest/v1/name_suggestions')) posts.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/json', body: route.request().url().includes('/auth/v1/') ? '{}' : '[]' });
  });
  await fakeSearch(page, () => ({ rows: [] }));

  await page.goto('/tabs/discover');
  await page.getByRole('searchbox').fill('los punsetes');
  await page.getByRole('button', { name: /Sugerir el artista «los punsetes»/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Sugerir un artista' });
  await sheet.getByRole('button', { name: 'Enviar sugerencia' }).click();
  await expect(sheet.getByRole('heading', { name: 'Último paso' })).toBeVisible();
  await expect(sheet).toContainText('enviarnos «los punsetes»');
  expect(posts).toEqual([]);
  // What they typed survives going to sign in with Google/Apple and back.
  expect(await page.evaluate(() => window.localStorage.getItem('live_space.suggest_name_draft'))).toContain('los punsetes');
});

test('nothing found in a tab offers to search everywhere', async ({ page }) => {
  await signInWithFakeBackend(page);
  await fakeSearch(page, ({ kinds }) => ({ rows: kinds ? [] : [row('artist', ARTIST, 'Rosalía')] }));

  await page.goto('/tabs/discover');
  await page.getByRole('tab', { name: 'Personas' }).click();
  await expect(page.getByText('Busca a alguien')).toBeVisible();
  await page.getByRole('searchbox').fill('rosalia');
  await expect(page.getByRole('heading', { name: 'Nadie para «rosalia»' })).toBeVisible();
  // People are not added by others.
  await expect(page.getByRole('region', { name: 'Añadir lo que falta' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Buscar en todo' }).click();
  await expect(page.getByRole('tab', { name: 'Todo' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Artistas' }).getByRole('button', { name: 'Rosalía' })).toBeVisible();
});
