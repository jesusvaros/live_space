import type { EventSetlistEntry } from '../../lib/types';
import { songSegmentAt, type ClipKind, type ConcertTimeline, type Placement, type TimelineMoment } from './concertTimeline';

// The concert page's reel: every moment of the concert (videos and photos),
// one after another in the order they happened, each with the song that was
// playing. Pure (no React, no Supabase) so the reel and the tests share the
// same rules. The order and the song boundaries come from concertTimeline.

export type ReelSong = {
  ordinal: number;
  songId: string | null;
  title: string;
  // true: nobody tagged this moment; the song is the one we estimate was
  // playing at its hour.
  estimated: boolean;
};

export type ReelItem = {
  id: string;
  moment: TimelineMoment;
  kind: ClipKind;
  // Concert time (epoch ms). null: no usable hour and no song to place it by.
  at: number | null;
  placement: Placement | 'none';
  song: ReelSong | null;
};

export type ReelFilter = 'all' | 'videos' | 'photos';

/** A photo stays this long before the reel moves on by itself. */
export const PHOTO_MS = 5000;
/** A photo on screen this long counts as seen (post_views). */
export const PHOTO_VIEW_MS = 2500;
/** A video that played this long lets the next one fetch its first bytes. */
export const WARM_AFTER_SEC = 1.5;
/** Slides further than this from a jump's start are reached without the slide animation. */
export const SMOOTH_JUMP_MAX = 2;

/**
 * Every moment in concert order: the ones with an hour (or a song to place
 * them by) as the timeline has them, then the ones we cannot place.
 */
export const buildReel = (
  timeline: Pick<ConcertTimeline, 'clips' | 'segments' | 'unplaced'>,
  setlist: readonly EventSetlistEntry[] = [],
): ReelItem[] => {
  const tagged = new Map<string, ReelSong>();
  for (const entry of setlist) {
    if (!entry.song_id || tagged.has(entry.song_id)) continue;
    tagged.set(entry.song_id, {
      ordinal: entry.ordinal,
      songId: entry.song_id,
      title: entry.song_title || 'Canción sin título',
      estimated: false,
    });
  }
  const items: ReelItem[] = timeline.clips.map(clip => {
    const own = clip.moment.songId ? tagged.get(clip.moment.songId) : undefined;
    const segment = own ? null : songSegmentAt(timeline.segments, clip.start);
    return {
      id: clip.id,
      moment: clip.moment,
      kind: clip.kind,
      at: clip.start,
      placement: clip.placement,
      song: own ?? (segment ? { ordinal: segment.ordinal, songId: segment.songId, title: segment.title, estimated: true } : null),
    };
  });
  for (const moment of timeline.unplaced) {
    items.push({
      id: moment.id,
      moment,
      kind: moment.external ? 'external' : moment.mediaType === 'image' ? 'photo' : 'video',
      at: null,
      placement: 'none',
      song: null,
    });
  }
  return items;
};

export const reelCounts = (items: readonly ReelItem[]) => {
  let photos = 0;
  for (const item of items) if (item.kind === 'photo') photos += 1;
  return { photos, videos: items.length - photos };
};

/** «Vídeos · Fotos» only makes sense when the concert has both. */
export const reelHasBothKinds = (items: readonly ReelItem[]) => {
  const { photos, videos } = reelCounts(items);
  return photos > 0 && videos > 0;
};

export const filterReel = (items: readonly ReelItem[], filter: ReelFilter): ReelItem[] =>
  filter === 'all'
    ? (items as ReelItem[])
    : items.filter(item => (filter === 'photos' ? item.kind === 'photo' : item.kind !== 'photo'));

/**
 * Where to stand after the list changed (a filter, new uploads, one removed):
 * on the same moment when it is still there, else on the first one at or
 * after its hour, else on the last one.
 */
export const reelIndexAfterChange = (
  items: readonly ReelItem[],
  previous: { id: string | null; at: number | null; index: number },
): number => {
  if (items.length === 0) return 0;
  const same = previous.id ? items.findIndex(item => item.id === previous.id) : -1;
  if (same >= 0) return same;
  if (previous.at !== null) {
    const next = items.findIndex(item => item.at !== null && item.at >= (previous.at as number));
    if (next >= 0) return next;
    // Everything timed is earlier: the last timed one, not the unplaced tail.
    for (let index = items.length - 1; index >= 0; index -= 1) if (items[index].at !== null) return index;
  }
  return Math.min(Math.max(previous.index, 0), items.length - 1);
};

/** Indexes where a new song starts (the film strip draws its number there). */
export const reelSongStarts = (items: readonly ReelItem[]): Set<number> => {
  const starts = new Set<number>();
  let last: number | null = null;
  items.forEach((item, index) => {
    const ordinal = item.song?.ordinal ?? null;
    if (ordinal !== null && ordinal !== last) starts.add(index);
    last = ordinal;
  });
  return starts;
};

/** The first moment of a song (a tap in the setlist), else -1. */
export const reelIndexOfSong = (items: readonly ReelItem[], songId: string) =>
  items.findIndex(item => item.song?.songId === songId);

/**
 * Fill the frame (cropping a little) or show the whole picture over its
 * blurred copy: filling wins while it hides less than `maxCrop` of it.
 */
export const reelFit = (
  width: number | null | undefined,
  height: number | null | undefined,
  frameAspect: number,
  maxCrop = 0.22,
): 'cover' | 'contain' => {
  if (!width || !height || !Number.isFinite(frameAspect) || frameAspect <= 0) return 'cover';
  const aspect = width / height;
  const shown = Math.min(aspect / frameAspect, frameAspect / aspect);
  return 1 - shown <= maxCrop ? 'cover' : 'contain';
};

/**
 * What a <video> of the reel may download. The one on screen: everything
 * while the reel plays, its first bytes while the reel is only peeking in,
 * nothing while it is off screen. The next one waits (not mounted: null)
 * until the one on screen can play by itself, then fetches its first bytes.
 */
export const reelVideoPreload = (state: {
  isActive: boolean;
  inView: boolean;
  near: boolean;
  activeWarm: boolean;
}): 'auto' | 'metadata' | 'none' | null => {
  if (state.isActive) return state.inView ? 'auto' : state.near ? 'metadata' : 'none';
  return state.inView && state.activeWarm ? 'metadata' : null;
};

/** "23:22" */
export const reelClock = (at: number | null) =>
  at === null ? '' : new Date(at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

export const reelHandle = (moment: Pick<TimelineMoment, 'userName'>) => {
  const name = (moment.userName || '').trim();
  return name ? (name.startsWith('@') ? name : `@${name}`) : '@anónimo';
};
