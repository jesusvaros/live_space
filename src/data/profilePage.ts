import { supabase } from '../lib/supabase';
import type { PostWithSetlist, Profile } from '../lib/types';
import type { EventListItem } from '../features/events/types';
import { mapProfile } from './canonicalMappers';
import { fetchEventCards, mapEventCard } from './eventQueries';
import { fetchPostCards } from './postQueries';
import { eventCacheKey, writeCache } from './pageCache';
import { friendsService, type Relation } from '../services/friends.service';
import { mapPhotoStats, type PhotoStats } from '../features/people/photographers.service';

// Someone's profile page in one request (get_profile_page, see
// supabase/migrations/20261202120000_profile_page_rpc.sql): their profile,
// how you follow each other, their newest moments with those concerts'
// cards, their upcoming «Voy» (only when you follow them and they share them)
// and their photo stats. Before, the page asked for each of these one after
// another, and a profile never opened sat on the skeleton for seconds.

export type ProfilePage = {
  profile: Profile;
  relation: Relation;
  moments: PostWithSetlist[];
  /** The cards of the moments' concerts. */
  events: EventListItem[];
  /** Their upcoming «Voy»; null when not read here (the page asks on its own). */
  plans: EventListItem[] | null;
  /** Null when not read here (the stats row asks on its own). */
  stats: PhotoStats | null;
};

export const PROFILE_MOMENTS_PAGE = 60;

const NO_RELATION: Relation = { iFollow: false, followsMe: false };

const cardsOf = (rows: unknown): EventListItem[] => {
  const cards = (Array.isArray(rows) ? rows : []).map(mapEventCard);
  // Any concert on the page opens at once (memory only, like the lists).
  for (const card of cards) writeCache(eventCacheKey(card.id), card, { persist: false });
  return cards;
};

/** get_profile_page's JSON → the page's state; null when the profile cannot be seen. */
export const mapProfilePage = (raw: unknown): ProfilePage | null => {
  const page = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const row = page.profile;
  if (!row || typeof row !== 'object' || !row.id) return null;
  const relation = page.relation && typeof page.relation === 'object'
    ? { iFollow: page.relation.i_follow === true, followsMe: page.relation.follows_me === true }
    : NO_RELATION;
  return {
    profile: mapProfile(row),
    relation,
    moments: (Array.isArray(page.moments) ? page.moments : []) as PostWithSetlist[],
    events: cardsOf(page.events),
    plans: Array.isArray(page.plans) ? cardsOf(page.plans) : null,
    stats: page.stats && typeof page.stats === 'object' ? mapPhotoStats(page.stats) : null,
  };
};

export class ProfileNotFoundError extends Error {
  constructor() {
    super('Profile not found');
    this.name = 'ProfileNotFoundError';
  }
}

/**
 * Until get_profile_page is deployed (or if it fails): the separate reads, but
 * side by side. The profile and the moments only need the id; the relation and
 * the concert cards follow together.
 */
export const legacyProfilePage = async (profileId: string, mySubjectId: string | null): Promise<ProfilePage> => {
  const [{ data: subjectData, error: profileError }, moments] = await Promise.all([
    supabase
      .from('subjects')
      .select('id, profile:profiles!subjects_profile_id_fkey(*)')
      .eq('profile_id', profileId)
      .maybeSingle(),
    fetchPostCards({ authorId: profileId, from: 0, to: PROFILE_MOMENTS_PAGE - 1 }),
  ]);
  const profileRow = Array.isArray(subjectData?.profile) ? subjectData.profile[0] : subjectData?.profile;
  if (profileError) throw profileError;
  if (!subjectData || !profileRow) throw new ProfileNotFoundError();
  const profile = mapProfile({ ...profileRow, subject_id: subjectData.id });

  const eventIds = [...new Set(moments.map(moment => moment.event_id))];
  const [relation, events] = await Promise.all([
    profile.subject_id && mySubjectId && profile.subject_id !== mySubjectId
      ? friendsService.relation(mySubjectId, profile.subject_id).catch(() => NO_RELATION)
      : Promise.resolve(NO_RELATION),
    fetchEventCards({ eventIds }),
  ]);
  return { profile, relation, moments: moments as PostWithSetlist[], events, plans: null, stats: null };
};

/** One request; the separate reads if the function is not there or fails. */
export const fetchProfilePage = async (profileId: string, mySubjectId: string | null): Promise<ProfilePage> => {
  const { data, error } = await supabase.rpc('get_profile_page', { p_profile_id: profileId });
  // Always an object when it ran; anything else is not the function we expect.
  if (error || !data || typeof data !== 'object') return legacyProfilePage(profileId, mySubjectId);
  const page = mapProfilePage(data);
  if (!page) throw new ProfileNotFoundError();
  return page;
};
