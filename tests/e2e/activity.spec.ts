import { expect, test } from '@playwright/test';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// «Actividad»: the bell of the top bar says how much is new, the page lists
// it grouped, every row leads somewhere, and looking at it marks it read.

test.use({ viewport: { width: 390, height: 844 } });

const EVENT = '30000000-0000-4000-8000-000000000001';
const PAST = '30000000-0000-4000-8000-000000000002';
const POST = '40000000-0000-4000-8000-000000000001';
const LUIS = '00000000-0000-4000-8000-00000000000c';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
const person = (id: string, name: string, username: string) => ({ id, subject_id: `subject-${id}`, display_name: name, username, avatar_url: null });
const ruido = person(OTHER, 'Ruido', 'ruido');
const luis = person(LUIS, 'Luis Pérez', 'luis');

const card = (id: string, artist: string, startsAt: string) => ({
  id,
  name: `${artist} en La Riviera`,
  starts_at: startsAt,
  time_tbc: false,
  city: 'Madrid',
  status: 'published',
  image_url: null,
  poster_thumb_url: null,
  poster_url: null,
  venue_place: { id: 'v1', name: 'La Riviera', city: 'Madrid' },
  event_artists: [{ billing_order: 1, is_headliner: true, artist: { id: 'a1', name: artist, image_url: null } }],
});

const activity = (seenAt: string | null) => ({
  seen_at: seenAt,
  events: [card(EVENT, 'Morat', new Date(Date.now() + 3 * 86400_000).toISOString()), card(PAST, 'Rels B', hoursAgo(30))],
  items: [
    { kind: 'going', key: `going:${EVENT}`, at: hoursAgo(1), count: 2, actor_count: 2, actors: [ruido, luis], event_id: EVENT, post_id: null, thumb: null, i_go: false },
    { kind: 'like', key: `like:${POST}`, at: hoursAgo(2), count: 3, actor_count: 3, actors: [luis, ruido], event_id: PAST, post_id: POST, thumb: null },
    { kind: 'follow', key: `follow:${LUIS}`, at: hoursAgo(5), count: 1, actor_count: 1, actors: [luis], event_id: null, post_id: null, i_follow: false },
    { kind: 'moment', key: `moment:${OTHER}:${PAST}`, at: hoursAgo(26), count: 3, actor_count: 1, actors: [ruido], event_id: PAST, post_id: POST, thumb: null },
    { kind: 'crowd', key: `crowd:${PAST}`, at: hoursAgo(50), count: 12, actor_count: 5, actors: [], event_id: PAST, post_id: POST, thumb: null },
  ],
});

const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};

test('the bell counts what is new and the page lists it, then marks it read', async ({ page }) => {
  const backend = await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_activity`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(activity(hoursAgo(12))) }),
  );
  await page.goto('/tabs/events');

  const bell = page.getByRole('button', { name: /^Actividad/ });
  await expect(bell).toHaveAccessibleName('Actividad: 3 novedades');
  await expect(page.getByTestId('activity-unread')).toHaveText('3');
  await shot(page, 'actividad-campana');
  await bell.click();

  await expect(page).toHaveURL(/\/actividad$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Actividad' })).toBeVisible();
  const fresh = page.locator('section', { has: page.getByRole('heading', { name: 'Nuevo' }) });
  await expect(fresh.getByRole('listitem')).toHaveCount(3);
  await expect(fresh).toContainText('Ruido y Luis van a Morat');
  await expect(fresh).toContainText('A Luis y 2 más les ha gustado tu momento de Rels B');
  await expect(fresh).toContainText('Luis ha empezado a seguirte');
  const earlier = page.locator('section', { has: page.getByRole('heading', { name: 'Antes' }) });
  await expect(earlier).toContainText('Ruido ha subido 3 momentos de Rels B');
  await expect(earlier).toContainText('12 momentos nuevos de Rels B');
  await shot(page, 'actividad-lista');

  // Following back from the row: one write to follows, and the button says so.
  await fresh.getByRole('button', { name: 'Seguir también' }).click();
  await expect(fresh.getByRole('button', { name: 'Amigos' })).toBeVisible();
  expect(backend.calls.some(call => call.method === 'POST' && call.path.startsWith('/rest/v1/follows'))).toBe(true);

  // Having looked at it marks it read.
  await expect.poll(() => backend.calls.filter(call => call.path.startsWith('/rest/v1/rpc/mark_activity_seen')).length).toBe(1);

  // «Yo también» on a plan: your own «Voy», and the row says so.
  await fresh.getByRole('button', { name: 'Yo también' }).click();
  await expect(fresh).toContainText('Ruido y Luis también van a Morat');
  await expect(fresh.getByText('Vas', { exact: true })).toBeVisible();
  await expect(fresh.getByRole('button', { name: 'Yo también' })).toHaveCount(0);
  const mark = backend.calls.find(call => call.method === 'POST' && call.path.startsWith('/rest/v1/event_attendance'));
  expect(mark?.body).toContain('"status":"going"');
  expect(mark?.body).toContain(EVENT);
  await shot(page, 'actividad-yo-tambien');

  // A row leads to its concert.
  await fresh.getByRole('button', { name: /también van a Morat/ }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${EVENT}$`));
});

test('nothing yet: the page says what will show up and where to find people', async ({ page }) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_activity`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ seen_at: null, items: [], events: [] }) }),
  );
  await page.goto('/actividad');
  await expect(page.getByText('Aquí verás quién te sigue')).toBeVisible();
  await shot(page, 'actividad-vacia');
  await page.getByRole('button', { name: 'Buscar gente' }).click();
  await expect(page).toHaveURL(/\/amigos$/);
});

test('before the database knows the function, the bell has no marker and the page is empty', async ({ page }) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_activity`, route =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.get_activity(p_limit) in the schema cache' }),
    }),
  );
  await page.goto('/tabs/events');
  await expect(page.getByRole('button', { name: 'Actividad', exact: true })).toBeVisible();
  await expect(page.getByTestId('activity-unread')).toHaveCount(0);
  await page.goto('/actividad');
  await expect(page.getByText('Aquí verás quién te sigue')).toBeVisible();
});

test('signed out there is no bell', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('live_space.onboarding_seen', '1'));
  await page.goto('/tabs/events');
  await expect(page.getByRole('button', { name: 'Buscar' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Actividad/ })).toHaveCount(0);
});
