import { expect, test, type Page, type Route } from '@playwright/test';
import { signInWithFakeBackend, supabaseUrl, type FakeBackend } from './fakeSession';

// What is picked on «Subir» is never lost on the way to publishing it: reading
// the terms, leaving the page and coming back. And a concert of weeks ago is
// found by name, so media that says nothing about its date (a screenshot, a
// video that came through a chat) can still be published to it.
// Everything is answered from fixtures; nothing is uploaded.

test.use({ viewport: { width: 390, height: 844 } });

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
// Like a screenshot: no capture date inside, so it is dated «now».
const CAPTURA = { name: 'captura.png', mimeType: 'image/png', buffer: PNG };
const OTRA = { name: 'otra.png', mimeType: 'image/png', buffer: PNG };

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const concert = (id: string, artist: string, venue: string, city: string, startsAt: string) => ({
  id,
  venue_place_id: `venue-${id}`,
  name: artist,
  starts_at: startsAt,
  ends_at: null,
  timezone: 'Europe/Madrid',
  city,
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
  venue_place: { id: `venue-${id}`, name: venue, city, latitude: null, longitude: null },
  event_artists: [{ billing_order: 1, is_headliner: true, artist: { id: `artist-${id}`, name: artist } }],
});

const HOY = '41000000-0000-4000-8000-000000000001';
const ANTIGUO = '41000000-0000-4000-8000-000000000002';

const CONCERTS = [
  concert(HOY, 'Banda Norte', 'Sala Norte', 'Madrid', ago(HOUR)),
  // Six weeks ago, another city: outside every window of the slider.
  concert(ANTIGUO, 'Los Lejanos', 'Estadio Viejo', 'Sevilla', ago(45 * DAY)),
];

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '0-0/*' }, body: JSON.stringify(body) });

const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const open = async (page: Page, path = '/tabs/upload'): Promise<FakeBackend> => {
  const backend = await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/events?**`, route => {
    const search = decodeURIComponent(new URL(route.request().url()).search);
    const one = /[?&]id=eq\.([0-9a-f-]+)/.exec(search)?.[1];
    if (one) return json(route, CONCERTS.filter(row => row.id === one));
    const several = /[?&]id=in\.\(([^)]*)\)/.exec(search)?.[1];
    if (several !== undefined) return json(route, CONCERTS.filter(row => several.split(',').includes(row.id)));
    // The slider's window: by date, like the database.
    const from = /starts_at=gte\.([^&]+)/.exec(search)?.[1];
    const to = /starts_at=lte\.([^&]+)/.exec(search)?.[1];
    return json(
      route,
      CONCERTS.filter(row => (!from || row.starts_at >= new Date(from).toISOString()) && (!to || row.starts_at <= new Date(to).toISOString())),
    );
  });
  await page.route(`${supabaseUrl}/rest/v1/rpc/search_upload_concerts`, route => {
    const words = fold(String(route.request().postDataJSON()?.p_query ?? '')).split(/\s+/).filter(Boolean);
    const rows = CONCERTS.filter(row => {
      const text = ` ${fold([row.name, row.venue_place.name, row.city].join(' '))}`;
      return words.every(word => text.includes(` ${word}`));
    });
    return json(route, rows.map(row => ({ id: row.id, starts_at: row.starts_at })));
  });
  await page.route(`${supabaseUrl}/rest/v1/event_attendance?**`, route => json(route, []));
  await page.goto(path);
  return backend;
};

const card = (page: Page, artist: string) => page.getByRole('radio', { name: new RegExp(artist) });
const moments = (page: Page) => page.getByRole('button', { name: 'Quitar' });
const shot = async (page: Page, name: string) => {
  if (process.env.UPLOAD_SHOTS) await page.screenshot({ path: `${process.env.UPLOAD_SHOTS}/${name}.png` });
};
const draftFlag = (page: Page) => page.evaluate(() => window.localStorage.getItem('live_space.upload_draft'));

test('the terms open over the upload and what was picked is still there to publish', async ({ page }) => {
  await open(page);
  await page.getByTestId('upload-input').setInputFiles([CAPTURA, OTRA]);
  await expect(card(page, 'Banda Norte')).toBeChecked();
  await expect(moments(page)).toHaveCount(2);
  await shot(page, '1-elegidos');

  // «Condiciones» next to «Publicar»: a sheet, the screen stays underneath.
  await page.getByRole('button', { name: 'Condiciones' }).click();
  await expect(page.getByTestId('legal-sheet').getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/tabs\/upload$/);
  await shot(page, '2-condiciones');
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.getByTestId('legal-sheet')).toHaveCount(0);

  await expect(moments(page)).toHaveCount(2);
  await expect(card(page, 'Banda Norte')).toBeChecked();
  await shot(page, '3-de-vuelta');

  await page.getByRole('button', { name: 'Publicar 2 momentos' }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${HOY}`));
  // Published: nothing left waiting.
  await expect.poll(() => draftFlag(page)).toBeNull();
});

test('leaving for the terms page and coming back (the page reloads, as in the Android app) keeps the picks', async ({ page }) => {
  await open(page);
  await page.getByTestId('upload-input').setInputFiles([CAPTURA, OTRA]);
  await expect(card(page, 'Banda Norte')).toBeChecked();
  await expect(moments(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Quitar' }).first().click();
  await expect(moments(page)).toHaveCount(1);
  await expect.poll(() => draftFlag(page)).not.toBeNull();

  // What the old link did in the app: the whole WebView went to the terms.
  await page.goto('/legal/licencia-momentos');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goBack();

  await expect(page).toHaveURL(/\/tabs\/upload$/);
  await expect(moments(page)).toHaveCount(1);
  await expect(card(page, 'Banda Norte')).toBeChecked();
  await expect(page.getByText('Aquí sigue lo que habías elegido.')).toBeVisible();
  await shot(page, '4-recuperado-tras-recargar');

  await page.getByRole('button', { name: 'Publicar 1 momento' }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${HOY}`));
  await expect.poll(() => draftFlag(page)).toBeNull();
});

test('«Descartar» drops what came back', async ({ page }) => {
  await open(page);
  await page.getByTestId('upload-input').setInputFiles(CAPTURA);
  await expect(moments(page)).toHaveCount(1);
  await expect.poll(() => draftFlag(page)).not.toBeNull();
  await page.reload();
  await expect(moments(page)).toHaveCount(1);

  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect(moments(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Elegir fotos y vídeos/ })).toBeVisible();
  await expect.poll(() => draftFlag(page)).toBeNull();
});

test('a screenshot picked from «Subir» is published to a concert of weeks ago, found by name', async ({ page }) => {
  await open(page, '/tabs/profile');

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Subir momentos' }).click();
  await (await chooser).setFiles(CAPTURA);
  await expect(page).toHaveURL(/\/tabs\/upload$/);
  await expect(moments(page)).toHaveCount(1);

  // Dated now: it fits tonight's concert, not the one they were at. Take it off.
  const search = page.getByRole('searchbox', { name: 'Buscar otro concierto' });
  await search.fill('lejanos');
  // Not in the dates of the picture, but it exists: found by name.
  await expect(card(page, 'Los Lejanos')).toBeVisible();
  await expect(card(page, 'Banda Norte')).toHaveCount(0);
  await shot(page, '5-captura-buscar-concierto-pasado');
  await card(page, 'Los Lejanos').click();
  await expect(card(page, 'Los Lejanos')).toBeChecked();
  await search.fill('');
  await expect(page.getByText('Los Lejanos · Estadio Viejo', { exact: true })).toBeVisible();
  await shot(page, '6-captura-lista-para-publicar');

  await page.getByRole('button', { name: 'Publicar 1 momento' }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${ANTIGUO}`));
});

test('«Publicar» without a concert says what is missing instead of doing nothing', async ({ page }) => {
  // Opened where nothing is on tonight: the picture fits no concert.
  await open(page);
  await page.route(`${supabaseUrl}/rest/v1/events?**`, route => {
    const search = decodeURIComponent(new URL(route.request().url()).search);
    const several = /[?&]id=(?:in\.\(|eq\.)([^)&]*)/.exec(search)?.[1];
    return json(route, several ? CONCERTS.filter(row => several.split(',').includes(row.id)) : []);
  });
  await page.reload();
  await page.getByTestId('upload-input').setInputFiles(CAPTURA);
  await expect(moments(page)).toHaveCount(1);
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);

  const publish = page.getByRole('button', { name: 'Publicar 1 momento' });
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByText(/Elige el concierto: búscalo por su nombre/)).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Buscar otro concierto' });
  await expect(search).toBeFocused();
  await expect(page).toHaveURL(/\/tabs\/upload$/);
  await shot(page, '7-publicar-sin-concierto');

  await search.fill('estadio viejo');
  await card(page, 'Los Lejanos').click();
  await publish.click();
  await expect(page).toHaveURL(new RegExp(`/event/${ANTIGUO}`));
});
