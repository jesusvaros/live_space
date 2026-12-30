// Shared shapes of the push sender (docs/notificaciones.md).

import type { NotificationPrefs, NotificationType } from '../shared/notifications/prefs.js';

export const SENDER_TYPES = [
  'merch_pickup',
  'concert_day',
  'upload_reminder',
  'new_moments',
  'suggestion_imported',
  'weekend_plans',
  'friend_going',
  'followed_new_concert',
  'moment_liked',
  'new_follower',
] as const;
export type SenderType = (typeof SENDER_TYPES)[number];

/** Notices whose text names other people: never printed in the run's log (the repository's Actions logs are public). */
export const NAMES_PEOPLE: ReadonlySet<SenderType> = new Set(['new_moments', 'weekend_plans', 'friend_going', 'moment_liked', 'new_follower']);

/** The switch of Ajustes → Notificaciones each notice obeys. */
export const PREF_OF: Record<SenderType, NotificationType> = {
  merch_pickup: 'merch_pickup',
  concert_day: 'concert_day',
  upload_reminder: 'upload_reminder',
  new_moments: 'new_moments',
  suggestion_imported: 'suggestion_imported',
  weekend_plans: 'friends_plans',
  friend_going: 'friends_plans',
  followed_new_concert: 'followed_new_concert',
  moment_liked: 'social_activity',
  new_follower: 'social_activity',
};

export type Channel = 'conciertos' | 'momentos' | 'merch';

export type EventInfo = {
  id: string;
  name: string;
  startsAt: string;
  /** events.time_tbc: the day is known, the time is not (startsAt is anchored at 20:00). */
  timeTbc?: boolean;
  endsAt: string | null;
  /** events.city, else the venue's city. */
  city: string | null;
  venueName: string | null;
  venuePlaceId: string | null;
  festivalId: string | null;
  /** Ordered by billing (headliner first). */
  artistIds: string[];
  headliner: string | null;
  /** coalesce(published_at, created_at): when it became visible. */
  announcedAt: string;
};

export type Device = {
  id: string;
  token: string;
  platform: string;
  timezone: string | null;
  createdAt: string;
  lastSeenAt: string;
};

export type SentRow = {
  type: string;
  dedupeKey: string;
  sentAt: string;
  payload: Record<string, unknown> | null;
};

export type Follow = {
  artistId: string | null;
  venuePlaceId: string | null;
  festivalId: string | null;
  createdAt: string;
};

export type MerchOrder = {
  id: string;
  eventId: string;
  status: string;
  pickupCode: string | null;
  pickupPoint: string | null;
};

export type Attendance = { eventId: string; status: 'going' | 'attended' | 'interested' };

export type SuggestedProfile = { kind: 'venue' | 'artist'; id: string; name: string };

/** Someone else, as a notice names them. */
export type Person = { id: string; name: string };

/**
 * What the people around this person did (docs/notificaciones.md, «Avisos
 * sociales»). The loader has already applied blocks in both directions,
 * private profiles and plans_visibility: nothing here may be hidden from them.
 */
export type SocialData = {
  /** People they follow who are going to an upcoming concert; `at` = when they marked «Voy», `followedAt` = when the follow started. */
  friendsGoing: { friend: Person; eventId: string; at: string; followedAt: string }[];
  /** Who started following them recently. */
  newFollowers: { person: Person; at: string }[];
  /** Recent ♥ on their published moments. */
  likes: { postId: string; eventId: string; liker: Person; at: string }[];
  /** Moments other people uploaded to concerts they went to; `friends` = the uploaders they follow. */
  concertMoments: { eventId: string; count: number; friends: Person[] }[];
  /** Upcoming concerts they marked «Voy» themselves («Ana también va»). */
  goingEventIds: string[];
};

/** Everything the candidate builder knows about one person. */
export type UserData = {
  profileId: string;
  devices: Device[];
  prefs: NotificationPrefs;
  /** Normalized city names that count as «near»; empty = anywhere. */
  homeCities: string[];
  attendance: Attendance[];
  /** Events the person already uploaded something to. */
  uploadedEventIds: Set<string>;
  merchOrders: MerchOrder[];
  follows: Follow[];
  /** Upcoming published concerts imported from links this person sent (event_link_suggestions). */
  suggestedEvents: EventInfo[];
  /** Venues and artists added from links this person sent (event_link_suggestions kind venue/artist/profile). */
  suggestedProfiles: SuggestedProfile[];
  /** notifications_sent of the last days (dedupe, daily limit, announced concerts). */
  sent: SentRow[];
  /** Absent = nothing social to say. */
  social?: SocialData;
};

export type Notice = {
  type: SenderType;
  profileId: string;
  dedupeKey: string;
  title: string;
  body: string;
  route: string;
  channel: Channel;
  priority: 'high' | 'normal';
  /** FCM time to live: a stale notice is worse than none. */
  ttlSeconds: number;
  eventIds: string[];
  /** Local send window, minutes since midnight [from, to). */
  window: { from: number; to: number };
  /** Never send after this instant (e.g. the concert already started). */
  expiresAt: string | null;
  /** What this notice already told (saved as payload.keys), so the next one never repeats it. */
  memoryKeys?: string[];
};
