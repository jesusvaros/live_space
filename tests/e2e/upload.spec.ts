import { expect, test, type Page, type Route } from '@playwright/test';
import { ME, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// Uploading moments: one screen that asks «¿En qué concierto estás?» with a
// slider of concerts (what the media says, tonight's plan, the user's city),
// a search in the same row and «No encuentro mi concierto» at its end.
// Everything is answered from fixtures; nothing is uploaded.

// A 1x1 PNG. Its capture time is the file's date (now).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const FOTO = { name: 'foto.png', mimeType: 'image/png', buffer: PNG };

const HOUR = 60 * 60 * 1000;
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

const NORTE = '40000000-0000-4000-8000-000000000001';
const SUR = '40000000-0000-4000-8000-000000000002';
const FUERA = '40000000-0000-4000-8000-000000000003';

const CONCERTS = [
  concert(NORTE, 'Banda Norte', 'Sala Norte', 'Madrid', ago(HOUR)),
  concert(SUR, 'Banda Sur', 'Sala Sur', 'Madrid', ago(HOUR / 2)),
  concert(FUERA, 'Banda Fuera', 'Sala Mar', 'Barcelona', ago(HOUR)),
];

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '0-0/*' }, body: JSON.stringify(body) });

const open = async (page: Page, options: { plans?: string[]; path?: string } = {}) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/events?**`, route => {
    const search = decodeURIComponent(new URL(route.request().url()).search);
    const one = /[?&]id=eq\.([0-9a-f-]+)/.exec(search)?.[1];
    return json(route, one ? CONCERTS.filter(row => row.id === one) : CONCERTS);
  });
  await page.route(`${supabaseUrl}/rest/v1/event_attendance?**`, route => {
    const search = decodeURIComponent(new URL(route.request().url()).search);
    // One concert's status (the «¿Marcamos que fuiste?» card): not marked.
    if (search.includes('event_id=eq.')) return json(route, []);
    return json(route, (options.plans ?? []).map(event_id => ({ event_id, profile_id: ME })));
  });
  await page.goto(options.path ?? '/tabs/upload');
};

const card = (page: Page, artist: string) => page.getByRole('radio', { name: new RegExp(artist) });

test('asks which concert you are at, takes what the photo says and lets you swipe to another', async ({ page }) => {
  await open(page);

  await expect(page.getByRole('heading', { name: '¿En qué concierto estás?' })).toBeVisible();
  // Before picking anything: tonight's concerts in the user's city, none taken for granted.
  await expect(card(page, 'Banda Norte')).toBeVisible();
  await expect(card(page, 'Banda Sur')).toBeVisible();
  await expect(card(page, 'Banda Fuera')).toHaveCount(0);
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Publicar/ })).toHaveCount(0);

  await page.getByTestId('upload-input').setInputFiles(FOTO);

  // The photo is from now: the concert that fits goes selected, ready to publish.
  await expect(card(page, 'Banda Norte')).toBeChecked();
  await expect(card(page, 'Banda Norte')).toContainText('Por la hora');
  const publish = page.getByRole('button', { name: 'Publicar 1 momento' });
  await expect(publish).toBeEnabled();

  // A swipe to the next card chooses it.
  const slider = page.getByTestId('concert-slider');
  await slider.dispatchEvent('pointerdown');
  await slider.evaluate(node => {
    const next = node.querySelectorAll<HTMLElement>('[data-slide]')[1];
    node.scrollTo({ left: next.offsetLeft + next.offsetWidth / 2 - node.clientWidth / 2 });
  });
  await expect(card(page, 'Banda Sur')).toBeChecked();
  await expect(card(page, 'Banda Norte')).not.toBeChecked();
  // Where it will be published, next to the button.
  await expect(page.getByText('Banda Sur · Sala Sur', { exact: true })).toBeVisible();
  await expect(publish).toBeEnabled();
});

test('tonight’s «Voy» is the concert before anything is picked', async ({ page }) => {
  await open(page, { plans: [SUR] });

  await expect(card(page, 'Banda Sur')).toBeChecked();
  await expect(card(page, 'Banda Sur')).toContainText('En tus planes');
  // It goes first; the other concert of the city follows.
  await expect(page.getByRole('radio').first()).toContainText('Banda Sur');
  await expect(card(page, 'Banda Norte')).not.toBeChecked();
});

test('a concert that is not in the row is found by name, or sent as a link', async ({ page }) => {
  await open(page);
  await expect(card(page, 'Banda Norte')).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Buscar otro concierto' });
  await search.fill('barcelona');
  await expect(card(page, 'Banda Fuera')).toBeVisible();
  await expect(card(page, 'Banda Norte')).toHaveCount(0);
  await card(page, 'Banda Fuera').click();
  await expect(card(page, 'Banda Fuera')).toBeChecked();

  // The search cleared: the chosen concert stays, first in the row.
  await search.fill('');
  await expect(page.getByRole('radio').first()).toContainText('Banda Fuera');
  await expect(card(page, 'Banda Fuera')).toBeChecked();
  await expect(card(page, 'Banda Fuera')).toContainText('Elegido por ti');

  await search.fill('no existe ninguno');
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByText('Ninguno con ese nombre en esas fechas.')).toBeVisible();
  await page.getByRole('button', { name: /No encuentro mi concierto/ }).click();
  await expect(page.getByRole('heading', { name: '¿Qué concierto falta?' })).toBeVisible();
});

test('opened from a concert, that concert is the one: no slider until «Cambiar»', async ({ page }) => {
  await open(page, { path: `/tabs/upload?event=${NORTE}` });

  await expect(page.getByRole('heading', { name: 'Subir momentos' })).toBeVisible();
  await expect(page.getByText('Banda Norte · Sala Norte')).toBeVisible();
  await expect(page.getByTestId('concert-slider')).toHaveCount(0);

  await page.getByTestId('upload-input').setInputFiles(FOTO);
  await expect(page.getByRole('button', { name: 'Publicar 1 momento' })).toBeEnabled();

  await page.getByRole('button', { name: 'Cambiar' }).click();
  await expect(card(page, 'Banda Norte')).toBeChecked();
  await expect(card(page, 'Banda Sur')).toBeVisible();
  await card(page, 'Banda Sur').click();
  await expect(card(page, 'Banda Sur')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Publicar 1 momento' })).toBeEnabled();
});

test('«Subir momentos» on the profile opens the gallery first and lands on the upload with the photo', async ({ page }) => {
  await open(page, { path: '/tabs/profile' });

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Subir momentos' }).click();
  // Still on the profile while the gallery is open: no empty screen in between.
  await expect(page).toHaveURL(/\/tabs\/profile/);
  await (await chooser).setFiles(FOTO);

  await expect(page).toHaveURL(/\/tabs\/upload$/);
  await expect(page.getByRole('heading', { name: '¿En qué concierto estás?' })).toBeVisible();
  await expect(card(page, 'Banda Norte')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Publicar 1 momento' })).toBeEnabled();
});
