import { describe, expect, it } from 'vitest';
import type { EventListItem } from '../../events/types';
import type { TimelineMoment } from '../concertTimeline';
import {
  eventDay,
  fromPostRow,
  fromTimelineMoment,
  indexAfterChange,
  isCurrentPage,
  momentFull,
  momentStill,
  momentWatermark,
  momentWhen,
  targetPath,
  type MomentRow,
} from './viewerMoments';
import { viewerWindow } from './viewerStore';

const row = (over: Partial<MomentRow> = {}): MomentRow => ({
  id: 'p1',
  user_id: 'u1',
  event_id: 'e1',
  media_type: 'video',
  media_url: 'https://cdn.test/v.mp4',
  thumbnail_url: 'https://cdn.test/v.jpg',
  caption: '  Desde la valla ',
  captured_at: '2026-10-03T21:39:00Z',
  created_at: '2026-10-04T10:00:00Z',
  song_title: null,
  resolved_song_title: 'Canción',
  profiles: { username: 'lucia', display_name: 'Lucía', avatar_url: 'https://cdn.test/a.webp' },
  events: { id: 'e1', name: 'Frisbi en Fun Club', starts_at: '2026-10-03T19:00:00Z', venue_place: { id: 'v1', name: 'Fun Club' } },
  ...over,
});

const card = {
  id: 'e1',
  name: 'FRISBI + AGUA DE MADRID',
  starts_at: '2026-10-03T19:00:00Z',
  venue_place: { id: 'v1', name: 'Fun Club' },
  event_artists: [
    { artist: { id: 'a1', name: 'Frisbi' } },
    { artist: { id: 'a2', name: 'Agua de Madrid' } },
    { artist: { id: 'a1', name: 'Frisbi' } },
    { artist: null },
  ],
} as unknown as EventListItem;

describe('fromPostRow', () => {
  it('reads who, what and where from the row itself', () => {
    const moment = fromPostRow(row());
    expect(moment).toMatchObject({
      id: 'p1',
      mediaType: 'video',
      author: '@lucia',
      caption: 'Desde la valla',
      capturedAt: '2026-10-03T21:39:00Z',
      songTitle: 'Canción',
      external: null,
    });
    expect(moment.event).toEqual({
      id: 'e1',
      title: 'Frisbi en Fun Club',
      startsAt: '2026-10-03T19:00:00Z',
      artists: [],
      venue: { id: 'v1', name: 'Fun Club' },
    });
  });

  it('takes the lineup from the concert card, without repeats', () => {
    const moment = fromPostRow(row(), card);
    expect(moment.event?.title).toBe('FRISBI + AGUA DE MADRID');
    expect(moment.event?.artists).toEqual([{ id: 'a1', name: 'Frisbi' }, { id: 'a2', name: 'Agua de Madrid' }]);
  });

  it('falls back to the display name, the upload time and no concert', () => {
    const moment = fromPostRow(row({ profiles: { display_name: 'Lucía' }, captured_at: null, event_id: null, events: null, media_type: 'image' }));
    expect(moment.author).toBe('Lucía');
    expect(moment.capturedAt).toBe('2026-10-04T10:00:00Z');
    expect(moment.event).toBeNull();
    expect(moment.mediaType).toBe('image');
  });

  it('keeps an imported clip as external', () => {
    expect(fromPostRow(row({ source: 'instagram', external_url: 'https://instagram.com/p/x' })).external).not.toBeNull();
    expect(fromPostRow(row({ source: 'upload' })).external).toBeNull();
  });
});

describe('fromTimelineMoment', () => {
  const moment: TimelineMoment = {
    id: 't1',
    userId: 'u2',
    userName: 'pepe',
    mediaType: 'image',
    mediaUrl: 'https://cdn.test/p.jpg',
    thumbnailUrl: null,
    capturedAt: null,
    createdAt: '2026-10-04T10:00:00Z',
    songId: null,
  };

  it('works without the row it came from', () => {
    expect(fromTimelineMoment(moment)).toMatchObject({ id: 't1', author: '@pepe', capturedAt: '2026-10-04T10:00:00Z', event: null });
    expect(fromTimelineMoment(moment, card).event?.id).toBe('e1');
  });

  it('brings the ♥ count of the concert, which a plain row does not have', () => {
    expect(fromTimelineMoment({ ...moment, likes: 7 }).likes).toBe(7);
    expect(fromTimelineMoment({ ...moment, likes: 7, post: row() as unknown as TimelineMoment['post'] }).likes).toBe(7);
    expect(fromPostRow(row()).likes).toBeNull();
  });

  it('reads the ♥ count and whether yours is in it from a v_post_cards row', () => {
    expect(fromPostRow(row({ like_count: 3, liked_by_me: true }))).toMatchObject({ likes: 3, likedAtLoad: true });
    expect(fromPostRow(row({ like_count: 0, liked_by_me: false }))).toMatchObject({ likes: 0, likedAtLoad: false });
    // An older cached row: no number, nothing to subtract.
    expect(fromPostRow(row())).toMatchObject({ likes: null, likedAtLoad: false });
  });

  it('keeps the count and "liked when loaded" from the same source', () => {
    // The concert counted 7 with yours in it; its row says nothing.
    expect(fromTimelineMoment({ ...moment, likes: 7, likedByMe: true, post: row() as unknown as TimelineMoment['post'] }))
      .toMatchObject({ likes: 7, likedAtLoad: true });
    // The row has its own number: that pair wins, never one from each.
    expect(fromTimelineMoment({ ...moment, likes: 7, likedByMe: true, post: row({ like_count: 2, liked_by_me: false }) as unknown as TimelineMoment['post'] }))
      .toMatchObject({ likes: 2, likedAtLoad: false });
    expect(fromTimelineMoment({ ...moment, likes: 7, likedByMe: true })).toMatchObject({ likes: 7, likedAtLoad: true });
  });

  it('prefers the row when there is one', () => {
    const withPost = { ...moment, post: row({ profiles: null }) as unknown as TimelineMoment['post'] };
    const result = fromTimelineMoment(withPost);
    expect(result.id).toBe('p1');
    expect(result.author).toBe('@pepe');
    expect(result.event?.id).toBe('e1');
  });
});

describe('viewerWindow', () => {
  const list = Array.from({ length: 300 }, (_, index) => index);

  it('keeps a short list whole', () => {
    expect(viewerWindow([1, 2, 3], 2)).toEqual({ items: [1, 2, 3], index: 2 });
    expect(viewerWindow([1, 2, 3], 9)).toEqual({ items: [1, 2, 3], index: 2 });
  });

  it('cuts a long one around the moment opened', () => {
    const middle = viewerWindow(list, 150, 100);
    expect(middle.items).toHaveLength(100);
    expect(middle.items[middle.index]).toBe(150);
    const start = viewerWindow(list, 3, 100);
    expect(start.items[0]).toBe(0);
    expect(start.items[start.index]).toBe(3);
    const end = viewerWindow(list, 299, 100);
    expect(end.items.at(-1)).toBe(299);
    expect(end.items[end.index]).toBe(299);
  });
});

describe('indexAfterChange', () => {
  it('stays on the same moment', () => {
    expect(indexAfterChange(['a', 'b', 'c'], 'c', 1)).toBe(2);
  });
  it('takes the place of a removed one, or the last', () => {
    expect(indexAfterChange(['a', 'c'], 'b', 1)).toBe(1);
    expect(indexAfterChange(['a'], 'c', 2)).toBe(0);
    expect(indexAfterChange([], 'c', 2)).toBe(0);
  });
});

describe('pictures', () => {
  it('shows the stored thumbnail first', () => {
    expect(momentStill({ mediaType: 'video', mediaUrl: 'v.mp4', thumbUrl: 't.jpg' })).toBe('t.jpg');
    expect(momentStill({ mediaType: 'video', mediaUrl: 'v.mp4', thumbUrl: null })).toBe('');
    expect(momentStill({ mediaType: 'image', mediaUrl: 'https://res.cloudinary.com/x/image/upload/v1/a.jpg', thumbUrl: null }))
      .toBe('https://res.cloudinary.com/x/image/upload/w_360,c_limit,q_auto,f_auto/v1/a.jpg');
  });
  it('asks for a screen-sized photo', () => {
    expect(momentFull({ mediaUrl: 'https://res.cloudinary.com/x/image/upload/v1/a.jpg' })).toContain('w_1600');
    expect(momentFull({ mediaUrl: 'https://cdn.test/a.jpg' })).toBe('https://cdn.test/a.jpg');
  });
});

describe('labels', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  it('says when, with the year only when it is another one', () => {
    expect(momentWhen('2026-10-03T12:39:00Z', now)).toMatch(/^sáb 3 oct · \d{2}:39$/);
    expect(momentWhen('2025-10-03T12:39:00Z', now)).toContain('2025');
    expect(momentWhen(null, now)).toBe('');
    expect(momentWhen('nope', now)).toBe('');
  });
  it('writes the credit for the picture: the handle and the app, nothing on an imported clip', () => {
    expect(momentWatermark({ author: '@lucia', external: null })).toBe('@lucia · Live Space');
    expect(momentWatermark({ author: null, external: null })).toBe('Live Space');
    expect(momentWatermark(fromPostRow(row({ source: 'instagram', external_url: 'https://instagram.com/p/x' })))).toBe('');
  });
  it('names the concert day', () => {
    expect(eventDay('2026-10-03T12:00:00Z', now)).toBe('3 oct');
    expect(eventDay('2025-10-03T12:00:00Z', now)).toContain('2025');
    expect(eventDay(undefined, now)).toBe('');
  });
});

describe('links', () => {
  it('knows the page of each thing', () => {
    expect(targetPath({ kind: 'event', id: 'e1' })).toBe('/event/e1');
    expect(targetPath({ kind: 'artist', id: 'a1' })).toBe('/tabs/artist/a1');
    expect(targetPath({ kind: 'venue', id: 'v1' })).toBe('/tabs/venue/v1');
    expect(targetPath({ kind: 'profile', id: 'u1' })).toBe('/profile/u1');
  });
  it('spots the page already underneath', () => {
    expect(isCurrentPage({ kind: 'event', id: 'e1' }, '/event/e1')).toBe(true);
    expect(isCurrentPage({ kind: 'event', id: 'e1' }, '/event/e2')).toBe(false);
    expect(isCurrentPage({ kind: 'artist', id: 'a1' }, '/tabs/artist/a1/')).toBe(true);
    expect(isCurrentPage({ kind: 'venue', id: 'v1' }, '/tabs/venue/v1')).toBe(true);
    expect(isCurrentPage({ kind: 'profile', id: 'u1' }, '/profile/u1')).toBe(true);
    expect(isCurrentPage({ kind: 'profile', id: 'u1' }, '/tabs/profile')).toBe(false);
  });
});
