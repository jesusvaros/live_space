import { expect, test } from '@playwright/test';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// The moment viewer: a card over the page it was called from, with the moments
// that page already has (no request). Who posted it, «Seguir» and ♥ are part
// of the card and never go away; it moves between moments, links to the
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

  // The credit, «Seguir» and ♥ sit in the same card as the picture, which
  // does not take the whole screen: the page stays around it.
  const card = viewer.locator('[data-moment-card]:not([inert])');
  const credit = card.locator('[data-moment-credit]');
  const follow = card.getByRole('button', { name: 'Seguir a @ruido' });
  const like = card.getByRole('button', { name: 'Me gusta' });
  const media = card.locator('[data-moment-media]');
  await expect(credit).toContainText('@ruido');
  await expect(follow).toBeVisible();
  await expect(like).toBeVisible();
  await expect(media.locator('[data-moment-watermark]')).toHaveText('@ruido · Live Space');
  const screen = page.viewportSize()!;
  const cardBox = (await card.boundingBox())!;
  const mediaBox = (await media.boundingBox())!;
  expect(cardBox.y).toBeGreaterThan(40);
  expect(mediaBox.height).toBeLessThan(screen.height * 0.85);
  expect((await credit.boundingBox())!.y + 40).toBeLessThan(mediaBox.y + 1);

  // Tapping the picture hides nothing.
  await media.click({ position: { x: mediaBox.width / 2, y: mediaBox.height / 2 } });
  await page.waitForTimeout(450);
  await expect(credit).toBeVisible();
  await expect(follow).toBeVisible();
  await expect(like).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Cerrar' })).toBeVisible();

  // «Seguir» follows them and stays there as «Siguiendo».
  await follow.click();
  await expect(card.getByRole('button', { name: 'Siguiendo a @ruido' })).toBeVisible();
  await expect.poll(() => backend.calls.some(call => call.method === 'POST' && call.path.startsWith('/rest/v1/follows'))).toBe(true);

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

test('swiping the card with a finger moves to the next moment, credit and all', async ({ page }) => {
  test.skip(!test.info().project.use.hasTouch, 'touch only');
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_profile_page`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pagePayload) }));
  await page.goto(`/profile/${OTHER}`);
  await page.getByRole('button', { name: 'Desde la valla' }).tap();
  const viewer = page.getByRole('dialog', { name: 'Momento' });
  await expect(viewer.getByText('1 / 3')).toBeVisible();
  const { width, height } = page.viewportSize()!;

  const cdp = await page.context().newCDPSession(page);
  const drag = async (from: [number, number], to: [number, number]) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from[0], y: from[1] }] });
    for (let step = 1; step <= 10; step += 1) {
      const x = from[0] + ((to[0] - from[0]) * step) / 10;
      const y = from[1] + ((to[1] - from[1]) * step) / 10;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
      await page.waitForTimeout(12);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  await drag([width * 0.85, height / 2], [width * 0.1, height / 2]);
  await expect(viewer.getByText('2 / 3')).toBeVisible();
  const card = viewer.locator('[data-moment-card]:not([inert])');
  await expect(card.getByText('El bis')).toBeVisible();
  await expect(card.locator('[data-moment-credit]')).toContainText('@ruido');
  await expect(card.getByRole('button', { name: 'Seguir a @ruido' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Me gusta' })).toBeVisible();

  // Pulling the picture down closes it, back on the profile.
  await drag([width / 2, height * 0.35], [width / 2, height * 0.75]);
  await expect(viewer).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/profile/${OTHER}$`));
});

test('a profile grid brings the ♥ number, yours counted once', async ({ page }) => {
  await signInWithFakeBackend(page);
  // v_post_cards rows now say how many ♥ and whether yours is among them.
  const liked = { ...moments[1], like_count: 5, liked_by_me: true };
  const rows = [{ ...moments[0], like_count: 2, liked_by_me: false }, liked, { ...moments[2], like_count: 0, liked_by_me: false }];
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_profile_page`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...pagePayload, moments: rows }) }));
  await page.route(`${supabaseUrl}/rest/v1/post_likes*`, route =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ post_id: liked.id }]) })
      : route.fulfill({ status: 201, body: '' }));
  await page.goto(`/profile/${OTHER}`);
  await page.getByRole('button', { name: 'El bis' }).click();

  const viewer = page.getByRole('dialog', { name: 'Momento' });
  const card = viewer.locator('[data-moment-card]:not([inert])');
  await expect(card.getByRole('button', { name: 'Quitar me gusta (5)' })).toBeVisible();
  await card.getByRole('button', { name: 'Quitar me gusta (5)' }).click();
  await expect(card.getByRole('button', { name: 'Me gusta (4)' })).toBeVisible();
});

test('signed out, «Seguir» and ♥ are there and ask for an account', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('live_space.onboarding_seen', '1'));
  await page.route(`${supabaseUrl}/**`, route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_profile_page`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pagePayload) }));
  await page.goto(`/profile/${OTHER}`);
  await page.getByRole('button', { name: 'El bis' }).click();
  const card = page.getByRole('dialog', { name: 'Momento' }).locator('[data-moment-card]:not([inert])');
  await expect(card.getByRole('button', { name: 'Me gusta' })).toBeVisible();
  await card.getByRole('button', { name: 'Seguir a @ruido' }).click();
  await expect(page.getByText('Crea tu cuenta para seguir a gente y ver sus fotos de conciertos.')).toBeVisible();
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
