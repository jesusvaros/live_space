import { describe, expect, it } from 'vitest';

import {
  eventCoverSources,
  isPosterRendition,
  posterChain,
  posterSourcesFromRow,
  posterSrcSet,
  isCoverLoaded,
  markCoverLoaded,
  resetLoadedCovers,
  safeImageUrl,
  stalledCoverNext,
  uniqueImageUrls,
} from './eventCover';
import { mapEventCard, mapMapEvent } from '../data/eventQueries';

const R2 = 'https://media.example.com/posters/v1/abc';
const poster = { thumb: `${R2}/w320.webp`, card: `${R2}/w800.webp`, original: 'https://salagalileo.es/cartel.png' };

describe('safeImageUrl', () => {
  it('never lets the app request http:// (mixed content in the WebView)', () => {
    expect(safeImageUrl('http://independanceclub.com/cartel.jpg')).toBeNull();
    expect(safeImageUrl('//cdn.example.com/a.jpg')).toBeNull();
    expect(safeImageUrl('javascript:alert(1)')).toBeNull();
    expect(safeImageUrl('')).toBeNull();
    expect(safeImageUrl(42)).toBeNull();
  });

  it('keeps https, data/blob images and same-origin paths', () => {
    expect(safeImageUrl(' https://a.com/x.webp ')).toBe('https://a.com/x.webp');
    expect(safeImageUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(safeImageUrl('/fotos/multitud-escenario.jpg')).toBe('/fotos/multitud-escenario.jpg');
  });

  it('dedupes and drops unsafe values in order', () => {
    expect(uniqueImageUrls(['https://a.com/1', null, 'http://b.com/2', 'https://a.com/1', 'https://c.com/3'])).toEqual([
      'https://a.com/1',
      'https://c.com/3',
    ]);
  });
});

describe('poster fallback chain', () => {
  it('lists and the map: thumbnail → card → original', () => {
    expect(posterChain(poster, 'thumb')).toEqual([poster.thumb, poster.card, poster.original]);
  });

  it('detail: card → original → thumbnail', () => {
    expect(posterChain(poster, 'card')).toEqual([poster.card, poster.original, poster.thumb]);
  });

  it('before the mirror runs, only the https original; an http original is skipped', () => {
    expect(posterChain(posterSourcesFromRow({ image_url: 'https://a.com/p.jpg' }), 'thumb')).toEqual(['https://a.com/p.jpg']);
    expect(posterChain(posterSourcesFromRow({ image_url: 'http://www.intrusobar.com/p.jpg' }), 'card')).toEqual([]);
  });

  it('puts the poster renditions first, then the cover, extra candidates (headliner photo) last', () => {
    const cover = 'https://example.com/original-poster.jpg';
    const avatar = 'https://cdn.deezer.com/artist.jpg';
    expect(eventCoverSources({ cover_image_url: cover, poster_sources: poster }, 'thumb', [avatar])).toEqual([
      poster.thumb,
      poster.card,
      poster.original,
      cover,
      avatar,
    ]);
    // cover_image_url already being the poster's card does not jump the thumbnail.
    expect(eventCoverSources({ cover_image_url: poster.card, poster_sources: poster }, 'thumb')).toEqual([
      poster.thumb,
      poster.card,
      poster.original,
    ]);
    // Cached cards from before the mirror only have cover_image_url.
    expect(eventCoverSources({ cover_image_url: 'https://a.com/p.jpg' }, 'card')).toEqual(['https://a.com/p.jpg']);
  });
});

describe('event card mappers', () => {
  const row = {
    id: 'e1',
    name: 'Concierto',
    starts_at: '2026-12-01T20:00:00Z',
    image_url: poster.original,
    poster_thumb_url: poster.thumb,
    poster_url: poster.card,
    media_assets: [],
    event_artists: [],
  };

  it('uses the R2 card size as the cover and keeps every poster URL for the chain', () => {
    const card = mapEventCard(row);
    expect(card.cover_image_url).toBe(poster.card);
    expect(card.poster_sources).toEqual(poster);
  });

  it('falls back to the https original until the poster is mirrored, never to http', () => {
    expect(mapEventCard({ ...row, poster_thumb_url: null, poster_url: null }).cover_image_url).toBe(poster.original);
    expect(
      mapEventCard({ ...row, poster_thumb_url: null, poster_url: null, image_url: 'http://a.com/p.jpg' }).cover_image_url,
    ).toBeNull();
  });

  it('never uses a fan photo as the cover, even when the concert has one', () => {
    const fan = { kind: 'image', status: 'published', secure_url: 'https://res.cloudinary.com/f.jpg', thumbnail_url: null, created_at: '2026-12-02' };
    expect(mapEventCard({ ...row, media_assets: [fan] }).cover_image_url).toBe(poster.card);
    const unposted = { ...row, image_url: null, poster_thumb_url: null, poster_url: null, media_assets: [fan] };
    expect(mapEventCard(unposted).cover_image_url).toBeNull();
    const mapEvent = mapMapEvent({ ...row, media_assets: [fan] }, new Map(), new Map());
    expect(mapEvent.cover_sources).toEqual([poster.thumb, poster.card]);
    expect(mapEvent.cover_image_url).toBe(poster.card);
    expect(mapMapEvent(unposted, new Map(), new Map()).cover_sources).toEqual([]);
  });

  it('gives the map the thumbnail, then the card size, never the heavy original', () => {
    const mapEvent = mapMapEvent(row, new Map(), new Map());
    expect(mapEvent.cover_sources).toEqual([poster.thumb, poster.card]);
  });

  it('uses the https original on the map only until the poster is mirrored', () => {
    const notMirrored = { ...row, poster_thumb_url: null, poster_url: null, image_url: 'https://sala.test/cartel.jpg' };
    expect(mapMapEvent(notMirrored, new Map(), new Map()).cover_sources).toEqual(['https://sala.test/cartel.jpg']);
    const insecure = { ...notMirrored, image_url: 'http://sala.test/cartel.jpg' };
    expect(mapMapEvent(insecure, new Map(), new Map()).cover_sources).toEqual([]);
  });
});

describe('stalled covers', () => {
  it('recognises our R2 renditions', () => {
    expect(isPosterRendition(poster.thumb)).toBe(true);
    expect(isPosterRendition(poster.card)).toBe(true);
    expect(isPosterRendition(poster.original)).toBe(false);
  });

  it('keeps waiting on an R2 rendition: dropping it for the heavy original is worse', () => {
    expect(stalledCoverNext(posterChain(poster, 'thumb'), 0)).toBeNull();
    expect(stalledCoverNext(posterChain(poster, 'thumb'), 1)).toBeNull();
  });

  it('moves a hanging third-party original on to the next host', () => {
    const urls = ['https://sala.test/cartel.jpg', 'https://sala.test/otro.jpg', 'https://cdn.deezer.com/artist.jpg'];
    expect(stalledCoverNext(urls, 0)).toBe(2);
    expect(stalledCoverNext(urls, 2)).toBeNull();
    expect(stalledCoverNext(['https://sala.test/cartel.jpg', '/fotos/multitud-escenario.jpg'], 0)).toBe(1);
    expect(stalledCoverNext([], 0)).toBeNull();
  });
});

describe('posterSrcSet', () => {
  it('lists both R2 renditions with their widths', () => {
    expect(posterSrcSet(poster)).toBe(`${R2}/w320.webp 320w, ${R2}/w800.webp 800w`);
  });

  it('is null unless both renditions exist and are safe', () => {
    expect(posterSrcSet(null)).toBeNull();
    expect(posterSrcSet({ ...poster, thumb: null })).toBeNull();
    expect(posterSrcSet({ ...poster, card: 'http://insecure.example.com/w800.webp' })).toBeNull();
    expect(posterSrcSet({ ...poster, card: 'https://a.com/x,y.webp' })).toBeNull();
  });
});

describe('loaded cover cache', () => {
  it('remembers URLs that loaded until reset', () => {
    resetLoadedCovers();
    expect(isCoverLoaded('https://a.com/x.webp')).toBe(false);
    markCoverLoaded('https://a.com/x.webp');
    expect(isCoverLoaded('https://a.com/x.webp')).toBe(true);
    resetLoadedCovers();
    expect(isCoverLoaded('https://a.com/x.webp')).toBe(false);
  });
});
