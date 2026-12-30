// Notices about people (pure; docs/notificaciones.md, «Avisos sociales»).
//
//   friend_going   someone you follow marked «Voy»
//   weekend_plans  Thursday evening: who is going where this weekend
//   new_moments    the morning after: what the public uploaded of your concert
//   moment_liked   ♥ on a moment of yours
//   new_follower   someone started following you
//
// The loader (loadSocial.ts) has already dropped anyone hidden by a block, a
// private profile or «Tus planes: nadie». What is decided here is how not to
// be a nuisance: everything that happened since the last notice of a kind
// goes in ONE notice, each kind waits a few hours before speaking again, and
// nothing that was already told (payload.keys) is told twice. Daily limit,
// quiet hours and one notice per run come on top (policy.ts).

import { WINDOWS, batchId, dedupeKey, type CandidateInput } from './candidates.js';
import { addDays, dateLabel, localParts, nightDate, safeTimezone } from './time.js';
import type { EventInfo, Notice, Person, SenderType, SocialData, UserData } from './types.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Only what happened this recently is worth a notice. */
export const SOCIAL_LOOKBACK_MS: Record<'friend_going' | 'moment_liked' | 'new_follower', number> = {
  friend_going: 48 * HOUR_MS,
  moment_liked: 24 * HOUR_MS,
  new_follower: 48 * HOUR_MS,
};

/** After a notice of a kind, the next one of that kind waits this long (and groups what happens meanwhile). */
export const SOCIAL_COOLDOWN_MS: Record<'friend_going' | 'moment_liked' | 'new_follower', number> = {
  friend_going: 6 * HOUR_MS,
  moment_liked: 12 * HOUR_MS,
  new_follower: 6 * HOUR_MS,
};

/** How long «already told» is remembered. */
const MEMORY_MS = 14 * DAY_MS;
/** A concert's moments are announced up to this many nights later. */
export const NEW_MOMENTS_NIGHTS = 3;
/** getUTCDay() of the day the weekend summary goes out. */
const THURSDAY = 4;

const firstName = (person: Person) => person.name.split(' ')[0] || person.name;

/** «Ana», «Ana y Luis», «Ana y 2 más». */
export const peopleLabel = (people: Person[]) => {
  const unique = [...new Map(people.map(person => [person.id, person])).values()];
  if (unique.length === 0) return 'Alguien';
  if (unique.length === 1) return firstName(unique[0]);
  if (unique.length === 2) return `${firstName(unique[0])} y ${firstName(unique[1])}`;
  return `${firstName(unique[0])} y ${unique.length - 1} más`;
};

const subjectOf = (event: EventInfo) => event.headliner || event.name;
const placeOf = (event: EventInfo) => event.venueName || event.city;

const weekday = (at: string, timezone: string, width: 'short' | 'long') =>
  new Date(at).toLocaleDateString('es-ES', { weekday: width, timeZone: safeTimezone(timezone) }).replace('.', '');

const firstDeviceAt = (user: UserData) => Math.min(...user.devices.map(device => new Date(device.createdAt).getTime()));

/** Delivered (or pending) notices of these kinds, newest first. */
const sentOf = (user: UserData, types: SenderType[]) =>
  user.sent
    .filter(row => types.includes(row.type as SenderType) && row.payload?.status !== 'failed')
    .sort((left, right) => right.sentAt.localeCompare(left.sentAt));

const coolingDown = (user: UserData, type: keyof typeof SOCIAL_COOLDOWN_MS, now: Date) => {
  const last = sentOf(user, [type])[0];
  return Boolean(last) && now.getTime() - new Date(last.sentAt).getTime() < SOCIAL_COOLDOWN_MS[type];
};

/** payload.keys of earlier notices of these kinds. */
export const toldKeys = (user: UserData, types: SenderType[], now: Date) => {
  const keys = new Set<string>();
  const since = now.getTime() - MEMORY_MS;
  for (const row of sentOf(user, types)) {
    if (new Date(row.sentAt).getTime() < since) continue;
    const list = row.payload?.keys;
    if (Array.isArray(list)) for (const key of list) if (typeof key === 'string') keys.add(key);
  }
  return keys;
};

const base = (type: SenderType, profileId: string) => ({
  type,
  profileId,
  priority: 'normal' as const,
  window: WINDOWS[type],
});

// --- friend_going -----------------------------------------------------------

type Plan = SocialData['friendsGoing'][number] & { event: EventInfo };

const planKey = (plan: { friend: Person; eventId: string }) => `${plan.friend.id}:${plan.eventId}`;

export const friendGoingNotice = (
  profileId: string,
  plans: Plan[],
  timezone: string,
  now: Date,
  goingToo: ReadonlySet<string>,
): Notice => {
  const sorted = [...plans].sort((left, right) => left.event.startsAt.localeCompare(right.event.startsAt));
  const eventIds = [...new Set(sorted.map(plan => plan.eventId))];
  const keys = sorted.map(planKey);
  const friends = sorted.map(plan => plan.friend);
  const shared = {
    ...base('friend_going', profileId),
    channel: 'conciertos' as const,
    ttlSeconds: 12 * 3600,
    eventIds,
    memoryKeys: keys,
    dedupeKey: dedupeKey('friend_going', batchId(keys)),
  };
  if (eventIds.length === 1) {
    const event = sorted[0].event;
    const many = new Set(friends.map(friend => friend.id)).size > 1;
    const too = goingToo.has(event.id);
    const today = nightDate(event.startsAt, timezone) === localParts(now, timezone).date;
    const verb = `${too ? 'también ' : ''}${many ? 'van' : 'va'}`;
    const when = today ? 'hoy' : `el ${dateLabel(event.startsAt, timezone)}`;
    const place = placeOf(event);
    return {
      ...shared,
      title: `${peopleLabel(friends)} ${verb} a ${subjectOf(event)} ${when}`,
      body: too
        ? place ? `Vais a coincidir en ${place}.` : 'Vais a coincidir.'
        : place ? `En ${place}. ¿Te apuntas?` : '¿Te apuntas?',
      route: `/event/${event.id}`,
      expiresAt: event.startsAt,
    };
  }
  const names = [...new Set(sorted.map(plan => subjectOf(plan.event)))];
  const shown = names.slice(0, 3).join(', ');
  return {
    ...shared,
    title: `${peopleLabel(friends)} ${new Set(friends.map(friend => friend.id)).size > 1 ? 'tienen' : 'tiene'} planes nuevos`,
    body: `${names.length > 3 ? `${shown} y más` : shown}. Mira a qué conciertos van.`,
    route: '/actividad',
    expiresAt: null,
  };
};

const upcomingPlans = (input: CandidateInput): Plan[] => {
  const { user, events, now } = input;
  const plans: Plan[] = [];
  for (const row of user.social?.friendsGoing ?? []) {
    const event = events.get(row.eventId);
    if (!event || new Date(event.startsAt).getTime() <= now.getTime()) continue;
    plans.push({ ...row, event });
  }
  return plans;
};

const friendGoing = (input: CandidateInput, goingToo: ReadonlySet<string>): Notice[] => {
  const { user, timezone, now } = input;
  if (coolingDown(user, 'friend_going', now)) return [];
  const floor = Math.max(firstDeviceAt(user), now.getTime() - SOCIAL_LOOKBACK_MS.friend_going);
  const told = toldKeys(user, ['friend_going', 'weekend_plans'], now);
  const fresh = upcomingPlans(input).filter(plan => {
    const at = new Date(plan.at).getTime();
    // Marked after you followed them: following someone never floods you with their old plans.
    return at > floor && at > new Date(plan.followedAt).getTime() && !told.has(planKey(plan));
  });
  return fresh.length ? [friendGoingNotice(user.profileId, fresh, timezone, now, goingToo)] : [];
};

// --- weekend_plans ----------------------------------------------------------

export const weekendPlansNotice = (profileId: string, plans: Plan[], friday: string, timezone: string): Notice => {
  const sorted = [...plans].sort((left, right) => left.event.startsAt.localeCompare(right.event.startsAt));
  const eventIds = [...new Set(sorted.map(plan => plan.eventId))];
  const friends = sorted.map(plan => plan.friend);
  const many = new Set(friends.map(friend => friend.id)).size > 1;
  const shared = {
    ...base('weekend_plans', profileId),
    channel: 'conciertos' as const,
    ttlSeconds: 6 * 3600,
    eventIds,
    memoryKeys: sorted.map(planKey),
    dedupeKey: dedupeKey('weekend_plans', friday),
    expiresAt: null,
  };
  if (eventIds.length === 1) {
    const event = sorted[0].event;
    const place = placeOf(event);
    const day = weekday(event.startsAt, timezone, 'long');
    return {
      ...shared,
      title: `Este finde: ${peopleLabel(friends)} ${many ? 'van' : 'va'} a ${subjectOf(event)}`,
      body: place ? `El ${day} en ${place}. ¿Te apuntas?` : `El ${day}. ¿Te apuntas?`,
      route: `/event/${event.id}`,
    };
  }
  const seen = new Set<string>();
  const list: string[] = [];
  for (const plan of sorted) {
    if (seen.has(plan.eventId)) continue;
    seen.add(plan.eventId);
    list.push(`${subjectOf(plan.event)} (${weekday(plan.event.startsAt, timezone, 'short')})`);
  }
  const shown = list.slice(0, 3).join(', ');
  return {
    ...shared,
    title: many
      ? `Este finde: ${peopleLabel(friends)} van a conciertos`
      : `Este finde: ${peopleLabel(friends)} va a ${eventIds.length} conciertos`,
    body: `${list.length > 3 ? `${shown} y más` : shown}. Mira si te apuntas.`,
    route: '/actividad',
  };
};

const weekendPlans = (input: CandidateInput): Notice[] => {
  const { user, timezone, now } = input;
  const today = localParts(now, timezone).date;
  const [year, month, day] = today.split('-').map(Number);
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() !== THURSDAY) return [];
  const friday = addDays(today, 1);
  const nights = new Set([friday, addDays(today, 2), addDays(today, 3)]);
  const plans = upcomingPlans(input).filter(plan => nights.has(nightDate(plan.event.startsAt, timezone)));
  return plans.length ? [weekendPlansNotice(user.profileId, plans, friday, timezone)] : [];
};

// --- new_moments ------------------------------------------------------------

export const newMomentsNotice = (profileId: string, event: EventInfo, count: number, friends: Person[]): Notice => {
  const place = placeOf(event);
  const unique = new Set(friends.map(friend => friend.id)).size;
  return {
    ...base('new_moments', profileId),
    channel: 'momentos',
    ttlSeconds: 12 * 3600,
    eventIds: [event.id],
    dedupeKey: dedupeKey('new_moments', event.id),
    title: count === 1 ? `Ya hay un momento de ${subjectOf(event)}` : `Ya hay ${count} momentos de ${subjectOf(event)}`,
    body: unique > 0
      ? `${peopleLabel(friends)} ${unique > 1 ? 'han subido los suyos' : 'ha subido los suyos'}. Míralos.`
      : place ? `Mira lo que grabó el público en ${place}.` : 'Mira lo que grabó el público.',
    route: `/event/${event.id}`,
    expiresAt: null,
  };
};

const newMoments = (input: CandidateInput): Notice[] => {
  const { user, events, timezone, now } = input;
  const today = localParts(now, timezone).date;
  const oldest = addDays(today, -NEW_MOMENTS_NIGHTS);
  const notices: Notice[] = [];
  for (const row of user.social?.concertMoments ?? []) {
    const event = events.get(row.eventId);
    if (!event || row.count < 1) continue;
    // From the morning after: by then the public has had the night to upload.
    const night = nightDate(event.startsAt, timezone);
    if (night >= today || night < oldest) continue;
    notices.push(newMomentsNotice(user.profileId, event, row.count, row.friends));
  }
  return notices;
};

// --- moment_liked -----------------------------------------------------------

type Like = SocialData['likes'][number];

export const momentLikedNotice = (profileId: string, likes: Like[], events: Map<string, EventInfo>): Notice => {
  const sorted = [...likes].sort((left, right) => right.at.localeCompare(left.at));
  const keys = sorted.map(like => `${like.postId}:${like.liker.id}`);
  const likers = sorted.map(like => like.liker);
  const many = new Set(likers.map(liker => liker.id)).size > 1;
  const posts = [...new Set(sorted.map(like => like.postId))];
  const shared = {
    ...base('moment_liked', profileId),
    channel: 'momentos' as const,
    ttlSeconds: 12 * 3600,
    eventIds: [...new Set(sorted.map(like => like.eventId))],
    memoryKeys: keys,
    dedupeKey: dedupeKey('moment_liked', batchId(keys)),
    expiresAt: null,
  };
  if (posts.length === 1) {
    const event = events.get(sorted[0].eventId);
    return {
      ...shared,
      title: `A ${peopleLabel(likers)} ${many ? 'les' : 'le'} ha gustado tu momento${event ? ` de ${subjectOf(event)}` : ''}`,
      body: 'Toca para verlo.',
      route: `/tabs/post/${posts[0]}`,
    };
  }
  return {
    ...shared,
    title: `A ${peopleLabel(likers)} ${many ? 'les' : 'le'} han gustado ${posts.length} momentos tuyos`,
    body: 'Mira cuáles.',
    route: '/actividad',
  };
};

const momentLiked = (input: CandidateInput): Notice[] => {
  const { user, events, now } = input;
  if (coolingDown(user, 'moment_liked', now)) return [];
  const floor = Math.max(firstDeviceAt(user), now.getTime() - SOCIAL_LOOKBACK_MS.moment_liked);
  const told = toldKeys(user, ['moment_liked'], now);
  const fresh = (user.social?.likes ?? []).filter(
    like => new Date(like.at).getTime() > floor && !told.has(`${like.postId}:${like.liker.id}`),
  );
  return fresh.length ? [momentLikedNotice(user.profileId, fresh, events)] : [];
};

// --- new_follower -----------------------------------------------------------

export const newFollowerNotice = (profileId: string, followers: Person[]): Notice => {
  const keys = followers.map(person => person.id);
  const shared = {
    ...base('new_follower', profileId),
    channel: 'momentos' as const,
    ttlSeconds: 24 * 3600,
    eventIds: [],
    memoryKeys: keys,
    dedupeKey: dedupeKey('new_follower', batchId(keys)),
    expiresAt: null,
  };
  if (followers.length === 1) {
    return {
      ...shared,
      title: `${followers[0].name} ha empezado a seguirte`,
      body: 'Verá a qué conciertos vas. Toca para ver su perfil.',
      route: `/profile/${followers[0].id}`,
    };
  }
  return {
    ...shared,
    title: `${peopleLabel(followers)} han empezado a seguirte`,
    body: 'Mira quiénes son.',
    route: '/actividad',
  };
};

const newFollower = (input: CandidateInput): Notice[] => {
  const { user, now } = input;
  if (coolingDown(user, 'new_follower', now)) return [];
  const floor = Math.max(firstDeviceAt(user), now.getTime() - SOCIAL_LOOKBACK_MS.new_follower);
  const told = toldKeys(user, ['new_follower'], now);
  const fresh = (user.social?.newFollowers ?? [])
    .filter(row => new Date(row.at).getTime() > floor && !told.has(row.person.id))
    .sort((left, right) => right.at.localeCompare(left.at))
    .map(row => row.person);
  return fresh.length ? [newFollowerNotice(user.profileId, fresh)] : [];
};

/** Every social notice due for this person, before preferences and limits. */
export const socialCandidates = (input: CandidateInput): Notice[] => {
  const { user } = input;
  if (!user.social || user.devices.length === 0) return [];
  const goingToo = new Set(user.social.goingEventIds);
  return [...newMoments(input), ...weekendPlans(input), ...friendGoing(input, goingToo), ...momentLiked(input), ...newFollower(input)];
};
