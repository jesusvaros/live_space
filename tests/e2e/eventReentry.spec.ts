import { expect, test, type Page, type Route } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// Opening a concert never flashes: «Voy» is never painted in a state that
// is not the viewer's (a neutral holder while it is not known), and coming
// back to a concert already seen paints it as it was left, with nothing
// moving while the slow network answers behind. Every frame is sampled.
// Supabase is answered from fixtures.

const SHOTS = process.env.LS_SCREENSHOTS_DIR;
const shot = async (page: Page, name: string, projectName: string) => {
  if (SHOTS && projectName === 'mobile-chromium') await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
/** What was measured, next to the screenshots. */
const record = (name: string, projectName: string, data: unknown) => {
  if (SHOTS && projectName === 'mobile-chromium') writeFileSync(`${SHOTS}/${name}.json`, JSON.stringify(data, null, 2));
};

const EVENT = '30000000-0000-4000-8000-000000000001';
const VENUE = '50000000-0000-4000-8000-000000000001';
const ARTIST = '60000000-0000-4000-8000-000000000001';
const DELAY_MS = 900;

const inAWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
inAWeek.setUTCHours(20, 0, 0, 0);

const eventRow = {
  id: EVENT,
  venue_place_id: VENUE,
  name: 'Banda Ejemplo',
  starts_at: inAWeek.toISOString(),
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
  description: 'Una noche de guitarras en la sala de siempre.',
  venue_place: { id: VENUE, name: 'Sala X', city: 'Madrid' },
  event_artists: [{ billing_order: 1, is_headliner: true, artist: { id: ARTIST, name: 'Banda Ejemplo', avatar_url: null } }],
};

const friend = (id: string, name: string, username: string) => ({
  id,
  subject_id: `subject-${id}`,
  display_name: name,
  username,
  avatar_url: null,
  follows_me: false,
  status: 'going',
});
const FRIENDS = [
  friend(OTHER, 'Ruido', 'ruido'),
  friend('c0000000-0000-4000-8000-00000000000c', 'Lucía', 'lucia'),
  friend('d0000000-0000-4000-8000-00000000000d', 'Marta', 'marta'),
];

type Truth = { attendance: 'going' | null; saved: boolean };

/** The concert's answers, every one of them late; `truth` is what the server holds. */
const slowBackend = async (page: Page, truth: Truth, options: { inicioKnows?: boolean } = {}) => {
  const writes: string[] = [];
  await page.route(`${supabaseUrl}/**`, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/rest/v1/', '');
    const method = request.method();
    const late = async (body: unknown, delay = DELAY_MS) => {
      await new Promise(resolve => setTimeout(resolve, delay));
      const wantsObject = (request.headers()['accept'] || '').includes('vnd.pgrst.object');
      await route
        .fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(wantsObject && Array.isArray(body) ? body[0] ?? null : body) })
        .catch(() => undefined);
    };
    if (path === 'event_attendance' && method !== 'GET') {
      writes.push(method);
      truth.attendance = method === 'DELETE' ? null : 'going';
      return route.fulfill({ status: 201, body: '' });
    }
    // «Tu entrada»: no ticket kept yet.
    if (path.startsWith('/storage/v1/object/list/')) return late([]);
    if (path === 'events' && method === 'GET') return late([eventRow]);
    if (path === 'rpc/get_event_page') {
      return late({
        setlist: [],
        schedule: null,
        can_manage: false,
        my_save: truth.saved,
        my_attendance: truth.attendance,
        moment_count: 0,
        friends: FRIENDS,
      }, DELAY_MS * 2);
    }
    if (path === 'rpc/event_going_counts') return late([{ event_id: EVENT, going: 12 }], DELAY_MS * 1.5);
    if (path === 'rpc/get_inicio_public') return late({ cities: [{ city: 'Madrid', event_count: 1 }], events: [eventRow], festivals: [] });
    if (path === 'rpc/get_inicio_personal') {
      const mine = options.inicioKnows !== false && truth.attendance;
      return late({
        attendance: mine ? [{ event_id: EVENT, status: truth.attendance, created_at: '2026-12-01T10:00:00Z' }] : [],
        saves: truth.saved ? [EVENT] : [],
        events: mine ? [eventRow] : [],
      });
    }
    return route.fallback();
  });
  return { writes };
};

type Frame = { t: number; path: string; voy: 'true' | 'false' | 'pending' | null; save: 'true' | 'false' | null; loading: string[] };
type Shift = { t: number; value: number; nodes: string[] };

/** Samples every frame: what «Voy» shows, skeletons on screen, and layout shifts. */
const sampleFrames = (page: Page) =>
  page.addInitScript(() => {
    const frames: unknown[] = [];
    const shifts: unknown[] = [];
    Object.assign(window, { __frames: frames, __shifts: shifts });
    const describe = (node: Node | null) => {
      const element = node instanceof Element ? node : node?.parentElement;
      if (!element) return '?';
      return `${element.tagName.toLowerCase()}${element.getAttribute('aria-label') ? `[${element.getAttribute('aria-label')}]` : ''}:${(element.textContent || '').trim().slice(0, 40)}`;
    };
    try {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries() as unknown as { startTime: number; value: number; hadRecentInput: boolean; sources?: { node: Node | null }[] }[]) {
          if (entry.hadRecentInput) continue;
          shifts.push({ t: entry.startTime, value: entry.value, nodes: (entry.sources || []).map(source => describe(source.node)) });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      // Not Chromium: only the frames.
    }
    const tick = () => {
      const buttons = Array.from(document.querySelectorAll('button'));
      const voy = buttons.find(button => (button.textContent || '').trim() === 'Voy');
      const save = buttons.find(button => ['Guardar', 'Quitar de guardados'].includes(button.getAttribute('aria-label') || ''));
      const pending = document.querySelector('[data-engagement-pending]');
      frames.push({
        t: performance.now(),
        path: window.location.pathname,
        voy: voy ? voy.getAttribute('aria-pressed') : pending ? 'pending' : null,
        save: save ? save.getAttribute('aria-pressed') : null,
        loading: Array.from(document.querySelectorAll('[role="status"][aria-label^="Cargando"]')).map(node => node.getAttribute('aria-label')),
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

const now = (page: Page) => page.evaluate(() => performance.now());
const framesSince = (page: Page, since: number) =>
  page.evaluate(
    ([from]) => ((window as unknown as { __frames: Frame[] }).__frames).filter(frame => frame.t >= from && frame.path.startsWith('/event/')),
    [since] as const,
  );
const shiftsSince = (page: Page, since: number) =>
  page.evaluate(([from]) => ((window as unknown as { __shifts: Shift[] }).__shifts).filter(shift => shift.t >= from), [since] as const);

const voyStates = (frames: Frame[]) => Array.from(new Set(frames.map(frame => frame.voy).filter(Boolean)));

/** In-app navigation (no reload), as a tap on a card does. */
const openInApp = (page: Page, path: string) =>
  page.evaluate(target => {
    window.history.pushState({ idx: (window.history.state?.idx ?? 0) + 1 }, '', target);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, path);

const voyButton = (page: Page) => page.getByRole('button', { name: 'Voy', exact: true });

/** To Inicio from the bottom bar, until it is drawn (the concert page is gone, not just the address changed). */
const leaveForInicio = async (page: Page) => {
  await page.getByTestId('bottom-nav').getByRole('link', { name: 'Inicio' }).click();
  await expect(page).toHaveURL(/\/tabs\/events$/);
  await expect(voyButton(page)).toHaveCount(0);
};

test('a concert you are going to: «Voy» never shows off, and re-entering moves nothing', async ({ page }, info) => {
  const truth: Truth = { attendance: 'going', saved: false };
  await signInWithFakeBackend(page);
  const api = await slowBackend(page, truth, { inicioKnows: false });
  await sampleFrames(page);

  // Straight to the concert, nothing saved: a holder until the answer.
  await page.goto(`/event/${EVENT}`);
  await expect(page.getByRole('status', { name: 'Cargando tus planes' })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Cargando el concierto' })).toBeVisible();
  await shot(page, 'evento-frio-holder', info.project.name);
  await expect(voyButton(page)).toHaveAttribute('aria-pressed', 'true', { timeout: DELAY_MS * 6 });
  await expect(page.getByRole('button', { name: 'Van Ruido y 2 amigos más' })).toBeVisible();
  await expect(page.getByText('12 van')).toBeVisible();
  await expect(page.getByRole('status', { name: /^Cargando/ })).toHaveCount(0);
  const coldFrames = await framesSince(page, 0);
  expect.soft(voyStates(coldFrames)).toEqual(['pending', 'true']);
  // Once the page is drawn nothing comes in late and pushes the rest.
  const drawn = coldFrames.find(frame => frame.voy === 'true')!.t;
  await page.waitForTimeout(DELAY_MS + 300);
  const coldShifts = await shiftsSince(page, drawn);
  expect.soft(coldShifts).toEqual([]);
  await shot(page, 'evento-cargado', info.project.name);

  // Out and back in: as it was left from the first frame, while the network
  // (still slow) answers behind.
  await leaveForInicio(page);
  const back = await now(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/event\//);
  await expect(voyButton(page)).toBeVisible();
  await shot(page, 'evento-reentrada-primer-frame', info.project.name);
  await page.waitForTimeout(DELAY_MS * 2 + 300);
  const frames = await framesSince(page, back);
  const shifts = await shiftsSince(page, back);
  record('medicion', info.project.name, {
    cold: { voy: voyStates(coldFrames), shiftsAfterDrawn: coldShifts },
    reentry: { voy: voyStates(frames), holders: Array.from(new Set(frames.flatMap(frame => frame.loading))), frames: frames.length, shifts },
  });
  expect.soft(voyStates(frames)).toEqual(['true']);
  expect.soft(Array.from(new Set(frames.flatMap(frame => frame.loading)))).toEqual([]);
  expect.soft(shifts).toEqual([]);
  await expect(page.getByRole('button', { name: 'Van Ruido y 2 amigos más' })).toBeVisible();
  await shot(page, 'evento-reentrada-asentado', info.project.name);

  // Taken back here: the next visit opens with it off, whatever is cached.
  await voyButton(page).click();
  await expect(voyButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => api.writes).toEqual(['DELETE']);
  await leaveForInicio(page);
  const again = await now(page);
  await page.goBack();
  await expect(voyButton(page)).toBeVisible();
  await page.waitForTimeout(DELAY_MS * 2 + 300);
  expect(voyStates(await framesSince(page, again))).toEqual(['false']);
});

test('a concert you are not going to, opened cold: a holder, then «Voy» off', async ({ page }) => {
  await signInWithFakeBackend(page);
  await slowBackend(page, { attendance: null, saved: true }, { inicioKnows: false });
  await sampleFrames(page);
  await page.goto(`/event/${EVENT}`);
  await expect(voyButton(page)).toHaveAttribute('aria-pressed', 'false', { timeout: DELAY_MS * 6 });
  await expect(page.getByRole('button', { name: 'Quitar de guardados' })).toBeVisible();
  const frames = await framesSince(page, 0);
  expect(voyStates(frames)).toEqual(['pending', 'false']);
  // The save button never shows «not saved» first.
  expect(Array.from(new Set(frames.map(frame => frame.save).filter(Boolean)))).toEqual(['true']);
});

test('from Inicio, where your plans are already loaded: «Voy» is on at the first frame', async ({ page }, info) => {
  await signInWithFakeBackend(page);
  await slowBackend(page, { attendance: 'going', saved: false });
  await sampleFrames(page);
  await page.addInitScript(() => window.localStorage.setItem('live_space.city', 'Madrid'));
  await page.goto('/tabs/events');
  // Inicio's own data (the viewer's «Voy») has landed.
  await expect(page.getByRole('status', { name: /^Cargando/ })).toHaveCount(0, { timeout: DELAY_MS * 8 });
  await expect(page.getByText('Banda Ejemplo').first()).toBeVisible();

  const opened = await now(page);
  await openInApp(page, `/event/${EVENT}`);
  await expect(voyButton(page)).toBeVisible();
  await shot(page, 'evento-desde-inicio-primer-frame', info.project.name);
  await expect(page.getByRole('button', { name: 'Van Ruido y 2 amigos más' })).toBeVisible({ timeout: DELAY_MS * 6 });
  await page.waitForTimeout(DELAY_MS + 300);
  // Known from the list: never the holder, never off.
  expect(voyStates(await framesSince(page, opened))).toEqual(['true']);

  // «Volver»: Inicio as it was left, no skeleton again and nothing moving.
  const left = await now(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/tabs\/events$/);
  await expect(page.getByText('Banda Ejemplo').first()).toBeVisible();
  await page.waitForTimeout(DELAY_MS + 300);
  const inicio = await page.evaluate(
    ([from]) => (window as unknown as { __frames: Frame[] }).__frames.filter(frame => frame.t >= from && frame.path === '/tabs/events'),
    [left] as const,
  );
  expect(inicio.length).toBeGreaterThan(0);
  expect(Array.from(new Set(inicio.flatMap(frame => frame.loading)))).toEqual([]);
  expect(await shiftsSince(page, left)).toEqual([]);
});
