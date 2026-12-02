import { beforeEach, describe, expect, it, vi } from 'vitest';

// A fake PostgREST: every builder method chains, awaiting it answers with the
// table's rows. Each request is recorded with the calls made on it.
type Request = { table: string; ops: [string, unknown[]][] };
const mocks = vi.hoisted(() => ({
  requests: [] as { table: string; ops: [string, unknown[]][] }[],
  rpc: vi.fn(),
  rows: {} as Record<string, (request: { table: string; ops: [string, unknown[]][] }) => unknown>,
}));

const from = (table: string) => {
  const request: Request = { table, ops: [] };
  mocks.requests.push(request);
  const builder: any = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
            Promise.resolve({ data: mocks.rows[table]?.(request) ?? [], error: null }).then(resolve, reject);
        }
        return (...args: unknown[]) => {
          request.ops.push([String(prop), args]);
          return builder;
        };
      },
    },
  );
  return builder;
};

vi.mock('../lib/supabase', () => ({ supabase: { from: (table: string) => from(table), rpc: mocks.rpc } }));
vi.mock('../api', () => ({ supabase: { from: (table: string) => from(table), rpc: mocks.rpc } }));

import { fetchProfilePage, mapProfilePage, ProfileNotFoundError } from './profilePage';
import { eventCacheKey, readCache } from './pageCache';

const profileRow = {
  id: 'p1',
  username: 'ana',
  display_name: 'Ana',
  avatar_url: 'https://example.com/a.jpg',
  bio: 'Fotos de conciertos',
  primary_city: 'Madrid',
  external_links: { instagram: 'https://instagram.com/ana' },
  app_role: 'user',
  plans_visibility: 'amigos',
  created_at: '2026-11-10T20:40:18.42486+00:00',
  updated_at: '2026-11-24T16:26:09.936724+00:00',
};

// A v_post_cards row as PostgREST and to_jsonb() both return it.
const momentRow = (id: string, eventId: string) => ({
  id,
  user_id: 'p1',
  event_id: eventId,
  media_url: `https://cdn.example.com/${id}.mp4`,
  media_type: 'video',
  thumbnail_url: `https://cdn.example.com/${id}.jpg`,
  caption: null,
  created_at: '2026-11-12T16:32:01.540955+00:00',
  profiles: { id: 'p1', username: 'ana', display_name: 'Ana', avatar_url: null },
  events: { id: eventId, name: 'Concierto', starts_at: '2026-11-12T20:00:00+00:00' },
});

const eventRow = (id: string) => ({
  id,
  venue_place_id: 'v1',
  name: 'Frisbi',
  starts_at: '2026-12-01T19:00:00+00:00',
  ends_at: null,
  city: 'Madrid',
  status: 'published',
  image_url: 'https://example.com/original.webp',
  poster_thumb_url: 'https://cdn.example.com/w320.webp',
  poster_url: 'https://cdn.example.com/w800.webp',
  venue_place: { id: 'v1', city: 'Madrid', name: 'Sala X', address: null, latitude: null, longitude: null, image_url: null },
  event_artists: [],
});

beforeEach(() => {
  mocks.requests.length = 0;
  mocks.rpc.mockReset();
  mocks.rows = {};
});

describe('mapProfilePage', () => {
  it('maps get_profile_page into what the page shows', () => {
    const page = mapProfilePage({
      profile: { ...profileRow, subject_id: 's1' },
      relation: { i_follow: true, follows_me: false },
      moments: [momentRow('m1', 'e1')],
      events: [eventRow('e1')],
      plans: [eventRow('e2')],
      stats: { followers: 3, photos: '2', likes: 1, concerts: 1 },
    });

    expect(page?.profile).toMatchObject({ id: 'p1', subject_id: 's1', username: 'ana', display_name: 'Ana', role: 'user', bio: 'Fotos de conciertos' });
    expect(page?.relation).toEqual({ iFollow: true, followsMe: false });
    expect(page?.moments.map(moment => moment.id)).toEqual(['m1']);
    expect(page?.events.map(event => event.id)).toEqual(['e1']);
    expect(page?.events[0].venue_place?.name).toBe('Sala X');
    expect(page?.plans?.map(event => event.id)).toEqual(['e2']);
    expect(page?.stats).toEqual({ followers: 3, photos: 2, likes: 1, concerts: 1 });
    // Its concerts open at once from here.
    expect(readCache(eventCacheKey('e1'))).toMatchObject({ id: 'e1' });
  });

  it('has no relation for an anonymous viewer or their own page', () => {
    const page = mapProfilePage({ profile: { ...profileRow, subject_id: 's1' }, relation: null, moments: [], events: [], plans: [], stats: null });
    expect(page?.relation).toEqual({ iFollow: false, followsMe: false });
    expect(page?.plans).toEqual([]);
    expect(page?.stats).toBeNull();
  });

  it('is null when the profile cannot be seen', () => {
    expect(mapProfilePage({ profile: null })).toBeNull();
    expect(mapProfilePage(null)).toBeNull();
  });
});

describe('fetchProfilePage', () => {
  it('reads everything in one request', async () => {
    mocks.rpc.mockResolvedValue({
      data: { profile: { ...profileRow, subject_id: 's1' }, relation: null, moments: [momentRow('m1', 'e1')], events: [eventRow('e1')], plans: [], stats: null },
      error: null,
    });

    const page = await fetchProfilePage('p1', 'me');

    expect(mocks.rpc).toHaveBeenCalledWith('get_profile_page', { p_profile_id: 'p1' });
    expect(mocks.requests).toHaveLength(0);
    expect(page.moments).toHaveLength(1);
  });

  it('says not found when the function hides the profile', async () => {
    mocks.rpc.mockResolvedValue({ data: { profile: null }, error: null });
    await expect(fetchProfilePage('p1', null)).rejects.toBeInstanceOf(ProfileNotFoundError);
  });

  it('falls back to the separate reads, profile and moments side by side', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    mocks.rows = {
      subjects: () => ({ id: 's1', profile: profileRow }),
      v_post_cards: () => [momentRow('m1', 'e1'), momentRow('m2', 'e1')],
      follows: () => [{ follower_subject_id: 'me', target_subject_id: 's1' }],
      events: () => [eventRow('e1')],
    };

    const page = await fetchProfilePage('p1', 'me');

    expect(page.profile).toMatchObject({ id: 'p1', subject_id: 's1' });
    expect(page.relation).toEqual({ iFollow: true, followsMe: false });
    expect(page.moments.map(moment => moment.id)).toEqual(['m1', 'm2']);
    expect(page.events.map(event => event.id)).toEqual(['e1']);
    // Not read by the fallback: the page and the stats row ask on their own.
    expect(page.plans).toBeNull();
    expect(page.stats).toBeNull();
    // The profile and the moments go out together, before the relation and cards.
    expect(mocks.requests.slice(0, 2).map(request => request.table).sort()).toEqual(['subjects', 'v_post_cards']);
    const moments = mocks.requests.find(request => request.table === 'v_post_cards');
    expect(moments?.ops).toContainEqual(['eq', ['user_id', 'p1']]);
    expect(moments?.ops).toContainEqual(['range', [0, 59]]);
    const cards = mocks.requests.find(request => request.table === 'events');
    expect(cards?.ops).toContainEqual(['in', ['id', ['e1']]]);
  });

  it('fallback: no relation request without the viewer subject', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    mocks.rows = {
      subjects: () => ({ id: 's1', profile: profileRow }),
      v_post_cards: () => [],
    };

    const page = await fetchProfilePage('p1', null);

    expect(page.relation).toEqual({ iFollow: false, followsMe: false });
    expect(mocks.requests.map(request => request.table)).not.toContain('follows');
  });

  it('fallback: a hidden profile is not found', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '500', message: 'boom' } });
    mocks.rows = { subjects: () => null, v_post_cards: () => [] };
    await expect(fetchProfilePage('p1', null)).rejects.toBeInstanceOf(ProfileNotFoundError);
  });
});
