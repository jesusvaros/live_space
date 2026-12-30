import { expect, test, type Page, type Route } from '@playwright/test';
import { ME, OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// The concert page's reel: every moment (videos and photos) in the order it
// happened, a swipe apart, with the song that was playing; nothing of a video
// is downloaded until the reel is watched, and there is one way to upload.

const EVENT_ID = '30000000-0000-4000-8000-000000000009';
const STARTS = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
STARTS.setUTCHours(20, 0, 0, 0);
const at = (minutes: number) => new Date(STARTS.getTime() + minutes * 60_000).toISOString();

// A 1×1 PNG for every picture.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const event = {
  id: EVENT_ID,
  venue_place_id: null,
  name: 'Banda Ejemplo',
  starts_at: STARTS.toISOString(),
  ends_at: null,
  city: 'Madrid',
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
  timezone: 'Europe/Madrid',
  venue_place: null,
  event_artists: [],
};

const song = (position: number, title: string) => ({
  event_id: EVENT_ID,
  position,
  artist_id: null,
  song_id: `60000000-0000-4000-8000-00000000000${position}`,
  title_override: title,
  // Ten minutes each, from the start.
  performed_at_offset_seconds: (position - 1) * 600,
  created_at: '2026-11-01T10:00:00Z',
  source: null,
  source_url: null,
  created_by: null,
});

const post = (n: number, kind: 'image' | 'video', minutes: number) => ({
  id: `40000000-0000-4000-8000-00000000010${n}`,
  user_id: OTHER,
  event_id: EVENT_ID,
  media_type: kind,
  media_url: `https://cdn.example.test/m${n}.${kind === 'image' ? 'jpg' : 'mp4'}`,
  thumbnail_url: `https://cdn.example.test/m${n}-thumb.jpg`,
  caption: null,
  captured_at: at(minutes),
  created_at: at(600 + n),
  song_id: null,
  song_title: null,
  resolved_song_id: null,
  resolved_song_title: null,
  actor_name: 'ruido',
  actor_image_url: null,
  profiles: { id: OTHER, username: 'ruido', display_name: 'Ruido', avatar_url: null },
  source: 'upload',
  external_url: null,
  external_id: null,
  external_author_handle: null,
  external_author_name: null,
});

// Out of order on purpose: the reel sorts them by when they happened.
const POSTS = [post(3, 'video', 12), post(1, 'image', 2), post(4, 'image', 14), post(2, 'image', 4), post(5, 'video', 23)];

const openConcert = async (page: Page, posts = POSTS, options: { signedIn?: boolean; likes?: number } = {}) => {
  const signedIn = options.signedIn !== false;
  if (signedIn) await signInWithFakeBackend(page);
  else await page.addInitScript(() => window.localStorage.setItem('live_space.onboarding_seen', '1'));
  const media: string[] = [];
  // Every request to the backend, to see what the page asks for.
  const calls: string[] = [];
  await page.route('https://cdn.example.test/**', (route: Route) => {
    const url = route.request().url();
    if (url.endsWith('.mp4')) {
      media.push(url);
      return route.abort();
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
  });
  await page.route(`${supabaseUrl}/**`, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    calls.push(`${request.method()} ${path}${decodeURIComponent(url.search)}`);
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/rest/v1/events' && request.method() === 'GET') return json([event]);
    if (path === '/rest/v1/rpc/get_event_page') {
      return json({
        setlist: [song(1, 'Lobo'), song(2, 'Ruido'), song(3, 'Carretera')],
        schedule: null,
        can_manage: false,
        // As the function answers: nothing personal without a session.
        my_save: signedIn ? false : null,
        my_attendance: null,
        moment_count: posts.length,
      });
    }
    if (path === '/rest/v1/v_event_posts_with_setlist') return json(posts);
    if (path === '/rest/v1/posts' && request.method() === 'GET') {
      return json(posts.map(row => ({
        id: row.id,
        media: { duration_seconds: 12, width: 720, height: 1280 },
        post_likes: [{ count: options.likes ?? 0 }],
        // None of those likes is the viewer's.
        ...(signedIn ? { mine: [] } : {}),
      })));
    }
    if (signedIn) return route.fallback();
    if (path.startsWith('/rest/v1/rpc/')) return json(null);
    return request.method() === 'GET' || request.method() === 'HEAD' ? json([]) : route.fulfill({ status: 201, body: '' });
  });
  await page.goto(`/event/${EVENT_ID}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
  return { media, calls };
};

const reel = (page: Page) => page.getByRole('region', { name: 'Momentos del concierto' });
const counter = (page: Page, text: string) => reel(page).getByLabel(text, { exact: true });

/** Scrolls the page until the stage fills the screen (what a thumb does). */
const goToStage = async (page: Page) => {
  await page.getByRole('region', { name: 'El concierto, momento a momento' }).evaluate(stage => {
    stage.closest('.event-detail-content')?.scrollTo({ top: (stage as HTMLElement).offsetTop });
  });
};

test.describe('on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The reel is laid out for a phone.');

  test('the reel shows every moment in order, with its song, and nothing covers the picture', async ({ page }) => {
    const { media } = await openConcert(page);
    await expect(counter(page, 'Momento 1 de 5')).toBeVisible();

    // Before the reel is watched: no video requested, none even mounted.
    expect(media).toHaveLength(0);
    await expect(reel(page).locator('video')).toHaveCount(0);

    await goToStage(page);
    // Videos and photos: the switch is offered, between back and share.
    const tabs = page.getByRole('tablist', { name: 'Qué momentos ver' });
    await expect(tabs.getByRole('tab', { name: 'Todo' })).toHaveAttribute('aria-selected', 'true');

    // First the photo of minute 2 (song 1), credited lightly to who took it.
    await expect(reel(page).getByRole('button', { name: 'Suena Lobo. Ver el setlist' })).toBeVisible();
    await expect(reel(page).getByRole('link', { name: 'Ver el perfil de @ruido' })).toBeVisible();

    // The panel sits under the picture, not over it: the controls start
    // where the picture ends.
    const picture = await reel(page).getByRole('group', { name: 'Vídeos y fotos, en orden' }).boundingBox();
    const like = await reel(page).getByRole('button', { name: /^Me gusta/ }).boundingBox();
    const upload = await reel(page).getByRole('button', { name: 'Subir' }).boundingBox();
    expect(picture && like && upload).toBeTruthy();
    expect(like!.y).toBeGreaterThanOrEqual(picture!.y + picture!.height);
    expect(upload!.y).toBeGreaterThanOrEqual(picture!.y + picture!.height);

    // A swipe (the browser's own scroll) moves on to the next moment.
    await reel(page).getByRole('group', { name: 'Vídeos y fotos, en orden' }).evaluate(node => node.scrollBy({ left: node.clientWidth }));
    await expect(counter(page, 'Momento 2 de 5')).toBeVisible();

    // The film strip goes straight to the video of minute 12: song 2.
    await reel(page).getByRole('button', { name: /^Momento 3 de 5: vídeo/ }).click();
    await expect(reel(page).getByRole('button', { name: 'Suena Ruido. Ver el setlist' })).toBeVisible();
    await expect(reel(page).getByRole('button', { name: 'Activar sonido' })).toBeVisible();
    // Only now is a video asked for, and only that one.
    await expect.poll(() => media.length).toBeGreaterThan(0);
    expect(new Set(media)).toEqual(new Set(['https://cdn.example.test/m3.mp4']));
    await expect(reel(page).locator('video')).toHaveCount(1);
  });

  test('«Vídeos» keeps only the videos; a song in the setlist brings back its moment', async ({ page }) => {
    await openConcert(page);
    await goToStage(page);
    await page.getByRole('tab', { name: 'Vídeos' }).click();
    await expect(counter(page, 'Momento 1 de 2')).toBeVisible();
    await expect(reel(page).getByRole('button', { name: /^Momento \d de 2: foto/ })).toHaveCount(0);

    // The setlist is one tap away; «Lobo» only has photos: the reel shows them again.
    await reel(page).getByRole('button', { name: /Ver el setlist/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Setlist' });
    await sheet.getByRole('button', { name: /^Ver 2 momentos de Lobo/ }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('tab', { name: 'Todo' })).toHaveAttribute('aria-selected', 'true');
    await expect(counter(page, 'Momento 1 de 5')).toBeVisible();
  });

  test('one way to upload, with the concert already chosen', async ({ page }) => {
    await openConcert(page);
    await goToStage(page);
    await expect(page.getByRole('button', { name: /^Subir|^Sube/ })).toHaveCount(1);
    await reel(page).getByRole('button', { name: 'Subir' }).click();
    await expect(page).toHaveURL(new RegExp(`/tabs/upload\\?event=${EVENT_ID}$`));
  });

  test('a ♥ given in the reel is the same number in the viewer', async ({ page }) => {
    const { calls } = await openConcert(page, POSTS, { likes: 3 });
    await goToStage(page);
    // The count and "is one of them mine" come in the same request.
    expect(calls.some(call => call.startsWith('GET /rest/v1/posts') && call.includes(`mine.profile_id=eq.${ME}`))).toBe(true);

    await reel(page).getByRole('button', { name: 'Me gusta (3)' }).click();
    await expect(reel(page).getByRole('button', { name: 'Quitar me gusta (4)' })).toBeVisible();

    // The same moment in the viewer: 4, not 3 (it used to forget your ♥).
    await reel(page).getByRole('button', { name: 'Abrir el momento' }).click();
    const viewer = page.getByRole('dialog', { name: 'Momento' });
    await expect(viewer.getByRole('button', { name: 'Quitar me gusta (4)' })).toBeVisible();

    // Taken back there, it is 3 again in both.
    await viewer.getByRole('button', { name: 'Quitar me gusta (4)' }).click();
    await expect(viewer.getByRole('button', { name: 'Me gusta (3)' })).toBeVisible();
    await viewer.getByRole('button', { name: 'Cerrar' }).click();
    await expect(reel(page).getByRole('button', { name: 'Me gusta (3)' })).toBeVisible();
  });

  test('signed out, the page comes in one call (no separate setlist and schedule reads)', async ({ page }) => {
    const { calls } = await openConcert(page, POSTS, { signedIn: false, likes: 2 });
    await goToStage(page);
    // The setlist arrived with get_event_page.
    await expect(reel(page).getByRole('button', { name: 'Suena Lobo. Ver el setlist' })).toBeVisible();
    await expect(reel(page).getByRole('button', { name: 'Me gusta (2)' })).toBeVisible();
    expect(calls.filter(call => call.startsWith('POST /rest/v1/rpc/get_event_page'))).toHaveLength(1);
    expect(calls.filter(call => /\/rest\/v1\/(event_setlist_items|event_saves|event_attendance)/.test(call))).toEqual([]);
    // Nobody to ask "is it mine" for.
    expect(calls.some(call => call.includes('mine'))).toBe(false);
  });

  test('back into a concert seen this session: the reel is there from the first frame', async ({ page }) => {
    // Every frame on the concert page: is the stage drawn, is anything still a holder.
    await page.addInitScript(() => {
      const frames: { t: number; stage: boolean; holders: number }[] = [];
      Object.assign(window, { __reelFrames: frames });
      const tick = () => {
        if (window.location.pathname.startsWith('/event/') && document.querySelector('h1')) {
          frames.push({
            t: performance.now(),
            stage: Boolean(document.querySelector('[aria-label="El concierto, momento a momento"]')),
            holders: document.querySelectorAll('[role="status"][aria-label^="Cargando"]').length,
          });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await openConcert(page);
    await expect(counter(page, 'Momento 1 de 5')).toBeVisible();

    await page.getByTestId('bottom-nav').getByRole('link', { name: 'Inicio' }).click();
    await expect(page).toHaveURL(/\/tabs\/events$/);
    // Inicio is drawn: the concert page is gone, not just the address changed.
    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toHaveCount(0);
    const back = await page.evaluate(() => performance.now());
    await page.goBack();
    await expect(counter(page, 'Momento 1 de 5')).toBeVisible();
    await page.waitForTimeout(400);
    const frames = await page.evaluate(
      ([from]) => (window as unknown as { __reelFrames: { t: number; stage: boolean; holders: number }[] }).__reelFrames.filter(frame => frame.t >= from),
      [back] as const,
    );
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.filter(frame => !frame.stage || frame.holders > 0)).toEqual([]);
  });

  test('only photos: no switch, and the albums wait below the reel', async ({ page }) => {
    await openConcert(page, POSTS.filter(row => row.media_type === 'image'));
    await expect(counter(page, 'Momento 1 de 3')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Fotos' })).toHaveCount(0);
    await goToStage(page);
    await expect(page.getByRole('tablist', { name: 'Qué momentos ver' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Fotos' })).toBeVisible();
  });
});
