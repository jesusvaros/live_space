import { expect, test } from '@playwright/test';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// The moment viewer: opens over the page it was called from with the moments
// that page already has (no request), moves between them, links to the
// concert and closes back to the exact place.

const EVENT = '30000000-0000-4000-8000-000000000001';
const VENUE = '50000000-0000-4000-8000-000000000001';

const moment = (n: number, caption: string) => ({
  id: `40000000-0000-4000-8000-00000000000${n}`,
  user_id: OTHER,
  event_id: EVENT,
  media_url: `https://cdn.example.test/m${n}.jpg`,
  media_type: 'image',
  thumbnail_url: `https://cdn.example.test/m${n}-thumb.jpg`,
  caption,
  event_offset_ms: n * 60_000,
  created_at: `2026-11-12T22:3${n}:01Z`,
  captured_at: `2026-11-12T22:3${n}:00Z`,
  profiles: { id: OTHER, username: 'ruido', display_name: 'Ruido', avatar_url: null },
  events: { id: EVENT, name: 'Frisbi en Sala X', starts_at: '2026-11-12T20:00:00Z', venue_place: { id: VENUE, name: 'Sala X' } },
});

const moments = [moment(1, 'Desde la valla'), moment(2, 'El bis'), moment(3, 'La despedida')];

const pagePayload = {
  profile: {
    id: OTHER,
    subject_id: `subject-${OTHER}`,
    username: 'ruido',
    display_name: 'Ruido',
    avatar_url: null,
    bio: 'Primera fila siempre',
    primary_city: 'Madrid',
    external_links: {},
    app_role: 'user',
    plans_visibility: 'amigos',
    created_at: '2026-11-10T20:40:18Z',
    updated_at: '2026-11-24T16:26:09Z',
  },
  relation: { i_follow: false, follows_me: false },
  moments,
  events: [
    {
      id: EVENT,
      venue_place_id: VENUE,
      name: 'Frisbi en Sala X',
      starts_at: '2026-11-12T20:00:00Z',
      ends_at: null,
      city: 'Madrid',
      status: 'published',
      image_url: null,
      poster_thumb_url: null,
      poster_url: null,
      venue_place: { id: VENUE, name: 'Sala X', city: 'Madrid' },
      event_artists: [],
    },
  ],
  plans: [],
  stats: { followers: 4, photos: 3, likes: 0, concerts: 1 },
};

test('a moment opens over the profile, swipes to the next and closes where it was', async ({ page }) => {
  const backend = await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_profile_page`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pagePayload) }));
  await page.goto(`/profile/${OTHER}`);

  const tile = page.getByRole('button', { name: 'El bis' });
  await expect(tile).toBeVisible();
  const callsBefore = backend.calls.length;
  await tile.click();

  const viewer = page.getByRole('dialog', { name: 'Momento' });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByText('2 / 3')).toBeVisible();
  await expect(viewer.getByText('El bis')).toBeVisible();
  // On their own profile the author is not a link; the concert and venue are.
  await expect(viewer.getByRole('button', { name: /^Perfil de/ })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: /^Concierto: Frisbi en Sala X/ })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Sala: Sala X' })).toBeVisible();
  // Someone else's moment: nothing to delete.
  await viewer.getByRole('button', { name: 'Más opciones' }).click();
  await expect(page.getByRole('button', { name: 'Reportar o bloquear' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Eliminar' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.keyboard.press('ArrowRight');
  await expect(viewer.getByText('3 / 3')).toBeVisible();
  await expect(viewer.getByText('La despedida')).toBeVisible();

  // Opening and moving asked the backend for no moment or concert.
  const reads = backend.calls.slice(callsBefore).filter(call => /^\/rest\/v1\/(v_post_cards|events)\b/.test(call.path));
  expect(reads).toEqual([]);

  await viewer.getByRole('button', { name: 'Cerrar' }).click();
  await expect(viewer).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/profile/${OTHER}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Ruido' })).toBeVisible();
});

test('the concert link in the viewer leaves it and opens the concert', async ({ page }) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_profile_page`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pagePayload) }));
  await page.goto(`/profile/${OTHER}`);
  await page.getByRole('button', { name: 'Desde la valla' }).click();
  const viewer = page.getByRole('dialog', { name: 'Momento' });
  await viewer.getByRole('button', { name: /^Concierto:/ }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${EVENT}$`));
  await expect(viewer).toHaveCount(0);
});

test('a shared link opens the moment with the rest of its concert a swipe away', async ({ page }) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/v_post_cards*`, route => {
    const search = decodeURIComponent(new URL(route.request().url()).search);
    // By id (the moment itself) or by concert (the rest of it).
    const rows = /[?&]id=eq\./.test(search) ? moments.filter(row => search.includes(`&id=eq.${row.id}`)) : moments;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
  });
  await page.goto(`/post/${moments[2].id}`);

  const viewer = page.getByRole('dialog', { name: 'Momento' });
  await expect(viewer.getByText('La despedida')).toBeVisible();
  await expect(viewer.getByText('3 / 3')).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Perfil de @ruido' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(viewer.getByText('El bis')).toBeVisible();
  // Opened cold: «Volver» has nowhere to go back to, so it lands on the concert.
  await viewer.getByRole('button', { name: 'Volver' }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${EVENT}$`));
});
