import { expect, test, type Page, type Route } from '@playwright/test';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// Social proof inside the pages: «Van Ana y 2 amigos más» on a concert
// («Fueron…» once it is over), «La siguen…» / «Le siguen…» on a venue and an
// artist, «Le gusta a…» on a moment, and /amigos. Who may be seen (their «Tus
// planes» setting, blocks, private profiles) is decided by the database
// (supabase/tests/social_proof.sql); here the app shows what it is given,
// asks once per page, and asks for nothing social without a session.

const EVENT = '30000000-0000-4000-8000-000000000001';
const VENUE = '50000000-0000-4000-8000-000000000001';
const VENUE_SUBJECT = '51000000-0000-4000-8000-000000000001';
const ARTIST = '60000000-0000-4000-8000-000000000001';
const ARTIST_SUBJECT = '61000000-0000-4000-8000-000000000001';
const LUCIA = 'c0000000-0000-4000-8000-00000000000c';
const MARTA = 'd0000000-0000-4000-8000-00000000000d';

const SOCIAL_RPCS = ['friends_going', 'subject_social', 'post_friend_likes', 'get_amigos_page', 'people_suggestions', 'event_friends'];

const days = (offset: number) => {
  const date = new Date(Date.now() + offset * 24 * 60 * 60 * 1000);
  date.setUTCHours(20, 0, 0, 0);
  return date.toISOString();
};

const eventCard = (id: string, name: string, startsAt: string) => ({
  id,
  venue_place_id: VENUE,
  name,
  starts_at: startsAt,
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
  venue_place: { id: VENUE, name: 'Sala X', city: 'Madrid' },
  event_artists: [],
});

const friend = (id: string, name: string, username: string, followsMe = false) => ({
  id,
  subject_id: `subject-${id}`,
  display_name: name,
  username,
  avatar_url: null,
  follows_me: followsMe,
});

const FRIENDS = [friend(OTHER, 'Ruido', 'ruido', true), friend(LUCIA, 'Lucía Gómez', 'lucia'), friend(MARTA, 'Marta', 'marta')];

const json = (route: Route, body: unknown) => {
  const wantsObject = (route.request().headers()['accept'] || '').includes('vnd.pgrst.object');
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(wantsObject && Array.isArray(body) ? body[0] ?? null : body) });
};

/** Every Supabase request of the page, and answers for the ones named. */
const backend = async (page: Page, answers: Record<string, unknown>) => {
  const calls: { path: string; method: string; body: string | null }[] = [];
  await page.route(`${supabaseUrl}/**`, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/rest/v1/', '');
    calls.push({ path, method: request.method(), body: request.postData() });
    if (request.method() === 'GET' || path.startsWith('rpc/')) {
      if (path in answers) return json(route, answers[path]);
    }
    return route.fallback();
  });
  return {
    calls,
    rpc: (name: string) => calls.filter(call => call.path === `rpc/${name}`),
    social: () => calls.filter(call => SOCIAL_RPCS.some(name => call.path === `rpc/${name}`)),
  };
};

const eventPage = (friends: unknown[], attendance: string | null = null) => ({
  setlist: [],
  schedule: null,
  can_manage: false,
  my_save: false,
  my_attendance: attendance,
  moment_count: 0,
  friends,
});

test('a concert says which friends are going, lists them on a tap, and asks once', async ({ page }) => {
  await signInWithFakeBackend(page);
  const api = await backend(page, {
    events: [eventCard(EVENT, 'Banda Ejemplo', days(7))],
    'rpc/get_event_page': eventPage(FRIENDS.map(person => ({ ...person, status: 'going' }))),
  });
  await page.goto(`/event/${EVENT}`);

  const proof = page.getByRole('button', { name: 'Van Ruido y 2 amigos más' });
  await expect(proof).toBeVisible();
  // It came with the page: no friends_going call of its own.
  expect(api.rpc('friends_going')).toHaveLength(0);
  expect(api.rpc('get_event_page')).toHaveLength(1);

  await proof.click();
  const sheet = page.getByRole('dialog', { name: 'Amigos que van' });
  await expect(sheet.getByText('Lucía Gómez')).toBeVisible();
  await expect(sheet.getByText('@marta')).toBeVisible();
  // Ruido follows back; the rest are people you follow.
  await expect(sheet.getByRole('button', { name: 'Amigos' })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('button', { name: 'Siguiendo' })).toHaveCount(2);

  // Unfollowing from the list writes the follow and keeps the row.
  await sheet.getByRole('button', { name: 'Siguiendo' }).first().click();
  await expect(sheet.getByRole('button', { name: 'Seguir', exact: true })).toBeVisible();
  expect(api.calls.some(call => call.path === 'follows' && call.method === 'DELETE')).toBe(true);
  await expect(sheet.getByText('Lucía Gómez')).toBeVisible();
});

test('a concert that is over says who went', async ({ page }) => {
  await signInWithFakeBackend(page);
  await backend(page, {
    events: [eventCard(EVENT, 'Banda Ejemplo', days(-3))],
    'rpc/get_event_page': eventPage(FRIENDS.slice(0, 2).map(person => ({ ...person, status: 'attended' })), 'attended'),
  });
  await page.goto(`/event/${EVENT}`);
  const proof = page.getByRole('button', { name: 'Fueron Ruido y Lucía' });
  await expect(proof).toBeVisible();
  await proof.click();
  await expect(page.getByRole('dialog', { name: 'Amigos que fueron' })).toBeVisible();
});

test('a concert shows no friends row when the database returns nobody (blocked, «Tus planes» off)', async ({ page }) => {
  await signInWithFakeBackend(page);
  await backend(page, {
    events: [eventCard(EVENT, 'Banda Ejemplo', days(7))],
    'rpc/get_event_page': eventPage([]),
    'rpc/event_going_counts': [{ event_id: EVENT, going: 12 }],
  });
  await page.goto(`/event/${EVENT}`);
  // The page is up (the anonymous count shows) and there is no friends row.
  await expect(page.getByText('12 van')).toBeVisible();
  await expect(page.locator('[data-friends-proof]')).toHaveCount(0);
});

test('signed out, a concert and a venue ask for nothing social', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('live_space.onboarding_seen', '1'));
  const api = await backend(page, {
    events: [eventCard(EVENT, 'Banda Ejemplo', days(7))],
    'rpc/get_event_page': { ...eventPage([]), my_save: null },
    v_subject_venues: [{ venue_place_id: VENUE, subject_id: VENUE_SUBJECT, name: 'Sala X', city: 'Madrid', address: null, venue_type: 'music_venue', latitude: null, longitude: null, website_url: null, photos: [], cover_image_url: null, cover_credit: null }],
    v_post_cards: [],
  });
  await page.goto(`/event/${EVENT}`);
  await expect(page.getByRole('heading', { name: 'Banda Ejemplo' })).toBeVisible();
  await expect(page.locator('[data-friends-proof]')).toHaveCount(0);

  await page.goto(`/tabs/venue/${VENUE}`);
  await expect(page.getByRole('heading', { name: 'Sala X' })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('[data-friends-proof]')).toHaveCount(0);
  expect(api.social()).toHaveLength(0);
  expect(api.calls.filter(call => call.path === 'follows')).toHaveLength(0);
});

test('a venue says which friends follow it, with its real follower count, in one request', async ({ page }) => {
  await signInWithFakeBackend(page);
  const api = await backend(page, {
    v_subject_venues: [{ venue_place_id: VENUE, subject_id: VENUE_SUBJECT, name: 'Sala X', city: 'Madrid', address: null, venue_type: 'music_venue', latitude: null, longitude: null, website_url: null, photos: [], cover_image_url: null, cover_credit: null }],
    v_post_cards: [],
    'rpc/subject_social': { followers: 48, i_follow: true, friends: FRIENDS.slice(0, 2) },
  });
  await page.goto(`/tabs/venue/${VENUE}`);

  await expect(page.getByRole('button', { name: 'La siguen Ruido y Lucía' })).toBeVisible();
  await expect(page.getByText('48 seguidores')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Siguiendo', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(api.rpc('subject_social')).toHaveLength(1);
  expect(JSON.parse(api.rpc('subject_social')[0].body || '{}')).toEqual({ p_subject_id: VENUE_SUBJECT });
  // The count and «Siguiendo» came with it: no read of follows.
  expect(api.calls.filter(call => call.path === 'follows')).toHaveLength(0);

  await page.getByRole('button', { name: 'La siguen Ruido y Lucía' }).click();
  await expect(page.getByRole('dialog', { name: 'Amigos que la siguen' }).getByText('@lucia')).toBeVisible();
});

test('an artist says which friends follow them', async ({ page }) => {
  await signInWithFakeBackend(page);
  const api = await backend(page, {
    v_subject_artists: [{ artist_id: ARTIST, subject_id: ARTIST_SUBJECT, name: 'Banda Ejemplo', artist_type: 'band', city: 'Madrid', bio: null, avatar_url: null, avatar_credit: null, genres: [], external_links: {}, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z' }],
    'rpc/subject_social': { followers: 12, i_follow: false, friends: FRIENDS },
  });
  await page.goto(`/tabs/artist/${ARTIST}`);
  const proof = page.getByRole('button', { name: 'Le siguen Ruido y 2 amigos más' });
  await expect(proof).toBeVisible();
  expect(api.rpc('subject_social')).toHaveLength(1);
  await proof.click();
  await expect(page.getByRole('dialog', { name: 'Amigos que le siguen' }).getByText('@marta')).toBeVisible();
});

// --- Moments ---------------------------------------------------------------

const moment = (n: number, caption: string, likes: number) => ({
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
  like_count: likes,
  liked_by_me: false,
  profiles: { id: OTHER, username: 'ruido', display_name: 'Ruido', avatar_url: null },
  events: { id: EVENT, name: 'Frisbi en Sala X', starts_at: '2026-11-12T20:00:00Z', venue_place: { id: VENUE, name: 'Sala X' } },
});

const profilePage = (moments: unknown[]) => ({
  profile: { id: OTHER, subject_id: `subject-${OTHER}`, username: 'ruido', display_name: 'Ruido', avatar_url: null, bio: null, primary_city: 'Madrid', external_links: {}, app_role: 'user', plans_visibility: 'amigos', created_at: '2026-11-10T20:40:18Z', updated_at: '2026-11-24T16:26:09Z' },
  relation: { i_follow: true, follows_me: false },
  moments,
  events: [eventCard(EVENT, 'Frisbi en Sala X', '2026-11-12T20:00:00Z')],
  plans: [],
  stats: { followers: 4, photos: 2, likes: 4, concerts: 1 },
});

test('a moment friends liked is marked in the grid and says who in the viewer, with one request', async ({ page }) => {
  await signInWithFakeBackend(page);
  const liked = moment(1, 'Desde la valla', 4);
  const api = await backend(page, {
    'rpc/get_profile_page': profilePage([liked, moment(2, 'El bis', 0)]),
    'rpc/post_friend_likes': [
      { post_id: liked.id, friend_count: 3, friends: [{ id: LUCIA, display_name: 'Lucía Gómez', username: 'lucia', avatar_url: null }, { id: MARTA, display_name: 'Marta', username: 'marta', avatar_url: null }] },
    ],
  });
  await page.goto(`/profile/${OTHER}`);

  const tile = page.getByRole('button', { name: /Desde la valla/ });
  await expect(tile.locator('[data-friend-liked]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'El bis' }).locator('[data-friend-liked]')).toHaveCount(0);
  // Only the moment somebody liked was asked about.
  expect(api.rpc('post_friend_likes')).toHaveLength(1);
  expect(JSON.parse(api.rpc('post_friend_likes')[0].body || '{}')).toEqual({ p_post_ids: [liked.id] });

  await tile.click();
  const viewer = page.getByRole('dialog', { name: 'Momento' });
  await expect(viewer.locator('[data-moment-card]:not([inert]) [data-friend-likes]')).toContainText('Les gusta a Lucía y 2 amigos más');
  // The viewer reuses the answer.
  expect(api.rpc('post_friend_likes')).toHaveLength(1);
});

test('moments nobody else liked ask for nothing', async ({ page }) => {
  await signInWithFakeBackend(page);
  const api = await backend(page, { 'rpc/get_profile_page': profilePage([moment(1, 'Desde la valla', 0), moment(2, 'El bis', 0)]) });
  await page.goto(`/profile/${OTHER}`);
  await page.getByRole('button', { name: 'El bis' }).click();
  await expect(page.getByRole('dialog', { name: 'Momento' })).toBeVisible();
  await expect(page.locator('[data-friend-likes]')).toHaveCount(0);
  expect(api.rpc('post_friend_likes')).toHaveLength(0);
});

// --- /amigos ---------------------------------------------------------------

const going = (eventId: string, startsAt: string, people: typeof FRIENDS) =>
  people.map(person => ({ event_id: eventId, starts_at: startsAt, friend_id: person.id, display_name: person.display_name, username: person.username, avatar_url: null }));

test('/amigos: where you coincide, plans by date, people you may know, all in one request', async ({ page }) => {
  await signInWithFakeBackend(page);
  const tonight = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const api = await backend(page, {
    'rpc/get_amigos_page': {
      people: FRIENDS.map(person => ({ ...person, i_follow: true })),
      going: [...going('e-hoy', tonight, [FRIENDS[0]]), ...going('e-lejos', days(40), FRIENDS)],
      my_going: ['e-hoy'],
      events: [eventCard('e-hoy', 'Lobo', tonight), eventCard('e-lejos', 'Frisbi', days(40))],
      suggestions: [
        { profile_id: 'f1000000-0000-4000-8000-000000000001', subject_id: 'subject-pablo', display_name: 'Pablo Ruiz', username: 'pablo', avatar_url: null, follows_me: true, mutual: 2, shared_events: 0 },
      ],
    },
  });
  await page.goto('/amigos');

  // Where several meet: three friends at one, a friend and you at the other.
  const together = page.getByRole('region', { name: 'Donde coincidís' });
  await expect(together.getByRole('button', { name: 'Van Ruido y 2 amigos más' })).toBeVisible();
  await expect(together.getByRole('button', { name: 'Va Ruido, y tú' })).toBeVisible();

  // The agenda, by when.
  const plans = page.getByRole('region', { name: 'A qué van' });
  await expect(plans.getByRole('heading', { name: /Hoy/ })).toBeVisible();
  await expect(plans.getByRole('heading', { name: /Más adelante/ })).toBeVisible();
  const today = plans.locator('[data-amigos-plan="e-hoy"]');
  await expect(today.getByText('Va Ruido')).toBeVisible();
  await expect(today.getByText('Tú también')).toBeVisible();
  await expect(plans.locator('[data-amigos-plan="e-lejos"]').getByText('Van Ruido y 2 amigos más')).toBeVisible();

  // Someone you may know, with why, and following them right there.
  const suggested = page.getByRole('region', { name: 'Quizá conozcas' });
  await expect(suggested.getByText('Te sigue · Le siguen 2 amigos')).toBeVisible();
  await suggested.getByRole('button', { name: 'Seguir también' }).click();
  await expect(suggested.getByRole('button', { name: 'Amigos', exact: true })).toBeVisible();
  expect(api.calls.some(call => call.path === 'follows' && call.method === 'POST' && (call.body || '').includes('subject-pablo'))).toBe(true);

  await expect(page.getByRole('region', { name: /Sigues/ }).getByText('@lucia')).toBeVisible();

  // One request for the page; nothing else social.
  expect(api.rpc('get_amigos_page')).toHaveLength(1);
  expect(api.rpc('friends_going')).toHaveLength(0);
  expect(api.calls.filter(call => call.path === 'follows' && call.method === 'GET')).toHaveLength(0);

  // The faces of a plan list who goes.
  await today.getByRole('button', { name: 'Va Ruido' }).click();
  await expect(page.getByRole('dialog', { name: 'Amigos que van' }).getByText('@ruido')).toBeVisible();
});

test('/amigos: searching people uses the ranked search, people only', async ({ page }) => {
  await signInWithFakeBackend(page);
  const api = await backend(page, {
    'rpc/get_amigos_page': { people: [], going: [], my_going: [], events: [], suggestions: [] },
    'rpc/search_all': [{ kind: 'profile', id: LUCIA, title: 'Lucía Gómez', subtitle: 'lucia', city: 'Madrid', image_url: null, starts_at: null, upcoming: null, score: 100 }],
    subjects: [{ id: `subject-${LUCIA}`, profile_id: LUCIA }],
  });
  await page.goto('/amigos');
  await page.getByRole('searchbox', { name: 'Buscar personas' }).fill('@luc');
  await expect(page.getByText('Lucía Gómez')).toBeVisible();
  expect(JSON.parse(api.rpc('search_all').at(-1)?.body || '{}')).toMatchObject({ p_query: 'luc', p_kinds: ['profile'] });
  await page.getByRole('button', { name: 'Seguir', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Siguiendo' })).toBeVisible();
});

test('/amigos with nobody yet invites: share your profile', async ({ page }) => {
  await signInWithFakeBackend(page);
  await backend(page, { 'rpc/get_amigos_page': { people: [], going: [], my_going: [], events: [], suggestions: [] } });
  await page.goto('/amigos');
  await expect(page.getByRole('heading', { name: 'Trae a tu gente' })).toBeVisible();
  await page.getByRole('button', { name: 'Invitar amigos' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
