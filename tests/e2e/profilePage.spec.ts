import { expect, test } from '@playwright/test';
import { OTHER, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// Someone's profile opens with one request (get_profile_page): their name,
// their moments and those concerts, without the chain of separate reads.

const EVENT = '30000000-0000-4000-8000-000000000001';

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
  relation: { i_follow: false, follows_me: true },
  moments: [
    {
      id: '40000000-0000-4000-8000-000000000001',
      user_id: OTHER,
      event_id: EVENT,
      media_url: 'https://cdn.example.test/m1.jpg',
      media_type: 'image',
      thumbnail_url: 'https://cdn.example.test/m1-thumb.jpg',
      caption: 'Desde la valla',
      created_at: '2026-11-12T22:32:01Z',
      captured_at: '2026-11-12T22:30:00Z',
      profiles: { id: OTHER, username: 'ruido', display_name: 'Ruido', avatar_url: null },
      events: { id: EVENT, name: 'Frisbi en Sala X', starts_at: '2026-11-12T20:00:00Z' },
    },
  ],
  events: [
    {
      id: EVENT,
      venue_place_id: null,
      name: 'Frisbi en Sala X',
      starts_at: '2026-11-12T20:00:00Z',
      ends_at: null,
      city: 'Madrid',
      status: 'published',
      image_url: null,
      poster_thumb_url: null,
      poster_url: null,
      venue_place: null,
      event_artists: [],
    },
  ],
  plans: [],
  stats: { followers: 4, photos: 1, likes: 0, concerts: 1 },
};

test('a profile never opened shows its header and moments from one request', async ({ page }) => {
  const backend = await signInWithFakeBackend(page);
  const asked: (string | null)[] = [];
  await page.route(`${supabaseUrl}/rest/v1/rpc/get_profile_page`, route => {
    asked.push(route.request().postData());
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pagePayload) });
  });
  await page.goto(`/profile/${OTHER}`);

  await expect(page.getByRole('heading', { level: 1, name: 'Ruido' })).toBeVisible();
  await expect(page.getByText('Te sigue')).toBeVisible();
  await expect(page.getByText('Primera fila siempre')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desde la valla' })).toBeVisible();
  await expect(page.getByRole('term').filter({ hasText: 'seguidores' })).toHaveCount(1);

  // Once: the account settling does not load it again.
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain(OTHER);
  // None of the separate reads it replaces.
  const separate = backend.calls.filter(call =>
    /^\/rest\/v1\/(v_post_cards|follows)\b/.test(call.path)
    || call.path.startsWith('/rest/v1/rpc/get_profile_photo_stats')
    || (call.path.startsWith('/rest/v1/subjects') && call.path.includes(OTHER)),
  );
  expect(separate).toEqual([]);
});
