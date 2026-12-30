import type { EventListItem } from '../../events/types';
import type { TimelineMoment } from '../concertTimeline';
import { cloudinaryResized } from '../../photos/photoAlbums';
import type { ExternalMomentPost } from '../../socialImport';

// What the moment viewer shows, whatever screen opened it. Pure (no React, no
// Supabase): the grids build the list they already have on screen, so opening
// a moment asks the network for nothing but the picture itself.

export type ViewerLink = { id: string; name: string };

export type ViewerEvent = {
  id: string;
  title: string;
  startsAt: string | null;
  artists: ViewerLink[];
  venue: { id: string | null; name: string } | null;
};

export type ViewerMoment = {
  id: string;
  mediaType: 'image' | 'video';
  mediaUrl: string;
  thumbUrl: string | null;
  caption: string | null;
  userId: string | null;
  // "@lucia", else a display name.
  author: string | null;
  avatarUrl: string | null;
  capturedAt: string | null;
  songTitle: string | null;
  // ♥ count as the list it came from loaded it; null when that list has none.
  likes: number | null;
  // Whether that count already included the viewer's own ♥ (see likesShown).
  likedAtLoad: boolean;
  // Imported Instagram / TikTok / YouTube clip: plays on its platform.
  external: ExternalMomentPost | null;
  event: ViewerEvent | null;
};

/** A v_post_cards row (or anything with its fields). */
export type MomentRow = ExternalMomentPost & {
  id: string;
  user_id?: string | null;
  event_id?: string | null;
  media_type?: string | null;
  media_url?: string | null;
  thumbnail_url?: string | null;
  caption?: string | null;
  captured_at?: string | null;
  created_at?: string | null;
  song_title?: string | null;
  resolved_song_title?: string | null;
  like_count?: number | null;
  liked_by_me?: boolean | null;
  profiles?: { username?: string | null; display_name?: string | null; avatar_url?: string | null } | null;
  events?: {
    id?: string;
    name?: string | null;
    city?: string | null;
    starts_at?: string | null;
    venue_place?: { id?: string | null; name?: string | null } | null;
  } | null;
};

// As isExternalPost (socialImport), without pulling its components in here.
const EXTERNAL_SOURCES = ['instagram', 'tiktok', 'youtube'];

const authorOf = (profile: MomentRow['profiles']) =>
  profile?.username ? `@${profile.username}` : profile?.display_name?.trim() || null;

/** The concert of a moment: the full card when we have it (lineup), else what the row embeds. */
export const viewerEvent = (row: Pick<MomentRow, 'event_id' | 'events'>, card?: EventListItem | null): ViewerEvent | null => {
  const id = card?.id || row.event_id || row.events?.id;
  if (!id) return null;
  const artists: ViewerLink[] = [];
  for (const entry of card?.event_artists || []) {
    const artist = entry.artist;
    if (artist?.id && artist.name && !artists.some(known => known.id === artist.id)) artists.push({ id: artist.id, name: artist.name });
  }
  const venue = card?.venue_place ?? row.events?.venue_place ?? null;
  return {
    id,
    // Empty when nothing names it (the link then just says «Ver concierto»).
    title: card?.name || row.events?.name || '',
    startsAt: card?.starts_at || row.events?.starts_at || null,
    artists,
    venue: venue?.name ? { id: venue.id ?? null, name: venue.name } : null,
  };
};

export const fromPostRow = (row: MomentRow, card?: EventListItem | null): ViewerMoment => ({
  id: row.id,
  mediaType: row.media_type === 'video' ? 'video' : 'image',
  mediaUrl: row.media_url || '',
  thumbUrl: row.thumbnail_url || null,
  caption: row.caption?.trim() || null,
  userId: row.user_id ?? null,
  author: authorOf(row.profiles),
  avatarUrl: row.profiles?.avatar_url ?? null,
  capturedAt: row.captured_at || row.created_at || null,
  songTitle: row.resolved_song_title || row.song_title || null,
  likes: typeof row.like_count === 'number' ? row.like_count : null,
  likedAtLoad: row.liked_by_me === true,
  external: row.source && EXTERNAL_SOURCES.includes(row.source) ? row : null,
  event: viewerEvent(row, card),
});

/** A moment of the concert page (its timeline), with that concert as context. */
export const fromTimelineMoment = (moment: TimelineMoment, card?: EventListItem | null): ViewerMoment => {
  if (moment.post) {
    const row = moment.post as unknown as MomentRow;
    const base = fromPostRow(row, card);
    // The concert counts its own likes; a row of v_post_cards brings its own.
    const fromRow = base.likes !== null;
    return {
      ...base,
      likes: fromRow ? base.likes : moment.likes ?? null,
      likedAtLoad: fromRow ? base.likedAtLoad : moment.likedByMe === true,
      author: base.author ?? (moment.userName ? `@${moment.userName}` : null),
      avatarUrl: base.avatarUrl ?? moment.avatarUrl ?? null,
    };
  }
  return {
    id: moment.id,
    mediaType: moment.mediaType,
    mediaUrl: moment.mediaUrl,
    thumbUrl: moment.thumbnailUrl,
    caption: null,
    userId: moment.userId || null,
    author: moment.userName ? `@${moment.userName}` : null,
    avatarUrl: moment.avatarUrl ?? null,
    capturedAt: moment.capturedAt || moment.createdAt || null,
    songTitle: null,
    likes: moment.likes ?? null,
    likedAtLoad: moment.likedByMe === true,
    external: null,
    event: card ? viewerEvent({ event_id: card.id }, card) : null,
  };
};

/**
 * Where to stand after the list changed (a moment deleted): on the same
 * moment while it is there, else on the one that took its place.
 */
export const indexAfterChange = (ids: readonly string[], currentId: string | null, previousIndex: number) => {
  const keep = currentId ? ids.indexOf(currentId) : -1;
  if (keep >= 0) return keep;
  return Math.min(Math.max(0, previousIndex), Math.max(0, ids.length - 1));
};

/**
 * Still picture of a moment, shown at once under the full photo or the video:
 * the stored thumbnail first (the grid the person came from has just loaded
 * it), else a small copy of the photo.
 */
export const momentStill = (moment: Pick<ViewerMoment, 'mediaType' | 'mediaUrl' | 'thumbUrl'>, width = 360) => {
  if (moment.thumbUrl) return moment.thumbUrl;
  return moment.mediaType === 'video' ? '' : cloudinaryResized(moment.mediaUrl, width);
};

/** Screen-sized copy of a photo (never the original upload). */
export const momentFull = (moment: Pick<ViewerMoment, 'mediaUrl'>, width = 1600) => cloudinaryResized(moment.mediaUrl, width);

/** "sáb 3 oct · 23:39"; the year too when it is not this one. */
export const momentWhen = (iso: string | null | undefined, now = new Date()) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = date
    .toLocaleDateString('es-ES', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    })
    .replace(/[.,]/g, '');
  const clock = date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return `${day} · ${clock}`;
};

/** "3 oct" (with the year when it is not this one): the concert's day. */
export const eventDay = (iso: string | null | undefined, now = new Date()) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date
    .toLocaleDateString('es-ES', {
      day: 'numeric',
      month: 'short',
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    })
    .replace(/\./g, '');
};

/**
 * The credit written on the picture itself, so a screenshot cropped to the
 * photo still says whose it is: "@lucia · Live Space".
 */
export const momentWatermark = (moment: Pick<ViewerMoment, 'author' | 'external'>) =>
  moment.external ? '' : [moment.author, 'Live Space'].filter(Boolean).join(' · ');

export type ViewerTarget = { kind: 'event' | 'artist' | 'venue' | 'profile'; id: string };

export const targetPath = (target: ViewerTarget) =>
  target.kind === 'event'
    ? `/event/${target.id}`
    : target.kind === 'artist'
      ? `/tabs/artist/${target.id}`
      : target.kind === 'venue'
        ? `/tabs/venue/${target.id}`
        : `/profile/${target.id}`;

/** The page under the viewer already is this concert / artist / venue / person. */
export const isCurrentPage = (target: ViewerTarget, pathname: string) => {
  const path = pathname.replace(/\/+$/, '');
  if (path === targetPath(target)) return true;
  // The same pages outside the tabs.
  return target.kind === 'profile' ? false : path === `/${target.kind}/${target.id}`;
};
