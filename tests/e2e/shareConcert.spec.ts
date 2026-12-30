import { expect, test, type Page, type Route } from '@playwright/test';
import { ME, OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// Sharing a concert with a friend, end to end on the receiving side:
// the public /c/<id>?de=<username> page (open in the app / Google Play with
// the concert in the referrer / «Muy pronto en iPhone»), and arriving in the
// app through that link: «X te ha compartido este concierto», «Seguir» with
// and without an account, once per person and never for your own link.

const SITE_URL = 'http://127.0.0.1:43918';
const EVENT_ID = '30000000-0000-4000-8000-000000000009';
const SHOTS = process.env.SHARE_SHOTS_DIR;

const inAWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
inAWeek.setUTCHours(20, 0, 0, 0);

const eventRow = {
  id: EVENT_ID,
  venue_place_id: null,
  name: 'Banda Ejemplo',
  starts_at: inAWeek.toISOString(),
  time_tbc: false,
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
  venue_place: { name: 'Sala Ejemplo', city: 'Madrid' },
  event_artists: [],
};

const sharers: Record<string, object> = {
  ruido: { id: OTHER, username: 'ruido', display_name: 'Ruido', avatar_url: null },
  ana: { id: ME, username: 'ana', display_name: 'Ana', avatar_url: null },
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// The concert and the sharer's public profile; everything else goes on to
// the handler registered before (the fake backend, or `rest`).
const mockShared = async (page: Page, rest: 'fallback' | 'empty') => {
  await page.route(`${supabaseUrl}/**`, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const wantsObject = (request.headers()['accept'] || '').includes('vnd.pgrst.object');
    if (url.pathname === '/rest/v1/events' && request.method() === 'GET') {
      return json(route, wantsObject ? eventRow : [eventRow]);
    }
    if (url.pathname === '/rest/v1/rpc/get_event_page') {
      return json(route, { setlist: [], schedule: null, can_manage: false, my_save: false, my_attendance: null, moment_count: 0 });
    }
    const username = /^eq\.(.+)$/.exec(url.searchParams.get('username') || '')?.[1];
    if (url.pathname === '/rest/v1/profiles' && username) {
      const profile = sharers[username];
      return profile ? json(route, wantsObject ? profile : [profile]) : json(route, wantsObject ? null : [], wantsObject ? 406 : 200);
    }
    if (rest === 'fallback') return route.fallback();
    if (url.pathname === '/rest/v1/subjects' && request.method() === 'GET') {
      const subject = { id: `subject-${OTHER}` };
      return json(route, wantsObject ? subject : [subject]);
    }
    if (url.pathname.startsWith('/auth/v1/')) return json(route, {});
    if (url.pathname.startsWith('/rest/v1/rpc/')) return json(route, null);
    return json(route, wantsObject ? null : [], wantsObject ? 406 : 200);
  });
};

const sheet = (page: Page) => page.getByTestId('share-arrival');

test.describe('the public page of a shared concert', () => {
  test('shows the concert, who shared it and how to get in', async ({ page, isMobile }, testInfo) => {
    await mockShared(page, 'empty');
    await page.goto(`${SITE_URL}/c/${EVENT_ID}?de=ruido`);

    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
    await expect(page.getByText('Ruido te ha compartido este concierto')).toBeVisible();
    await expect(page.getByText('Sala Ejemplo · Madrid')).toBeVisible();

    const store = page.getByRole('link', { name: /Google Play/ });
    const storeUrl = new URL((await store.getAttribute('href')) || '');
    expect(storeUrl.origin + storeUrl.pathname).toBe('https://play.google.com/store/apps/details');
    // Google Play hands this back to the app after the install.
    const referrer = new URLSearchParams(storeUrl.searchParams.get('referrer') || '');
    expect(referrer.get('c')).toBe(EVENT_ID);
    expect(referrer.get('de')).toBe('ruido');

    if (isMobile) {
      // Pixel: one tap opens the app on the concert, or the store without it.
      const open = page.getByRole('link', { name: 'Abrir en la app' });
      const href = (await open.getAttribute('href')) || '';
      expect(href.startsWith(`intent://c/${EVENT_ID}?de=ruido#Intent;scheme=com.livespace.app;package=com.livespace.app;`)).toBe(true);
      expect(href).toContain(`S.browser_fallback_url=${encodeURIComponent(storeUrl.toString())}`);
      await expect(page.getByRole('link', { name: 'Descargar en Google Play' })).toBeVisible();
    } else {
      await expect(page.getByTestId('iphone-soon')).toBeVisible();
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-concierto-compartido-${testInfo.project.name}.png` });
  });

  test('still offers the app when the concert or the person cannot be read', async ({ page }) => {
    await mockShared(page, 'empty');
    await page.goto(`${SITE_URL}/c/10000000-0000-4000-8000-00000000ffff?de=nadie`);
    await expect(page.getByText('TE HAN COMPARTIDO UN CONCIERTO')).toBeVisible();
    await expect(page.getByRole('link', { name: /Google Play/ })).toBeVisible();
  });

  test('a link that is not a concert goes to the landing', async ({ page }) => {
    await page.goto(`${SITE_URL}/c/no-es-un-concierto`);
    await expect(page).toHaveURL(`${SITE_URL}/`);
  });
});

test.describe('on an iPhone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });

  test('the shared concert says the app is coming, with no dead store button', async ({ page }, testInfo) => {
    await mockShared(page, 'empty');
    await page.goto(`${SITE_URL}/c/${EVENT_ID}?de=ruido`);
    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Muy pronto en iPhone' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Abrir en la app' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Google Play/ })).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-concierto-compartido-iphone-${testInfo.project.name}.png` });
  });
});

test.describe('arriving in the app through a shared link', () => {
  test('with an account: the sheet, «Seguir», and never twice for the same person', async ({ page }, testInfo) => {
    const backend = await signInWithFakeBackend(page);
    await mockShared(page, 'fallback');

    // The public link itself, as the app's router gets it.
    await page.goto(`/c/${EVENT_ID}?de=ruido`);
    await expect(sheet(page)).toContainText('Ruido te ha compartido este concierto');
    // Who shared it does not stay in the address.
    await expect(page).toHaveURL(new RegExp(`/event/${EVENT_ID}$`));
    // The concert is already there, under the sheet (which hides it from readers).
    await expect(page.locator('h1', { hasText: 'Banda Ejemplo' })).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/app-te-ha-compartido-${testInfo.project.name}.png` });

    await sheet(page).getByRole('button', { name: 'Seguir', exact: true }).click();
    await expect(page.getByText('Ya sigues a Ruido.')).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
    const follow = backend.calls.find(call => call.method === 'POST' && call.path.startsWith('/rest/v1/follows'));
    expect(follow?.body).toContain(`subject-${OTHER}`);
    expect(follow?.body).toContain(`subject-${ME}`);
    // Still on the concert.
    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();

    await page.goto(`/event/${EVENT_ID}?de=ruido`);
    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/event/${EVENT_ID}$`));
    await expect(sheet(page)).toHaveCount(0);
  });

  test('«Ahora no» closes it for good and leaves you on the concert', async ({ page }) => {
    const backend = await signInWithFakeBackend(page);
    await mockShared(page, 'fallback');
    await page.goto(`/event/${EVENT_ID}?de=ruido`);
    await sheet(page).getByRole('button', { name: 'Ahora no' }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
    expect(backend.calls.some(call => call.method === 'POST' && call.path.startsWith('/rest/v1/follows'))).toBe(false);

    await page.reload();
    await page.goto(`/event/${EVENT_ID}?de=ruido`);
    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/event/${EVENT_ID}$`));
    await expect(sheet(page)).toHaveCount(0);
  });

  test('your own link shows nothing', async ({ page }) => {
    await signInWithFakeBackend(page);
    await mockShared(page, 'fallback');
    await page.goto(`/event/${EVENT_ID}?de=ana`);
    await expect(page.getByRole('heading', { level: 1, name: 'Banda Ejemplo' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/event/${EVENT_ID}$`));
    await expect(sheet(page)).toHaveCount(0);
  });

  test('without an account: the concert is there, «Seguir» asks for the account and is completed after it', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('live_space.onboarding_seen', '1'));
    await mockShared(page, 'empty');
    await page.goto(`/event/${EVENT_ID}?de=ruido`);

    // No wall: the concert is on screen under the sheet.
    await expect(sheet(page)).toContainText('Ruido te ha compartido este concierto');
    await expect(page.locator('h1', { hasText: 'Banda Ejemplo' })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Seguir', exact: true }).click();
    await expect(page.getByText('Crea tu cuenta para seguir a Ruido y ver a qué conciertos va.')).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/app-seguir-sin-cuenta-${testInfo.project.name}.png` });
    const pending = await page.evaluate(() => window.localStorage.getItem('live_space.share.pending_follow'));
    expect(pending).toContain(OTHER);

    // The account lands (here: a session on the next start, as after Google
    // or an email link) and the follow goes through by itself.
    const backend = await signInWithFakeBackend(page);
    await mockShared(page, 'fallback');
    await page.goto(`/event/${EVENT_ID}`);
    await expect(page.getByText('Ya sigues a Ruido.')).toBeVisible();
    const follow = backend.calls.find(call => call.method === 'POST' && call.path.startsWith('/rest/v1/follows'));
    expect(follow?.body).toContain(`subject-${OTHER}`);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('live_space.share.pending_follow')))
      .toBeNull();
  });
});
