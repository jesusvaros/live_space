import { expect, test } from '@playwright/test';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// On someone's profile: «Vais a coincidir en…» and «Habéis coincidido en N
// conciertos», from shared_concerts(). One concert opens it; several open
// the list. Nothing in common, or no such function yet: nothing is shown.

test.use({ viewport: { width: 390, height: 844 } });

const day = 86400_000;
const card = (id: string, artist: string, offsetDays: number, venue = 'La Riviera') => ({
  id,
  venue_place_id: 'v1',
  name: `${artist} en ${venue}`,
  starts_at: new Date(Date.now() + offsetDays * day).toISOString(),
  ends_at: null,
  city: 'Madrid',
  status: 'published',
  image_url: null,
  poster_thumb_url: null,
  poster_url: null,
  venue_place: { id: 'v1', name: venue, city: 'Madrid' },
  event_artists: [{ billing_order: 1, is_headliner: true, artist: { id: `a-${id}`, name: artist, image_url: null } }],
});

const NEXT = '30000000-0000-4000-8000-000000000001';
const shared = [
  card('30000000-0000-4000-8000-000000000004', 'Vetusta Morla', -90, 'WiZink Center'),
  card('30000000-0000-4000-8000-000000000003', 'Rels B', -30),
  card('30000000-0000-4000-8000-000000000002', 'Frisbi', -7, 'Sala X'),
  card(NEXT, 'Morat', 3),
];

const profilePage = {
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
  relation: { i_follow: true, follows_me: true },
  moments: [],
  events: [],
  plans: [],
  stats: { followers: 4, photos: 0, likes: 0, concerts: 3 },
};

const open = async (page: import('@playwright/test').Page, answer: { status: number; body: unknown }) => {
  await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_profile_page`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(profilePage) }),
  );
  await page.route(`${supabaseUrl}/rest/v1/rpc/shared_concerts`, route =>
    route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) }),
  );
  await page.goto(`/profile/${OTHER}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Ruido' })).toBeVisible();
};

test('a profile says where you coincided and where you will', async ({ page }) => {
  await open(page, { status: 200, body: shared });
  const common = page.getByRole('region', { name: 'Conciertos en común' });
  await expect(common.getByRole('button', { name: /Vais a coincidir en Morat/ })).toBeVisible();
  const past = common.getByRole('button', { name: /Habéis coincidido en 3 conciertos/ });
  await expect(past).toContainText('Frisbi, Rels B y 1 más');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/coincidencias-perfil.png` });

  // Several: the list, most recent first.
  await past.click();
  const sheet = page.getByRole('dialog', { name: 'Habéis coincidido' });
  await expect(sheet.getByRole('button', { name: /·/ })).toHaveText([/Frisbi.*Sala X/, /Rels B.*La Riviera/, /Vetusta Morla.*WiZink Center/]);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/coincidencias-lista.png` });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // One: straight to the concert.
  await common.getByRole('button', { name: /Vais a coincidir en Morat/ }).click();
  await expect(page).toHaveURL(new RegExp(`/event/${NEXT}$`));
});

test('nothing in common shows nothing', async ({ page }) => {
  await open(page, { status: 200, body: [] });
  await expect(page.getByText('Primera fila siempre')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Conciertos en común' })).toHaveCount(0);
});

test('a database without the function shows nothing and no error', async ({ page }) => {
  await open(page, { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.shared_concerts(p_profile_id) in the schema cache' } });
  await expect(page.getByText('Primera fila siempre')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Conciertos en común' })).toHaveCount(0);
  await expect(page.getByText('Perfil no encontrado.')).toHaveCount(0);
});
