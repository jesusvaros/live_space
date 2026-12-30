import { User } from '@supabase/supabase-js';
import type { PosterSources } from './eventCover';

export type ProfileRole = 'user' | 'artist' | 'venue' | 'label' | 'admin';
export type MediaType = 'video' | 'image';
export type AttendanceStatus = 'going' | 'attended';
export type PriceTier = {
  label: string;
  price: number;
};

export type SubjectType = 'user' | 'venue' | 'artist';
export type ArtistType = 'band' | 'solo';

export interface Subject {
  id: string;
  type: SubjectType;
  profile_id: string | null;
  venue_place_id: string | null;
  artist_id: string | null;
  created_at: string;
}

export interface Profile {
  id: string;
  subject_id?: string | null; // Note: profile doesn't have subject_id column, subjects table has profile_id
  role: ProfileRole;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  primary_city: string | null;
  external_links: Record<string, string>;
  is_verified: boolean;
  /** Who sees the concerts you mark «Voy»: your friends (default) or nobody. */
  plans_visibility?: 'amigos' | 'nadie';
  created_at: string;
  updated_at: string;
}

export interface Artist {
  id: string;
  subject_id?: string | null;
  name: string;
  artist_type: ArtistType;
  city: string | null;
  bio: string | null;
  avatar_url: string | null;
  // Always null: a fan photo is never the avatar (kept for the view's column).
  avatar_credit?: string | null;
  genres: string[];
  external_links: Record<string, string>;
  created_at: string;
  updated_at: string;
}

export interface ProfileArtist {
  profile_id: string;
  genres: string[];
  created_at: string;
  updated_at: string;
}

export interface ProfileVenue {
  profile_id: string;
  managed_venue_place_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface VenuePlace {
  id: string;
  subject_id?: string | null;
  name: string;
  city: string;
  address: string | null;
  capacity: number | null;
  venue_type: string | null;
  latitude: number | null;
  longitude: number | null;
  website_url: string | null;
  photos: string[];
  // Profile photo, hand-picked image or source image, in that order. Never a fan photo.
  cover_image_url?: string | null;
  // Always null: a fan photo is never the cover (kept for the view's column).
  cover_credit?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Event {
  id: string;
  organizer_id: string | null;
  venue_place_id: string | null;
  name: string;
  description: string | null;
  event_url: string | null;
  ticket_url?: string | null;
  city: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  genres: string[];
  cover_image_url: string | null;
  // Poster URLs (R2 thumbnail and card size, original https) for the fallback
  // chain; see lib/eventCover.ts.
  poster_sources?: PosterSources | null;
  is_free: boolean;
  price_tiers: PriceTier[];
  starts_at: string;
  // The source gives the day but no time yet: starts_at is anchored at 20:00
  // (so order and «Ahora» still work) and the time is not shown.
  time_tbc?: boolean;
  ends_at: string | null;
  // Concert tag for social imports, e.g. "LSRIV29" (see features/socialImport).
  share_tag?: string | null;
  // IANA zone of the venue (events.timezone, default Europe/Madrid).
  timezone?: string | null;
  // Festival set: the festival and its stage.
  festival_id?: string | null;
  room?: string | null;
  is_public: boolean;
  qr_token: string | null;
  qr_token_rotated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Post {
  id: string;
  user_id: string;
  actor_subject_id: string | null;
  event_id: string;
  event_offset_ms: number | null;
  performance_artist_id: string | null;
  song_id: string | null;
  song_title: string | null;
  media_url: string;
  media_type: MediaType;
  thumbnail_url: string | null;
  caption: string | null;
  captured_at: string | null;
  capture_source: string | null;
  created_at: string;
  updated_at: string;
  // Imported clips (20261028040100_social_import.sql); absent on older rows.
  source?: 'upload' | 'instagram' | 'tiktok' | 'youtube';
  external_url?: string | null;
  external_id?: string | null;
  external_author_handle?: string | null;
  external_author_name?: string | null;
  external_author_url?: string | null;
  external_published_at?: string | null;
}

export interface PostWithSetlist extends Post {
  resolved_song_id: string | null;
  resolved_song_title: string | null;
  resolved_performer_id: string | null;
  actor_name: string | null;
  actor_image_url: string | null;
  actor_type: SubjectType | null;
  profiles?: Pick<Profile, 'id' | 'username' | 'display_name' | 'avatar_url'> | null;
}

export interface PostWithRelations extends Post {
  profiles?: Pick<Profile, 'id' | 'username' | 'display_name' | 'avatar_url'> | null;
  events?: Event | null;
}

export interface Song {
  id: string;
  title: string;
  artist_id: string | null;
  created_at: string;
}

export interface EventSetlistEntry {
  event_id: string;
  ordinal: number;
  performer_artist_id: string | null;
  song_id: string | null;
  song_title: string | null;
  starts_offset_ms: number | null;
  ends_offset_ms: number | null;
  created_at: string;
  // 'manual' (managers), 'setlistfm' (pipeline fallback, needs attribution)
  // or 'audience' (an approved setlist_proposals row; created_by = proposer).
  source?: string | null;
  source_url?: string | null;
  created_by?: string | null;
}

export interface ManagedEntity {
  subject_id: string;
  role: 'owner' | 'admin' | 'editor' | 'moderator';
  type: SubjectType;
  profile?: Profile; // Only if type is user
  artist?: Artist; // Only if type is artist
  venue?: VenuePlace; // Only if type is venue
}

export interface AuthState {
  user: User | null;
  profile: Profile | null;
  loading: boolean;
}

/** hidden_posts: a moment the signed-in person hid from their own view. */
export interface HiddenPost {
  profile_id: string;
  post_id: string;
  created_at: string;
}
