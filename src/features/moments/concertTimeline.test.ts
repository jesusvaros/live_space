import { describe, expect, it } from 'vitest';
import type { EventSetlistEntry } from '../../lib/types';
import { songAtTime } from '../../lib/songAssignment';
import {
  buildConcertTimeline,
  buildSongSegments,
  DEFAULT_VIDEO_SEC,
  ESTIMATED_SONG_MS,
  PHOTO_SEC,
  songSegmentAt,
  type TimelineMoment,
} from './concertTimeline';

const STARTS = '2026-10-10T20:00:00.000Z';
const ENDS = '2026-10-10T22:00:00.000Z';
const T0 = new Date(STARTS).getTime();
const at = (minutes: number, seconds = 0) => new Date(T0 + minutes * 60_000 + seconds * 1000).toISOString();
const ms = (minutes: number, seconds = 0) => T0 + minutes * 60_000 + seconds * 1000;

let seq = 0;
const moment = (overrides: Partial<TimelineMoment>): TimelineMoment => {
  seq += 1;
  return {
    id: `m${seq}`,
    userId: 'u-lucia',
    userName: 'lucia',
    mediaType: 'video',
    mediaUrl: `https://cdn.test/${seq}.mp4`,
    thumbnailUrl: null,
    capturedAt: at(10),
    createdAt: `2026-10-11T10:00:${String(seq % 60).padStart(2, '0')}.000Z`,
    songId: null,
    durationSec: 20,
    likes: 0,
    ...overrides,
  };
};

const setlistEntry = (ordinal: number, overrides: Partial<EventSetlistEntry> = {}): EventSetlistEntry => ({
  event_id: 'e1',
  ordinal,
  performer_artist_id: null,
  song_id: `s${ordinal}`,
  song_title: `Canción ${ordinal}`,
  starts_offset_ms: null,
  ends_offset_ms: null,
  created_at: STARTS,
  ...overrides,
});

describe('buildConcertTimeline', () => {
  it('places every clip at its capture time, in order', () => {
    const timeline = buildConcertTimeline({
      startsAt: STARTS,
      endsAt: ENDS,
      moments: [
        moment({ id: 'a', userId: 'u-lucia', userName: 'lucia', capturedAt: at(10) }),
        moment({ id: 'b', userId: 'u-me', userName: 'yo', capturedAt: at(5) }),
        moment({ id: 'c', userId: 'u-pablo', userName: 'pablo', capturedAt: at(12), durationSec: null }),
        moment({ id: 'd', userId: 'u-lucia', userName: 'lucia', capturedAt: at(30) }),
      ],
    });
    expect(timeline.clips.map(clip => clip.id)).toEqual(['b', 'a', 'c', 'd']);
    const pablo = timeline.clips.find(clip => clip.id === 'c')!;
    expect(pablo.end - pablo.start).toBe(DEFAULT_VIDEO_SEC * 1000);
    expect(timeline.start).toBe(ms(5));
    expect(timeline.end).toBe(ms(30, 20));
  });

  it('shows photos as ~3 s stills at their capture time', () => {
    const timeline = buildConcertTimeline({
      startsAt: STARTS,
      moments: [moment({ id: 'p', mediaType: 'image', capturedAt: at(20), durationSec: null })],
    });
    const [photo] = timeline.clips;
    expect(photo.kind).toBe('photo');
    expect(photo.start).toBe(ms(20));
    expect(photo.end - photo.start).toBe(PHOTO_SEC * 1000);
  });

  it('places a moment without capture time by its song, and lists the rest after the timeline', () => {
    const setlist = [setlistEntry(1, { starts_offset_ms: 0 }), setlistEntry(2, { starts_offset_ms: 5 * 60_000 })];
    const timeline = buildConcertTimeline({
      startsAt: STARTS,
      setlist,
      moments: [
        moment({ id: 'timed', capturedAt: at(1) }),
        moment({ id: 'by-song', capturedAt: null, songId: 's2' }),
        moment({ id: 'lost', capturedAt: null, songId: null }),
      ],
    });
    const bySong = timeline.clips.find(clip => clip.id === 'by-song')!;
    expect(bySong.placement).toBe('song');
    expect(bySong.start).toBe(ms(5));
    expect(timeline.unplaced.map(item => item.id)).toEqual(['lost']);
  });

  it('treats a capture time far from the concert as missing when others agree with the date', () => {
    const timeline = buildConcertTimeline({
      startsAt: STARTS,
      endsAt: ENDS,
      moments: [
        moment({ id: 'ok', capturedAt: at(10) }),
        moment({ id: 'wrong-clock', capturedAt: '2026-10-01T12:00:00.000Z' }),
      ],
    });
    expect(timeline.clips.map(clip => clip.id)).toEqual(['ok']);
    expect(timeline.unplaced.map(item => item.id)).toEqual(['wrong-clock']);
  });

  it('trusts the phones when no moment falls on the concert date', () => {
    const timeline = buildConcertTimeline({
      startsAt: STARTS,
      endsAt: ENDS,
      moments: [
        moment({ id: 'a', capturedAt: '2026-10-29T15:03:11.000Z' }),
        moment({ id: 'b', capturedAt: null }),
      ],
    });
    expect(timeline.clips.map(clip => clip.id)).toEqual(['a']);
    expect(timeline.unplaced.map(item => item.id)).toEqual(['b']);
  });
});

describe('song segments', () => {
  it('uses the setlist offsets when they exist', () => {
    const segments = buildSongSegments(
      [
        setlistEntry(1, { starts_offset_ms: 0 }),
        setlistEntry(2, { starts_offset_ms: 4 * 60_000, ends_offset_ms: 7 * 60_000 }),
        setlistEntry(3, { starts_offset_ms: 8 * 60_000 }),
      ],
      [],
      STARTS,
      ENDS,
    );
    expect(segments.map(segment => [segment.start - T0, segment.end - T0, segment.estimated])).toEqual([
      [0, 4 * 60_000, false],
      [4 * 60_000, 7 * 60_000, false],
      [8 * 60_000, 8 * 60_000 + ESTIMATED_SONG_MS, true],
    ]);
  });

  it('estimates boundaries from tagged moments', () => {
    const segments = buildSongSegments(
      [setlistEntry(1), setlistEntry(2), setlistEntry(3), setlistEntry(4), setlistEntry(5)],
      [
        { at: ms(10), end: ms(11), songId: 's2' },
        { at: ms(13), end: ms(14), songId: 's2' },
        { at: ms(20), end: ms(21), songId: 's3' },
        { at: ms(30), end: ms(31), songId: 's5' },
      ],
      STARTS,
      ENDS,
    );
    expect(segments.every(segment => segment.estimated)).toBe(true);
    const [one, two, three, four, five] = segments;
    expect(two.start).toBe(ms(10));
    // Midpoint of the silence between song 2 (ends 14:00) and song 3 (20:00).
    expect(two.end).toBe(ms(17));
    expect(three.start).toBe(ms(17));
    // Song 4 has no moments: it fills the gap between song 3 and song 5.
    expect(three.end).toBe(ms(21));
    expect(four).toMatchObject({ start: ms(21), end: ms(30) });
    expect(five.start).toBe(ms(30));
    expect(one).toMatchObject({ start: ms(10) - ESTIMATED_SONG_MS, end: ms(10) });
    expect(songSegmentAt(segments, ms(25))?.ordinal).toBe(4);
  });

  it('spreads songs over the show like songAtTime when nothing is tagged', () => {
    const setlist = [setlistEntry(1), setlistEntry(2), setlistEntry(3), setlistEntry(4)];
    const segments = buildSongSegments(setlist, [], STARTS, ENDS);
    for (const minute of [1, 29, 31, 70, 119]) {
      const expected = songAtTime(setlist, new Date(ms(minute)), STARTS, ENDS);
      expect(songSegmentAt(segments, ms(minute))?.ordinal).toBe(expected?.ordinal);
    }
  });

  it('has no segments without a setlist', () => {
    expect(buildSongSegments([], [], STARTS, ENDS)).toEqual([]);
  });
});
