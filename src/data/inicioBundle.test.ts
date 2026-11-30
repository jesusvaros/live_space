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

// The same concert as PostgREST returns it for the list select and as
// public.event_cards_json() builds it (verified against the live schema).
const eventRow = (id: string, startsAt = '2026-12-01T19:00:00+00:00') => ({
  id,
  venue_place_id: 'v1',
  name: 'BANDOLERO - JAZZ X PALOS',
  starts_at: startsAt,
  ends_at: null,
  city: 'Madrid',
  address: null,
  latitude: null,
  longitude: null,
  genres: ['Pop'],
  is_free: false,
  price_tiers: [],
  ticket_url: null,
  status: 'published',
  created_by: null,
  created_at: '2026-11-12T12:49:34.071179+00:00',
  image_url: 'https://example.com/original.webp',
  poster_thumb_url: 'https://cdn.example.com/w320.webp',
  poster_url: 'https://cdn.example.com/w800.webp',
  share_tag: 'LSCAF30G',
  festival_id: null,
  venue_place: { id: 'v1', city: 'Madrid', name: 'Café Central', address: 'Plaza del Ángel 10', latitude: 40.41, longitude: -3.7, image_url: null },
  event_artists: [
    { artist: { id: 'a2', name: 'Telonero', genres: [], image_url: null }, is_headliner: false, billing_order: 1 },
    { artist: { id: 'a1', name: 'Bandolero', genres: ['Pop'], image_url: 'https://cdn.example.com/a1.jpg' }, is_headliner: true, billing_order: 0 },
  ],
});

const load = async () => {
  vi.resetModules();
  return import('./eventQueries');
};

beforeEach(() => {
  mocks.requests.length = 0;
  mocks.rpc.mockReset();
  for (const key of Object.keys(mocks.rows)) delete mocks.rows[key];
});

describe('list select', () => {
  it('leaves out what lists never show; one concert by id keeps everything', async () => {
    const { eventCardSelectFor } = await load();
    const list = eventCardSelectFor({});
    for (const column of ['description', 'source_url', 'updated_at', 'timezone', 'room']) {
      expect(list).not.toMatch(new RegExp(`\\b${column}\\b`));
    }
    // «Nuevo» in «Lo que sigues» reads created_at; the poster columns stay.
    for (const column of ['created_at', 'status', 'poster_thumb_url', 'poster_url', 'image_url', 'venue_place', 'event_artists']) {
      expect(list).toContain(column);
    }
    expect(eventCardSelectFor({ artistId: 'a1' })).not.toContain('description');
    expect(eventCardSelectFor({ bounds: { minLat: 0, maxLat: 1, minLng: 0, maxLng: 1 } })).not.toContain('description');
    const detail = eventCardSelectFor({ eventId: 'e1' });
    for (const column of ['description', 'source_url', 'timezone', 'room']) expect(detail).toContain(column);
  });

  it('a list request sends the slim select', async () => {
    const { fetchEventCards } = await load();
    mocks.rows.events = () => [eventRow('e1')];
    await fetchEventCards({ startIso: '2026-12-01T00:00:00Z', endIso: '2026-12-31T00:00:00Z', city: 'Madrid' });
    const select = mocks.requests[0].ops.find(([name]) => name === 'select')?.[1][0] as string;
    expect(select).not.toContain('description');
  });
});

describe('mapInicioPublic', () => {
  it('maps the RPC concerts exactly as mapEventCard maps the PostgREST rows', async () => {
    const { mapEventCard, mapInicioPublic } = await load();
    const bundle = mapInicioPublic({
      cities: [
        { city: 'Sevilla', event_count: 3, latitude: 37.3, longitude: -5.9 },
        { city: 'Madrid', event_count: 196, latitude: '40.4', longitude: '-3.7' },
      ],
      events: [eventRow('e1')],
      festivals: [{ festival_id: 'f1', subject_id: 's1', name: 'Fest', starts_on: '2026-12-01', ends_on: '2026-12-02', city: 'Madrid', set_count: 2 }],
    });
    expect(bundle.events).toEqual([mapEventCard(eventRow('e1'))]);
    const card = bundle.events[0];
    // Headliner first; the concert's own poster, never a fan photo.
    expect(card.event_artists?.map(entry => entry.artist?.name)).toEqual(['Bandolero', 'Telonero']);
    expect(card.cover_image_url).toBe('https://cdn.example.com/w800.webp');
    // What the slim card does not carry comes out empty, not broken.
    expect(card.description).toBeNull();
    expect(card.event_url).toBeNull();
    expect(card.room).toBeNull();
    expect(bundle.cities.map(city => city.name)).toEqual(['Madrid', 'Sevilla']);
    expect(bundle.cities[0].latitude).toBe(40.4);
    expect(bundle.festivals[0]).toMatchObject({ id: 'f1', subjectId: 's1', name: 'Fest', setCount: 2, coverImageUrl: null });
  });

  it('tolerates an empty or partial answer', async () => {
    const { mapInicioPublic, mapInicioPersonal } = await load();
    expect(mapInicioPublic(null)).toEqual({ cities: [], events: [], festivals: [] });
    expect(mapInicioPersonal({ events: null })).toMatchObject({ attendance: [], saves: [], follows: [], events: [] });
  });
});

describe('fetchInicioPersonal', () => {
  const personalJson = {
    attendance: [
      { event_id: 'e1', status: 'going', created_at: '2026-11-20T00:00:00Z' },
      { event_id: 'e2', status: 'attended', created_at: '2026-11-10T00:00:00Z' },
    ],
    saves: ['e3'],
    follows: ['s-artist', 's-person'],
    artists: [{ subject_id: 's-artist', id: 'a1', name: 'Bandolero', city: 'Madrid', avatar_url: null }],
    venues: [],
    festivals: [],
    people: [{ subject_id: 's-person', id: 'p1', username: 'ana', display_name: 'Ana López', avatar_url: null }],
    friends_going: [{ event_id: 'e4', starts_at: '2026-12-05T20:00:00+00:00', friend_id: 'p1', display_name: 'Ana López', username: 'ana', avatar_url: null }],
    post_event_ids: ['e2'],
    followed_event_ids: ['e1'],
    events: [eventRow('e1'), eventRow('e4', '2026-12-05T20:00:00+00:00')],
  };

  it('one request for every section, shared by callers asking at once', async () => {
    const { fetchInicioPersonal } = await load();
    mocks.rpc.mockResolvedValue({ data: personalJson, error: null });
    const options = { userId: 'u1', startIso: '2026-12-01T00:00:00Z', endIso: '2026-12-31T00:00:00Z' };
    const [first, second] = await Promise.all([fetchInicioPersonal(options), fetchInicioPersonal(options)]);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('get_inicio_personal', { p_from: options.startIso, p_to: options.endIso });
    expect(mocks.requests).toHaveLength(0);
    expect(second).toBe(first);
    expect(first.people).toEqual([{ id: 'p1', subjectId: 's-person', name: 'Ana López', username: 'ana', avatarUrl: null }]);
    expect(first.friendsGoing[0]).toMatchObject({ eventId: 'e4', friendId: 'p1', name: 'Ana López' });
    expect(first.entities).toEqual([
      { subjectId: 's-artist', kind: 'artist', id: 'a1', name: 'Bandolero', imageUrl: null, city: 'Madrid' },
    ]);
    expect(first.events.map(event => event.id)).toEqual(['e1', 'e4']);
  });

  it('before the function is deployed: one card request for the union of every id', async () => {
    const { fetchInicioPersonal } = await load();
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'friends_going'
        ? { data: personalJson.friends_going, error: null }
        : { data: null, error: { code: 'PGRST202', message: 'missing' } },
    );
    mocks.rows.subjects = request =>
      request.ops.some(([name]) => name === 'maybeSingle')
        ? { id: 's-me' }
        : [{ id: 's-person', profile: { id: 'p1', username: 'ana', display_name: 'Ana López', avatar_url: null } }];
    mocks.rows.event_attendance = () => personalJson.attendance;
    mocks.rows.event_saves = () => [{ event_id: 'e3' }, { event_id: 'e1' }];
    mocks.rows.posts = () => [{ event_id: 'e2' }, { event_id: 'e2' }, { event_id: null }];
    mocks.rows.follows = () => [{ target_subject_id: 's-person' }];
    mocks.rows.events = request => {
      const ids = (request.ops.find(([name, args]) => name === 'in' && args[0] === 'id')?.[1][1] as string[]) || [];
      return ids.map(id => eventRow(id));
    };

    const personal = await fetchInicioPersonal({ userId: 'u1', startIso: '2026-12-01T00:00:00Z', endIso: '2026-12-31T00:00:00Z' });

    const eventRequests = mocks.requests.filter(request => request.table === 'events');
    expect(eventRequests).toHaveLength(1);
    const ids = eventRequests[0].ops.find(([name, args]) => name === 'in' && args[0] === 'id')?.[1][1] as string[];
    expect([...ids].sort()).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(personal.follows).toEqual(['s-person']);
    expect(personal.people.map(person => person.name)).toEqual(['Ana López']);
    expect(personal.postEventIds).toEqual(['e2']);
    expect(personal.events).toHaveLength(4);
  });
});
