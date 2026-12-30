import { describe, expect, it } from 'vitest';
import { buildCandidates, type CandidateInput } from './candidates';
import { decide, resolvePrefs } from './policy';
import { peopleLabel } from './social';
import type { EventInfo, SentRow, SocialData, UserData } from './types';

const TZ = 'Europe/Madrid';
const ana = { id: 'ana', name: 'Ana García' };
const luis = { id: 'luis', name: 'Luis' };
const eva = { id: 'eva', name: 'Eva' };

const ev = (id: string, overrides: Partial<EventInfo> = {}): EventInfo => ({
  id,
  name: `Concierto ${id}`,
  // Saturday 14 Nov 2026, 21:30 in Madrid.
  startsAt: '2026-11-14T20:30:00Z',
  endsAt: null,
  city: 'Madrid',
  venueName: 'La Riviera',
  venuePlaceId: 'venue-riviera',
  festivalId: null,
  artistIds: ['artist-morat'],
  headliner: 'Morat',
  announcedAt: '2026-11-01T10:00:00Z',
  ...overrides,
});

const social = (overrides: Partial<SocialData> = {}): SocialData => ({
  friendsGoing: [],
  newFollowers: [],
  likes: [],
  concertMoments: [],
  goingEventIds: [],
  ...overrides,
});

const user = (data: Partial<SocialData>, overrides: Partial<UserData> = {}): UserData => ({
  profileId: 'me',
  devices: [{ id: 'd1', token: 't1', platform: 'android', timezone: TZ, createdAt: '2026-10-01T00:00:00Z', lastSeenAt: '2026-11-10T00:00:00Z' }],
  prefs: resolvePrefs(null),
  homeCities: [],
  attendance: [],
  uploadedEventIds: new Set(),
  merchOrders: [],
  follows: [],
  suggestedEvents: [],
  suggestedProfiles: [],
  sent: [],
  social: social(data),
  ...overrides,
});

const build = (input: { user: UserData; now: Date; list?: EventInfo[] }) =>
  buildCandidates({
    timezone: TZ,
    events: new Map((input.list ?? []).map(event => [event.id, event])),
    newEvents: [],
    ...input,
  } satisfies CandidateInput);

const sent = (type: string, sentAt: string, keys: string[] = [], status = 'sent'): SentRow => ({
  type,
  dedupeKey: `${type}:${sentAt}`,
  sentAt,
  payload: { status, keys },
});

// Tuesday 10 Nov 2026, 12:00 in Madrid.
const tuesday = new Date('2026-11-10T11:00:00Z');
// Thursday 12 Nov 2026, 18:30 in Madrid.
const thursday = new Date('2026-11-12T17:30:00Z');
const plan = (friend = ana, eventId = 'ev1', at = '2026-11-10T09:00:00Z') => ({ friend, eventId, at, followedAt: '2026-11-01T00:00:00Z' });

describe('friend_going', () => {
  it('one friend, one concert: names both and opens the concert', () => {
    const [notice] = build({ user: user({ friendsGoing: [plan()] }), now: tuesday, list: [ev('ev1')] });
    expect(notice).toMatchObject({
      type: 'friend_going',
      title: 'Ana va a Morat el sábado 14 de noviembre',
      body: 'En La Riviera. ¿Te apuntas?',
      route: '/event/ev1',
      channel: 'conciertos',
      memoryKeys: ['ana:ev1'],
      expiresAt: '2026-11-14T20:30:00Z',
    });
  });

  it('says «también» when you are going too, and «hoy» on the day', () => {
    const [notice] = build({ user: user({ friendsGoing: [plan(), plan(luis)], goingEventIds: ['ev1'] }), now: tuesday, list: [ev('ev1')] });
    expect(notice.title).toBe('Ana y Luis también van a Morat el sábado 14 de noviembre');
    expect(notice.body).toBe('Vais a coincidir en La Riviera.');
    const dayOf = new Date('2026-11-14T11:00:00Z');
    const [today] = build({ user: user({ friendsGoing: [plan(ana, 'ev1', '2026-11-14T09:00:00Z')] }), now: dayOf, list: [ev('ev1')] });
    expect(today.title).toBe('Ana va a Morat hoy');
  });

  it('several concerts go in one notice that opens Actividad', () => {
    const notices = build({
      user: user({ friendsGoing: [plan(), plan(luis, 'ev2'), plan(eva, 'ev2')] }),
      now: tuesday,
      list: [ev('ev1'), ev('ev2', { headliner: 'Rels B', startsAt: '2026-11-20T20:00:00Z' })],
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      title: 'Ana y 2 más tienen planes nuevos',
      body: 'Morat, Rels B. Mira a qué conciertos van.',
      route: '/actividad',
      eventIds: ['ev1', 'ev2'],
    });
  });

  it('ignores old plans, plans from before the follow or the device, past concerts and what was already told', () => {
    const list = [ev('ev1')];
    const none = (data: Partial<SocialData>, overrides: Partial<UserData> = {}, now = tuesday, events = list) =>
      expect(build({ user: user(data, overrides), now, list: events }).filter(notice => notice.type === 'friend_going')).toEqual([]);
    none({ friendsGoing: [plan(ana, 'ev1', '2026-11-07T09:00:00Z')] }); // 3 days ago
    none({ friendsGoing: [{ ...plan(), followedAt: '2026-11-10T10:00:00Z' }] }); // followed after they marked it
    none({ friendsGoing: [plan()] }, { devices: [{ id: 'd', token: 't', platform: 'android', timezone: TZ, createdAt: '2026-11-10T10:30:00Z', lastSeenAt: '2026-11-10T10:30:00Z' }] });
    none({ friendsGoing: [plan()] }, {}, tuesday, [ev('ev1', { startsAt: '2026-11-09T20:00:00Z' })]);
    none({ friendsGoing: [plan(ana, 'gone')] });
    none({ friendsGoing: [plan()] }, { sent: [sent('friend_going', '2026-11-09T10:00:00Z', ['ana:ev1'])] });
    none({ friendsGoing: [plan()] }, { sent: [sent('weekend_plans', '2026-11-05T17:00:00Z', ['ana:ev1'])] });
  });

  it('waits six hours after the last one, then tells only what is new', () => {
    const data = { friendsGoing: [plan(), plan(luis, 'ev1', '2026-11-10T10:30:00Z')] };
    const list = [ev('ev1')];
    const recent = user(data, { sent: [sent('friend_going', '2026-11-10T08:30:00Z', ['ana:ev1'])] });
    expect(build({ user: recent, now: tuesday, list })).toEqual([]);
    const later = new Date('2026-11-10T15:00:00Z');
    const [notice] = build({ user: recent, now: later, list });
    expect(notice.title).toBe('Luis va a Morat el sábado 14 de noviembre');
    // A send that failed for good neither blocks nor counts as told.
    const failed = user(data, { sent: [sent('friend_going', '2026-11-10T10:45:00Z', ['ana:ev1'], 'failed')] });
    expect(build({ user: failed, now: tuesday, list })[0].memoryKeys).toEqual(['ana:ev1', 'luis:ev1']);
  });
});

describe('weekend_plans', () => {
  const saturday = ev('ev1');
  const sunday = ev('ev2', { headliner: 'Rels B', startsAt: '2026-11-15T19:00:00Z' });
  const nextWeek = ev('ev3', { headliner: 'Otro', startsAt: '2026-11-18T19:00:00Z' });
  const old = '2026-11-01T09:00:00Z';

  it('on Thursday sums up who goes where from Friday to Sunday', () => {
    const notices = build({
      user: user({ friendsGoing: [plan(ana, 'ev1', old), plan(luis, 'ev2', old), plan(eva, 'ev3', old)] }),
      now: thursday,
      list: [saturday, sunday, nextWeek],
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      type: 'weekend_plans',
      dedupeKey: 'weekend_plans:2026-11-13',
      title: 'Este finde: Ana y Luis van a conciertos',
      body: 'Morat (sáb), Rels B (dom). Mira si te apuntas.',
      route: '/actividad',
      memoryKeys: ['ana:ev1', 'luis:ev2'],
    });
  });

  it('one concert opens it', () => {
    const [notice] = build({ user: user({ friendsGoing: [plan(ana, 'ev1', old)] }), now: thursday, list: [saturday] });
    expect(notice).toMatchObject({ title: 'Este finde: Ana va a Morat', body: 'El sábado en La Riviera. ¿Te apuntas?', route: '/event/ev1' });
  });

  it('only on Thursday, only with plans, and only in its evening window', () => {
    const data = { friendsGoing: [plan(ana, 'ev1', old)] };
    expect(build({ user: user(data), now: tuesday, list: [saturday] })).toEqual([]);
    expect(build({ user: user({}), now: thursday, list: [saturday] })).toEqual([]);
    const morning = new Date('2026-11-12T10:00:00Z');
    const person = user(data);
    const decisions = decide({ notices: build({ user: person, now: morning, list: [saturday] }), devices: person.devices, prefs: person.prefs, sent: [], timezone: TZ, now: morning });
    expect(decisions).toMatchObject([{ send: false, reason: 'outside_window' }]);
  });
});

describe('new_moments', () => {
  const lastNight = ev('ev1', { startsAt: '2026-11-09T20:30:00Z' });

  it('the morning after, with the friends who uploaded', () => {
    const [notice] = build({ user: user({ concertMoments: [{ eventId: 'ev1', count: 12, friends: [ana, luis] }] }), now: tuesday, list: [lastNight] });
    expect(notice).toMatchObject({
      type: 'new_moments',
      dedupeKey: 'new_moments:ev1',
      title: 'Ya hay 12 momentos de Morat',
      body: 'Ana y Luis han subido los suyos. Míralos.',
      route: '/event/ev1',
      channel: 'momentos',
    });
  });

  it('without friends it points at the public; one moment is singular', () => {
    const [notice] = build({ user: user({ concertMoments: [{ eventId: 'ev1', count: 1, friends: [] }] }), now: tuesday, list: [lastNight] });
    expect(notice).toMatchObject({ title: 'Ya hay un momento de Morat', body: 'Mira lo que grabó el público en La Riviera.' });
  });

  it('not the same night, and not after three nights', () => {
    const data = { concertMoments: [{ eventId: 'ev1', count: 4, friends: [] }] };
    expect(build({ user: user(data), now: new Date('2026-11-09T22:30:00Z'), list: [lastNight] })).toEqual([]);
    expect(build({ user: user(data), now: new Date('2026-11-12T11:00:00Z'), list: [lastNight] })).toHaveLength(1);
    expect(build({ user: user(data), now: new Date('2026-11-13T11:00:00Z'), list: [lastNight] })).toEqual([]);
  });

  it('goes after «¿Grabaste algo?» for the same concert', () => {
    const notices = build({
      user: user({ concertMoments: [{ eventId: 'ev1', count: 4, friends: [] }] }, { attendance: [{ eventId: 'ev1', status: 'going' }] }),
      now: tuesday,
      list: [lastNight],
    });
    expect(notices.map(notice => notice.type)).toEqual(['upload_reminder', 'new_moments']);
  });
});

describe('moment_liked', () => {
  const like = (liker = ana, postId = 'p1', at = '2026-11-10T09:00:00Z') => ({ postId, eventId: 'ev1', liker, at });

  it('one moment: who liked it and the moment', () => {
    const [notice] = build({ user: user({ likes: [like(), like(luis), like(eva)] }), now: tuesday, list: [ev('ev1')] });
    expect(notice).toMatchObject({
      type: 'moment_liked',
      title: 'A Ana y 2 más les ha gustado tu momento de Morat',
      route: '/tabs/post/p1',
      memoryKeys: ['p1:ana', 'p1:luis', 'p1:eva'],
    });
    const [single] = build({ user: user({ likes: [like()] }), now: tuesday, list: [] });
    expect(single.title).toBe('A Ana le ha gustado tu momento');
  });

  it('several moments open Actividad', () => {
    const [notice] = build({ user: user({ likes: [like(), like(ana, 'p2')] }), now: tuesday, list: [ev('ev1')] });
    expect(notice).toMatchObject({ title: 'A Ana le han gustado 2 momentos tuyos', route: '/actividad' });
  });

  it('twelve hours between two, never the same ♥ twice, nothing older than a day', () => {
    const list = [ev('ev1')];
    expect(build({ user: user({ likes: [like(ana, 'p1', '2026-11-09T09:00:00Z')] }), now: tuesday, list })).toEqual([]);
    expect(build({ user: user({ likes: [like()] }, { sent: [sent('moment_liked', '2026-11-10T02:00:00Z')] }), now: tuesday, list })).toEqual([]);
    expect(build({ user: user({ likes: [like()] }, { sent: [sent('moment_liked', '2026-11-09T20:00:00Z', ['p1:ana'])] }), now: tuesday, list })).toEqual([]);
  });
});

describe('new_follower', () => {
  const follower = (person = ana, at = '2026-11-10T09:00:00Z') => ({ person, at });

  it('one opens their profile, several open Actividad', () => {
    const [one] = build({ user: user({ newFollowers: [follower()] }), now: tuesday });
    expect(one).toMatchObject({ type: 'new_follower', title: 'Ana García ha empezado a seguirte', route: '/profile/ana', memoryKeys: ['ana'] });
    const [many] = build({ user: user({ newFollowers: [follower(), follower(luis), follower(eva)] }), now: tuesday });
    expect(many).toMatchObject({ title: 'Ana y 2 más han empezado a seguirte', route: '/actividad' });
  });

  it('not twice, and not who followed before the device existed', () => {
    expect(build({ user: user({ newFollowers: [follower()] }, { sent: [sent('new_follower', '2026-11-09T12:00:00Z', ['ana'])] }), now: tuesday })).toEqual([]);
    expect(build({ user: user({ newFollowers: [follower(ana, '2026-11-07T09:00:00Z')] }), now: tuesday })).toEqual([]);
  });
});

describe('switches and order', () => {
  const everything = user({
    friendsGoing: [plan()],
    newFollowers: [{ person: luis, at: '2026-11-10T09:00:00Z' }],
    likes: [{ postId: 'p1', eventId: 'ev1', liker: eva, at: '2026-11-10T09:00:00Z' }],
  });

  it('one per run, in priority order: plans, then ♥, then followers', () => {
    const notices = build({ user: everything, now: tuesday, list: [ev('ev1')] });
    expect(notices.map(notice => notice.type)).toEqual(['friend_going', 'moment_liked', 'new_follower']);
    const decisions = decide({ notices, devices: everything.devices, prefs: everything.prefs, sent: [], timezone: TZ, now: tuesday });
    expect(decisions.map(decision => (decision.send ? 'send' : decision.reason))).toEqual(['send', 'one_per_run', 'one_per_run']);
  });

  it('each obeys its switch in Ajustes', () => {
    const notices = build({ user: everything, now: tuesday, list: [ev('ev1')] });
    const prefs = resolvePrefs({ friends_plans: false, social_activity: false });
    const decisions = decide({ notices, devices: everything.devices, prefs, sent: [], timezone: TZ, now: tuesday });
    expect(decisions.every(decision => !decision.send && decision.reason === 'type_off')).toBe(true);
    const onlyPlans = decide({ notices, devices: everything.devices, prefs: resolvePrefs({ social_activity: false }), sent: [], timezone: TZ, now: tuesday });
    expect(onlyPlans.map(decision => decision.send)).toEqual([true, false, false]);
  });

  it('nothing without social data or without a device', () => {
    expect(build({ user: { ...everything, social: undefined }, now: tuesday, list: [ev('ev1')] })).toEqual([]);
    expect(build({ user: { ...everything, devices: [] }, now: tuesday, list: [ev('ev1')] })).toEqual([]);
  });
});

describe('peopleLabel', () => {
  it('first names, each person once', () => {
    expect(peopleLabel([])).toBe('Alguien');
    expect(peopleLabel([ana, ana])).toBe('Ana');
    expect(peopleLabel([ana, luis])).toBe('Ana y Luis');
    expect(peopleLabel([ana, luis, eva, ana])).toBe('Ana y 2 más');
  });
});
