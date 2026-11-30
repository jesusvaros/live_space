// Which image URLs a concert cover tries, in order.
//
// Posters are mirrored to our R2 bucket by the scraper (docs/media.md, "Portadas
// de concierto en R2"):
// poster_thumb_url (~320 px WebP) for lists and the map, poster_url (~800 px)
// for cards and the concert page. Until a poster is mirrored, or if its file
// fails, the original image_url is tried, and the generated poster is the
// last resort (rendered by <CoverImage>'s fallback).

export type CoverSize = 'thumb' | 'card';

export type PosterSources = {
  thumb: string | null;
  card: string | null;
  original: string | null;
};

/**
 * A URL the app may request, or null. Never http:// (mixed content in the
 * app's https WebView); data:, blob: and same-origin paths are fine.
 */
export const safeImageUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (!url) return null;
  if (/^https:\/\//i.test(url)) return url;
  if (/^(data:image\/|blob:)/i.test(url)) return url;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  return null;
};

/** Safe URLs only, first occurrence wins. */
export const uniqueImageUrls = (urls: ReadonlyArray<unknown>): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of urls) {
    const url = safeImageUrl(value);
    if (url && !seen.has(url)) {
      seen.add(url);
      result.push(url);
    }
  }
  return result;
};

export const posterSourcesFromRow = (row: {
  poster_thumb_url?: unknown;
  poster_url?: unknown;
  image_url?: unknown;
}): PosterSources => ({
  thumb: safeImageUrl(row.poster_thumb_url),
  card: safeImageUrl(row.poster_url),
  original: safeImageUrl(row.image_url),
});

/** Poster URLs for a size: thumb → card → original, or card → original → thumb. */
export const posterChain = (poster: PosterSources | null | undefined, size: CoverSize): string[] => {
  if (!poster) return [];
  return uniqueImageUrls(size === 'thumb' ? [poster.thumb, poster.card, poster.original] : [poster.card, poster.original, poster.thumb]);
};

/**
 * The two R2 renditions as an img srcset ("<w320> 320w, <w800> 800w"), so the
 * browser picks by rendered width and pixel density; null unless both exist.
 * A URL with whitespace or a comma would break the srcset syntax: skipped.
 */
export const posterSrcSet = (poster: PosterSources | null | undefined): string | null => {
  const thumb = safeImageUrl(poster?.thumb);
  const card = safeImageUrl(poster?.card);
  if (!thumb || !card || thumb === card) return null;
  if (/[\s,]/.test(thumb) || /[\s,]/.test(card)) return null;
  return `${thumb} 320w, ${card} 800w`;
};

/**
 * The full chain for an event card: the poster renditions, then the original
 * poster, then any extra candidates such as the headliner's photo. Fan
 * photos never stand in for the poster. The caller renders the generated poster when
 * every URL fails.
 */
export const eventCoverSources = (
  event: { cover_image_url?: string | null; poster_sources?: PosterSources | null },
  size: CoverSize,
  extra: ReadonlyArray<unknown> = [],
): string[] => {
  const poster = event.poster_sources ?? null;
  const posterUrls = posterChain(poster, size);
  // cover_image_url is the original poster (never a fan photo): the mirrored
  // renditions first, it after them.
  const cover = safeImageUrl(event.cover_image_url);
  return uniqueImageUrls([...posterUrls, cover, ...extra]);
};

/** One of our R2 poster renditions (posters/v1/<hash>/w320.webp or w800.webp). */
export const isPosterRendition = (url: string): boolean => /\/posters\/v\d+\/[^/]+\/w\d+\.webp$/i.test(url);

const hostOf = (url: string): string | null => {
  const match = /^https:\/\/([^/]+)/i.exec(url);
  return match ? match[1].toLowerCase() : null;
};

/**
 * Where a cover goes when its current URL hangs (no load, no error) for too
 * long, or null to keep waiting. Our R2 renditions are small and always
 * answer: a slow one is waiting its turn, and dropping it for the heavy
 * original would only make things worse. A third-party server that hangs
 * (the venue's site) gives way to the next URL on another host; the same
 * host would hang just the same.
 */
export const stalledCoverNext = (urls: ReadonlyArray<string>, index: number): number | null => {
  const current = urls[index];
  if (!current || isPosterRendition(current)) return null;
  const host = hostOf(current);
  for (let next = index + 1; next < urls.length; next += 1) {
    if (hostOf(urls[next]) !== host) return next;
  }
  return null;
};

// Cover URLs that already loaded in this session (see <CoverImage>).
const loadedCoverUrls = new Set<string>();

export const markCoverLoaded = (url: string): void => {
  loadedCoverUrls.add(url);
};

export const isCoverLoaded = (url: string): boolean => loadedCoverUrls.has(url);

/** Tests only: forget what loaded. */
export const resetLoadedCovers = (): void => loadedCoverUrls.clear();
