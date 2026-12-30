// What the people around each person did, for the social notices
// (docs/notificaciones.md, «Avisos sociales»). Only SELECTs, with the service
// role — so RLS does not apply and the privacy rules are applied HERE, the
// same ones as friends_going() and get_activity():
//
//   * a block in either direction hides the other person completely;
//   * a private profile is never named;
//   * «Voy» only of people you follow whose plans_visibility is 'amigos',
//     and only for published concerts still to come;
//   * moments and ♥ only on published posts uploaded in the app.

import type { SupabaseClient } from '@supabase/supabase-js';
import { EVENT_SELECT, inChunks, toEventInfo } from './load.js';
import { SOCIAL_LOOKBACK_MS } from './social.js';
import type { EventInfo, Person, SocialData } from './types.js';

type Row = Record<string, any>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Plans this far ahead still count for «Ana va a…». */
const PLANS_AHEAD_MS = 120 * DAY_MS;

export type SocialInput = {
  now: Date;
  /** People with an active device: the only ones who can get a notice. */
  deviceUsers: string[];
  /** subject id → profile id of those people. */
  userBySubject: Map<string, string>;
  /** follows of those people (follower_subject_id, target_subject_id, created_at). */
  followRows: Row[];
  /** subjects rows of every follow target, by id. */
  targets: Map<string, Row>;
  /** Concerts already loaded (yesterday → tomorrow); friends' concerts are added to it. */
  events: Map<string, EventInfo>;
  /** Concerts of that window each person went to («Voy»/«Fui» or uploaded), as `${profile}:${event}`. */
  wentTo: Set<string>;
};

const personName = (row: Row | undefined) =>
  String(row?.display_name || '').trim() || (row?.username ? `@${row.username}` : 'Alguien');

export const emptySocial = (): SocialData => ({ friendsGoing: [], newFollowers: [], likes: [], concertMoments: [], goingEventIds: [] });

export const loadSocialData = async (supabase: SupabaseClient, input: SocialInput): Promise<Map<string, SocialData>> => {
  const { now, deviceUsers, userBySubject, followRows, targets, events, wentTo } = input;
  const out = new Map<string, SocialData>();
  if (deviceUsers.length === 0) return out;
  const social = (user: string) => {
    let data = out.get(user);
    if (!data) {
      data = emptySocial();
      out.set(user, data);
    }
    return data;
  };
  const nowIso = now.toISOString();
  const recipients = new Set(deviceUsers);

  // 1. Blocks touching a recipient, either way.
  const blocked = new Set<string>();
  for (const column of ['blocker_id', 'blocked_id'] as const) {
    const rows = await inChunks(deviceUsers, chunk => supabase.from('user_blocks').select('blocker_id,blocked_id').in(column, chunk));
    for (const row of rows) {
      blocked.add(`${row.blocker_id}:${row.blocked_id}`);
      blocked.add(`${row.blocked_id}:${row.blocker_id}`);
    }
  }

  // 2. People each recipient follows, and since when.
  const followedBy = new Map<string, Map<string, string>>();
  for (const row of followRows) {
    const user = userBySubject.get(String(row.follower_subject_id));
    const target = targets.get(String(row.target_subject_id));
    if (!user || !target || target.type !== 'user' || !target.profile_id || target.profile_id === user) continue;
    const map = followedBy.get(user) ?? new Map<string, string>();
    map.set(String(target.profile_id), row.created_at);
    followedBy.set(user, map);
  }
  const friendIds = [...new Set([...followedBy.values()].flatMap(map => [...map.keys()]))];

  // 3. Who started following a recipient recently.
  const followerRows = await inChunks([...userBySubject.keys()], chunk =>
    supabase
      .from('follows')
      .select('follower_subject_id,target_subject_id,created_at')
      .in('target_subject_id', chunk)
      .gte('created_at', new Date(now.getTime() - SOCIAL_LOOKBACK_MS.new_follower).toISOString()),
  );
  const followerSubjects = await inChunks(
    followerRows.map(row => String(row.follower_subject_id)),
    chunk => supabase.from('subjects').select('id,profile_id').eq('type', 'user').in('id', chunk),
  );
  const profileOfSubject = new Map(followerSubjects.map(row => [String(row.id), String(row.profile_id)]));

  // 4. «Voy» of the people they follow, and their own, for concerts to come.
  const goingOf = async (ids: string[]) =>
    inChunks(ids, chunk =>
      supabase
        .from('event_attendance')
        .select('profile_id,event_id,updated_at,event:events!inner(starts_at,status)')
        .eq('status', 'going')
        .eq('event.status', 'published')
        .gte('event.starts_at', nowIso)
        .lte('event.starts_at', new Date(now.getTime() + PLANS_AHEAD_MS).toISOString())
        .in('profile_id', chunk)
        .limit(5000),
    );
  const friendGoingRows = await goingOf(friendIds);
  const ownGoingRows = await goingOf(deviceUsers);

  // 5. ♥ of the last day on a recipient's published moments.
  const likeRows = await inChunks(deviceUsers, chunk =>
    supabase
      .from('post_likes')
      .select('post_id,profile_id,created_at,post:posts!inner(author_id,event_id,status)')
      .eq('post.status', 'published')
      .in('post.author_id', chunk)
      .gte('created_at', new Date(now.getTime() - SOCIAL_LOOKBACK_MS.moment_liked).toISOString())
      .limit(5000),
  );

  // 6. Moments uploaded to the concerts of the window that already started.
  const pastEventIds = [...new Set([...wentTo].map(key => key.split(':')[1]))].filter(id => {
    const event = events.get(id);
    return Boolean(event) && new Date(event!.startsAt).getTime() < now.getTime();
  });
  const momentRows = await inChunks(pastEventIds, chunk =>
    supabase.from('posts').select('author_id,event_id').eq('status', 'published').eq('source', 'upload').in('event_id', chunk).limit(10_000),
  );

  // 7. Everybody who may be named.
  const peopleIds = new Set<string>([
    ...friendIds,
    ...profileOfSubject.values(),
    ...likeRows.map(row => String(row.profile_id)),
    ...momentRows.map(row => String(row.author_id)),
  ]);
  const profileRows = await inChunks([...peopleIds], chunk =>
    supabase.from('profiles').select('id,display_name,username,is_private,plans_visibility').in('id', chunk),
  );
  const profiles = new Map(profileRows.map(row => [String(row.id), row]));
  /** May `other` be named to `user`? */
  const visible = (user: string, other: string) => {
    const profile = profiles.get(other);
    return Boolean(profile) && other !== user && profile!.is_private !== true && !blocked.has(`${user}:${other}`);
  };
  const person = (id: string): Person => ({ id, name: personName(profiles.get(id)) });

  // 8. Concerts of those plans that the sender has not loaded yet.
  const missing = [...new Set(friendGoingRows.map(row => String(row.event_id)))].filter(id => !events.has(id));
  const eventRows = await inChunks(missing, chunk => supabase.from('events').select(EVENT_SELECT).eq('status', 'published').in('id', chunk));
  for (const row of eventRows) events.set(String(row.id), toEventInfo(row));

  // --- per recipient ---------------------------------------------------------

  const goingByFriend = new Map<string, Row[]>();
  for (const row of friendGoingRows) {
    const list = goingByFriend.get(String(row.profile_id)) ?? [];
    list.push(row);
    goingByFriend.set(String(row.profile_id), list);
  }
  for (const [user, friends] of followedBy) {
    for (const [friend, followedAt] of friends) {
      if (!visible(user, friend) || profiles.get(friend)?.plans_visibility !== 'amigos') continue;
      for (const row of goingByFriend.get(friend) ?? []) {
        social(user).friendsGoing.push({ friend: person(friend), eventId: String(row.event_id), at: row.updated_at, followedAt });
      }
    }
  }

  for (const row of ownGoingRows) {
    const user = String(row.profile_id);
    if (recipients.has(user)) social(user).goingEventIds.push(String(row.event_id));
  }

  for (const row of followerRows) {
    const user = userBySubject.get(String(row.target_subject_id));
    const follower = profileOfSubject.get(String(row.follower_subject_id));
    if (!user || !follower || !visible(user, follower)) continue;
    social(user).newFollowers.push({ person: person(follower), at: row.created_at });
  }

  for (const row of likeRows) {
    const user = String(row.post?.author_id ?? '');
    const liker = String(row.profile_id);
    if (!recipients.has(user) || !visible(user, liker)) continue;
    social(user).likes.push({ postId: String(row.post_id), eventId: String(row.post.event_id), liker: person(liker), at: row.created_at });
  }

  const authorsByEvent = new Map<string, string[]>();
  for (const row of momentRows) {
    const list = authorsByEvent.get(String(row.event_id)) ?? [];
    list.push(String(row.author_id));
    authorsByEvent.set(String(row.event_id), list);
  }
  for (const key of wentTo) {
    const [user, eventId] = key.split(':');
    if (!recipients.has(user)) continue;
    const authors = (authorsByEvent.get(eventId) ?? []).filter(author => visible(user, author));
    if (authors.length === 0) continue;
    const following = followedBy.get(user);
    const friends = [...new Set(authors.filter(author => following?.has(author)))].map(person);
    social(user).concertMoments.push({ eventId, count: authors.length, friends });
  }

  return out;
};
