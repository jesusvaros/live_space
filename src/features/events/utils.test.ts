import { describe, expect, it } from 'vitest';

import { mapEventCard } from '../../data/eventQueries';
import { getEventCoverSources } from './utils';

const R2 = 'https://media.example.com/posters/v1/abc';
const FAN_PHOTO = 'https://res.cloudinary.com/demo/image/upload/w_640,h_720,c_limit/fans/momento.jpg';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'e1',
  name: 'Vetusta Morla',
  starts_at: '2026-10-01T19:00:00Z',
  city: 'Madrid',
  poster_thumb_url: `${R2}/w320.webp`,
  poster_url: `${R2}/w800.webp`,
  image_url: 'https://salagalileo.es/cartel.png',
  venue_place: { id: 'v1', name: 'Galileo Galilei', city: 'Madrid', image_url: 'https://salagalileo.es/sala.jpg' },
  event_artists: [
    { is_headliner: false, billing_order: 2, artist: { id: 'a2', name: 'Telonero', image_url: 'https://cdn.deezer.com/telonero.jpg' } },
    { is_headliner: true, billing_order: 1, artist: { id: 'a1', name: 'Vetusta Morla', image_url: 'https://cdn.deezer.com/vetusta.jpg' } },
  ],
  ...overrides,
});

describe('getEventCoverSources', () => {
  it("starts with the concert's own poster: thumbnail first in lists, card size first when big", () => {
    const event = mapEventCard(row());
    expect(getEventCoverSources(event).slice(0, 3)).toEqual([
      `${R2}/w320.webp`,
      `${R2}/w800.webp`,
      'https://salagalileo.es/cartel.png',
    ]);
    expect(getEventCoverSources(event, 'card')[0]).toBe(`${R2}/w800.webp`);
  });

  it("falls back to the headliner's own photo, then the venue's own image", () => {
    const event = mapEventCard(row());
    expect(getEventCoverSources(event).slice(3)).toEqual([
      'https://cdn.deezer.com/vetusta.jpg',
      'https://salagalileo.es/sala.jpg',
    ]);
  });

  it("without a poster: the artist's image, then the venue's", () => {
    const event = mapEventCard(row({ poster_thumb_url: null, poster_url: null, image_url: null }));
    expect(getEventCoverSources(event)).toEqual(['https://cdn.deezer.com/vetusta.jpg', 'https://salagalileo.es/sala.jpg']);
  });

  it("without a poster or an artist photo: the venue's image", () => {
    const event = mapEventCard(
      row({
        poster_thumb_url: null,
        poster_url: null,
        image_url: null,
        event_artists: [{ is_headliner: true, billing_order: 1, artist: { id: 'a1', name: 'Vetusta Morla', image_url: null } }],
      }),
    );
    expect(getEventCoverSources(event)).toEqual(['https://salagalileo.es/sala.jpg']);
  });

  it('with nothing of its own the list is empty: the caller draws the generated poster', () => {
    const event = mapEventCard(
      row({ poster_thumb_url: null, poster_url: null, image_url: null, venue_place: null, event_artists: [] }),
    );
    expect(getEventCoverSources(event)).toEqual([]);
  });

  it('never offers a fan photo, whatever the row carries about moments', () => {
    const event = mapEventCard(
      row({
        poster_thumb_url: null,
        poster_url: null,
        image_url: null,
        venue_place: null,
        event_artists: [],
        fan_cover_image_url: FAN_PHOTO,
        latest_thumbnail_url: FAN_PHOTO,
        thumbnail_url: FAN_PHOTO,
        media_url: FAN_PHOTO,
        media_assets: [{ kind: 'image', status: 'published', secure_url: FAN_PHOTO, thumbnail_url: FAN_PHOTO }],
        posts: [{ media_url: FAN_PHOTO, thumbnail_url: FAN_PHOTO }],
      }),
    );
    expect(getEventCoverSources(event)).toEqual([]);
    expect(getEventCoverSources(event, 'card')).toEqual([]);
    expect(JSON.stringify(event)).not.toContain(FAN_PHOTO);
  });

  it('skips an http:// venue image (mixed content)', () => {
    const event = mapEventCard(
      row({
        poster_thumb_url: null,
        poster_url: null,
        image_url: null,
        event_artists: [],
        venue_place: { id: 'v1', name: 'Sala', city: 'Madrid', image_url: 'http://sala.example.com/logo.jpg' },
      }),
    );
    expect(getEventCoverSources(event)).toEqual([]);
  });
});
