import { describe, expect, it } from 'vitest';
import type { EventSetlistEntry } from '../../lib/types';
import { buildConcertTimeline, type TimelineMoment } from './concertTimeline';
import {
  buildReel,
  filterReel,
  reelCounts,
  reelFit,
  reelHasBothKinds,
  reelIndexAfterChange,
  reelIndexOfSong,
  reelSongStarts,
  reelVideoPreload,
} from './reelItems';

const STARTS = '2026-10-24T20:00:00.000Z';
const ENDS = '2026-10-24T22:00:00.000Z';
const at = (minutes: number) => new Date(new Date(STARTS).getTime() + minutes * 60_000).toISOString();

const song = (ordinal: number, title: string): EventSetlistEntry => ({
  event_id: 'e',
  ordinal,
  performer_artist_id: null,
  song_id: `s${ordinal}`,
  song_title: title,
  starts_offset_ms: (ordinal - 1) * 10 * 60_000,
  ends_offset_ms: null,
  created_at: STARTS,
});

const moment = (id: string, minutes: number | null, options: Partial<TimelineMoment> = {}): TimelineMoment => ({
  id,
  userId: 'ana',
  userName: 'ana',
  mediaType: 'video',
  mediaUrl: `https://x/${id}.mp4`,
  thumbnailUrl: null,
  capturedAt: minutes === null ? null : at(minutes),
  createdAt: at(300),
  songId: null,
  durationSec: 10,
  ...options,
});

const setlist = [song(1, 'Uno'), song(2, 'Dos'), song(3, 'Tres')];

const reelOf = (moments: TimelineMoment[]) =>
  buildReel(buildConcertTimeline({ moments, setlist, startsAt: STARTS, endsAt: ENDS }), setlist);

describe('buildReel', () => {
  it('puts videos and photos together in the order they happened', () => {
    const reel = reelOf([
      moment('c', 25),
      moment('a', 2, { mediaType: 'image' }),
      moment('b', 12),
    ]);
    expect(reel.map(item => item.id)).toEqual(['a', 'b', 'c']);
    expect(reel.map(item => item.kind)).toEqual(['photo', 'video', 'video']);
  });

  it('names the song a moment was tagged with, else the one playing at its hour', () => {
    const reel = reelOf([moment('a', 2), moment('b', 12, { songId: 's3' })]);
    expect(reel[0].song).toMatchObject({ ordinal: 1, title: 'Uno', estimated: true });
    expect(reel[1].song).toMatchObject({ ordinal: 3, title: 'Tres', estimated: false });
  });

  it('leaves the moments without hour or song for the end, without a song', () => {
    const reel = reelOf([moment('late', null), moment('a', 2)]);
    expect(reel.map(item => item.id)).toEqual(['a', 'late']);
    expect(reel[1]).toMatchObject({ at: null, placement: 'none', song: null });
  });
});

describe('filters', () => {
  const reel = reelOf([moment('a', 2, { mediaType: 'image' }), moment('b', 12), moment('c', 25, { mediaType: 'image' })]);

  it('counts each kind and offers the switch only with both', () => {
    expect(reelCounts(reel)).toEqual({ photos: 2, videos: 1 });
    expect(reelHasBothKinds(reel)).toBe(true);
    expect(reelHasBothKinds(filterReel(reel, 'photos'))).toBe(false);
  });

  it('keeps the order inside a filter', () => {
    expect(filterReel(reel, 'photos').map(item => item.id)).toEqual(['a', 'c']);
    expect(filterReel(reel, 'videos').map(item => item.id)).toEqual(['b']);
    expect(filterReel(reel, 'all')).toBe(reel);
  });

  it('stays on the same moment after a change, else on the next one in time', () => {
    const photos = filterReel(reel, 'photos');
    expect(reelIndexAfterChange(photos, { id: 'c', at: reel[2].at, index: 2 })).toBe(1);
    // «b» (a video) is gone from «Fotos»: the photo right after it.
    expect(reelIndexAfterChange(photos, { id: 'b', at: reel[1].at, index: 1 })).toBe(1);
    const videos = filterReel(reel, 'videos');
    // Nothing later: the last one.
    expect(reelIndexAfterChange(videos, { id: 'c', at: reel[2].at, index: 2 })).toBe(0);
    expect(reelIndexAfterChange([], { id: 'c', at: 1, index: 2 })).toBe(0);
  });
});

describe('song markers', () => {
  it('marks the first moment of every song', () => {
    const reel = reelOf([moment('a', 2), moment('b', 4), moment('c', 12), moment('d', 22), moment('late', null)]);
    expect([...reelSongStarts(reel)]).toEqual([0, 2, 3]);
    expect(reelIndexOfSong(reel, 's2')).toBe(2);
    expect(reelIndexOfSong(reel, 'nope')).toBe(-1);
  });
});

describe('reelFit', () => {
  const frame = 390 / 590;
  it('fills the frame with a vertical clip and shows a horizontal one whole', () => {
    expect(reelFit(720, 1280, frame)).toBe('cover');
    expect(reelFit(542, 720, frame)).toBe('cover');
    expect(reelFit(1280, 720, frame)).toBe('contain');
    expect(reelFit(null, null, frame)).toBe('cover');
  });
});

describe('reelVideoPreload', () => {
  it('downloads the clip on screen only while the reel is watched', () => {
    expect(reelVideoPreload({ isActive: true, inView: true, near: true, activeWarm: false })).toBe('auto');
    expect(reelVideoPreload({ isActive: true, inView: false, near: true, activeWarm: false })).toBe('metadata');
    expect(reelVideoPreload({ isActive: true, inView: false, near: false, activeWarm: false })).toBe('none');
  });

  it('mounts the next clip only once the one on screen plays by itself', () => {
    expect(reelVideoPreload({ isActive: false, inView: true, near: true, activeWarm: false })).toBeNull();
    expect(reelVideoPreload({ isActive: false, inView: true, near: true, activeWarm: true })).toBe('metadata');
    expect(reelVideoPreload({ isActive: false, inView: false, near: true, activeWarm: true })).toBeNull();
  });
});
