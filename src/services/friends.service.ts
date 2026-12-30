import { supabase } from '../api';
import { fetchEventCards, mapEventCard } from '../data/eventQueries';
import type { EventListItem } from '../features/events/types';

// People = user subjects in public.follows (every «Seguir» button for a person
// writes there). «Amigos» = the people you follow (no follow back needed).
// What you see of them (their «Voy», the artists and venues they follow, their
// ♥) only comes through the functions of
// supabase/migrations/20261231120000_social_proof.sql, which apply their «Tus
// planes» setting, blocks and private profiles; follows and attendance stay
// closed in RLS otherwise.

export type FriendGoing = {
  eventId: string;
  startsAt: string;
  friendId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

export type Person = {
  id: string;
  subjectId: string | null;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

export type Relation = { iFollow: boolean; followsMe: boolean };

/** Someone you follow, as the social proof rows list them. */
export type Friend = Person & {
  followsMe: boolean;
  /** Concert pages only. */
  status?: 'going' | 'attended';
};

/** A venue's, artist's or festival's followers, as the caller may see them. */
export type SubjectSocial = { followers: number; iFollow: boolean; friends: Friend[] };

/** The people you follow who gave a moment a ♥, newest first. */
export type FriendLikes = { count: number; friends: Pick<Person, 'id' | 'name' | 'avatarUrl'>[] };

/** Someone you may know, and why. */
export type Suggestion = Person & {
  followsMe: boolean;
  /** How many people you follow follow them. */
  mutual: number;
  /** Concerts you were at where they published a moment. */
  sharedEvents: number;
};

/** /amigos in one request (get_amigos_page). */
export type AmigosPage = {
  people: (Person & Relation)[];
  going: FriendGoing[];
  /** The concerts of `going` you are going to as well. */
  myGoing: string[];
  events: EventListItem[];
  suggestions: Suggestion[];
};

type GoingRow = {
  event_id: string;
  starts_at: string;
  friend_id: string;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
};

export const personName = (person: { display_name?: string | null; username?: string | null }) =>
  person.display_name?.trim() || (person.username ? `@${person.username}` : 'Alguien');

const mapGoing = (row: GoingRow): FriendGoing => ({
  eventId: row.event_id,
  startsAt: row.starts_at,
  friendId: row.friend_id,
  name: personName(row),
  username: row.username,
  avatarUrl: row.avatar_url,
});

const rowsOf = (raw: unknown): Record<string, any>[] =>
  (Array.isArray(raw) ? raw : []).filter((row): row is Record<string, any> => !!row && typeof row === 'object');

const mapPerson = (row: Record<string, any>): Person => ({
  id: String(row.id ?? row.profile_id),
  subjectId: row.subject_id ? String(row.subject_id) : null,
  name: personName(row),
  username: row.username ?? null,
  avatarUrl: row.avatar_url ?? null,
});

/** The «friends» of get_event_page and subject_social → people. */
export const mapFriends = (raw: unknown): Friend[] =>
  rowsOf(raw)
    .filter(row => row.id)
    .map(row => ({
      ...mapPerson(row),
      followsMe: row.follows_me === true,
      ...(row.status === 'going' || row.status === 'attended' ? { status: row.status } : {}),
    }));

export const mapSubjectSocial = (raw: unknown): SubjectSocial | null => {
  if (!raw || typeof raw !== 'object') return null;
  const page = raw as Record<string, unknown>;
  const followers = Number(page.followers);
  return {
    followers: Number.isFinite(followers) && followers > 0 ? followers : 0,
    iFollow: page.i_follow === true,
    friends: mapFriends(page.friends),
  };
};

/** post_friend_likes' rows → by moment. */
export const mapFriendLikes = (raw: unknown): Map<string, FriendLikes> => {
  const map = new Map<string, FriendLikes>();
  for (const row of rowsOf(raw)) {
    const friends = rowsOf(row.friends).filter(friend => friend.id).map(friend => {
      const person = mapPerson(friend);
      return { id: person.id, name: person.name, avatarUrl: person.avatarUrl };
    });
    const count = Math.max(Number(row.friend_count) || 0, friends.length);
    if (row.post_id && count > 0) map.set(String(row.post_id), { count, friends });
  }
  return map;
};

const byCloseness = (left: Person & Relation, right: Person & Relation) =>
  Number(right.iFollow && right.followsMe) - Number(left.iFollow && left.followsMe) ||
  Number(right.iFollow) - Number(left.iFollow) ||
  left.name.localeCompare(right.name, 'es');

/** get_amigos_page's JSON → the page's state. */
export const mapAmigosPage = (raw: unknown): AmigosPage => {
  const page = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    people: rowsOf(page.people)
      .filter(row => row.id)
      .map(row => ({ ...mapPerson(row), iFollow: row.i_follow === true, followsMe: row.follows_me === true }))
      .sort(byCloseness),
    going: rowsOf(page.going).filter(row => row.event_id && row.friend_id).map(row => mapGoing(row as GoingRow)),
    myGoing: (Array.isArray(page.my_going) ? page.my_going : []).map(String),
    events: rowsOf(page.events).map(mapEventCard),
    suggestions: rowsOf(page.suggestions)
      .filter(row => row.profile_id)
      .map(row => ({
        ...mapPerson({ ...row, id: row.profile_id }),
        followsMe: row.follows_me === true,
        mutual: Number(row.mutual) || 0,
        sharedEvents: Number(row.shared_events) || 0,
      })),
  };
};

/** Rows of friends_going grouped by concert, soonest first. */
export const groupByEvent = (rows: FriendGoing[]) => {
  const map = new Map<string, FriendGoing[]>();
  rows.forEach(row => map.set(row.eventId, [...(map.get(row.eventId) || []), row]));
  return [...map.entries()]
    .map(([eventId, friends]) => ({ eventId, startsAt: friends[0].startsAt, friends }))
    .sort((left, right) => left.startsAt.localeCompare(right.startsAt));
};

/** Search text → what to match on: "@ana" and "ana" both look at usernames and names. */
export const searchTerm = (raw: string) => raw.trim().replace(/^@+/, '').replace(/[%_,()]/g, '').slice(0, 32);

export const friendsService = {
  async going(options: { from?: string; to?: string; friendId?: string; eventId?: string } = {}): Promise<FriendGoing[]> {
    const { data, error } = await supabase.rpc('friends_going', {
      p_from: options.from ?? null,
      p_to: options.to ?? null,
      p_friend: options.friendId ?? null,
      p_event: options.eventId ?? null,
    });
    if (error) throw error;
    return ((data || []) as GoingRow[]).map(mapGoing);
  },

  /** Followers of a venue, artist or festival and which of your people follow it. Null when not readable. */
  async subjectSocial(subjectId: string): Promise<SubjectSocial | null> {
    const { data, error } = await supabase.rpc('subject_social', { p_subject_id: subjectId });
    if (error) throw error;
    return mapSubjectSocial(data);
  },

  /** Which of your people gave these moments a ♥ (only the moments someone did). */
  async friendLikes(postIds: string[]): Promise<Map<string, FriendLikes>> {
    if (postIds.length === 0) return new Map();
    const { data, error } = await supabase.rpc('post_friend_likes', { p_post_ids: postIds.slice(0, 300) });
    if (error) throw error;
    return mapFriendLikes(data);
  },

  /** /amigos in one request; the separate reads until get_amigos_page is deployed. */
  async amigosPage(mySubjectId: string | null): Promise<AmigosPage> {
    const { data, error } = await supabase.rpc('get_amigos_page');
    if (!error && data && typeof data === 'object') return mapAmigosPage(data);
    const [people, going] = await Promise.all([
      mySubjectId ? this.myPeople(mySubjectId) : Promise.resolve([]),
      this.going().catch(() => [] as FriendGoing[]),
    ]);
    const eventIds = [...new Set(going.map(row => row.eventId))];
    const events = eventIds.length ? await fetchEventCards({ eventIds }).catch(() => [] as EventListItem[]) : [];
    return { people, going, myGoing: [], events, suggestions: [] };
  },

  /** The subjects of these profiles (search results carry the profile id only). */
  async subjectsOf(profileIds: string[]): Promise<Map<string, string>> {
    if (profileIds.length === 0) return new Map();
    const { data, error } = await supabase.from('subjects').select('id, profile_id').eq('type', 'user').in('profile_id', profileIds);
    if (error) throw error;
    return new Map((data || []).map(row => [String(row.profile_id), String(row.id)]));
  },

  async search(raw: string, excludeId?: string | null): Promise<Person[]> {
    const term = searchTerm(raw);
    if (term.length < 2) return [];
    const { data, error } = await supabase
      .from('profiles')
      .select('id, username, display_name, avatar_url')
      .or(`username.ilike.${term}%,display_name.ilike.%${term}%`)
      .limit(20);
    if (error) throw error;
    const people = (data || []).filter(profile => profile.id !== excludeId);
    if (people.length === 0) return [];
    const { data: subjects, error: subjectsError } = await supabase
      .from('subjects')
      .select('id, profile_id')
      .eq('type', 'user')
      .in('profile_id', people.map(profile => profile.id));
    if (subjectsError) throw subjectsError;
    const subjectOf = new Map((subjects || []).map(row => [String(row.profile_id), String(row.id)]));
    return people.map(profile => ({
      id: String(profile.id),
      subjectId: subjectOf.get(String(profile.id)) ?? null,
      name: personName(profile),
      username: profile.username ?? null,
      avatarUrl: profile.avatar_url ?? null,
    }));
  },

  async relation(mySubjectId: string, theirSubjectId: string): Promise<Relation> {
    const { data, error } = await supabase
      .from('follows')
      .select('follower_subject_id, target_subject_id')
      .or(
        `and(follower_subject_id.eq.${mySubjectId},target_subject_id.eq.${theirSubjectId}),and(follower_subject_id.eq.${theirSubjectId},target_subject_id.eq.${mySubjectId})`,
      );
    if (error) throw error;
    const rows = data || [];
    return {
      iFollow: rows.some(row => row.follower_subject_id === mySubjectId),
      followsMe: rows.some(row => row.follower_subject_id === theirSubjectId),
    };
  },

  /** People you follow or who follow you, each with the relation. */
  async myPeople(mySubjectId: string): Promise<(Person & Relation)[]> {
    const { data, error } = await supabase
      .from('follows')
      .select('follower_subject_id, target_subject_id')
      .or(`follower_subject_id.eq.${mySubjectId},target_subject_id.eq.${mySubjectId}`)
      .limit(1000);
    if (error) throw error;
    const relations = new Map<string, Relation>();
    (data || []).forEach(row => {
      const other = row.follower_subject_id === mySubjectId ? row.target_subject_id : row.follower_subject_id;
      const current = relations.get(other) || { iFollow: false, followsMe: false };
      if (row.follower_subject_id === mySubjectId) current.iFollow = true;
      else current.followsMe = true;
      relations.set(other, current);
    });
    if (relations.size === 0) return [];
    const { data: subjects, error: subjectsError } = await supabase
      .from('subjects')
      .select('id, profile:profiles!subjects_profile_id_fkey(id, username, display_name, avatar_url)')
      .eq('type', 'user')
      .in('id', [...relations.keys()]);
    if (subjectsError) throw subjectsError;
    return ((subjects || []) as any[])
      .map((row): (Person & Relation) | null => {
        const profile = Array.isArray(row.profile) ? row.profile[0] : row.profile;
        if (!profile) return null;
        return {
          id: String(profile.id),
          subjectId: String(row.id),
          name: personName(profile),
          username: profile.username ?? null,
          avatarUrl: profile.avatar_url ?? null,
          ...(relations.get(String(row.id)) as Relation),
        };
      })
      .filter((person): person is Person & Relation => Boolean(person))
      .sort((left, right) => Number(right.iFollow && right.followsMe) - Number(left.iFollow && left.followsMe) || left.name.localeCompare(right.name));
  },

  async setPlansVisibility(userId: string, visibility: 'amigos' | 'nadie') {
    const { error } = await supabase.from('profiles').update({ plans_visibility: visibility }).eq('id', userId);
    if (error) throw error;
  },
};

/** The label of the follow button for a person. */
export const followLabel = (relation: Relation) =>
  relation.iFollow ? (relation.followsMe ? 'Amigos' : 'Siguiendo') : relation.followsMe ? 'Seguir también' : 'Seguir';
