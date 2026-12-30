// Asking each image host for a copy the size it will be shown at, instead of
// the original. Pure (no DOM): callers pass device pixels (see devicePixels).
//
// - Cloudinary (fan photos): a width-limited copy, auto format and quality.
//   A URL that already carries a transformation (the stored thumbnail,
//   `w_640,h_720,…`) has it replaced, not chained.
// - Deezer (artist pictures): its CDN serves any of 120, 250, 500 or 1000 px.
// - Anything else (R2 posters and video stills, venue sites) comes back as is.

/** Widths we ask for: few, so one screen's copy is the next screen's cache hit. */
export const IMAGE_WIDTHS = [160, 240, 360, 480, 720, 1080, 1600] as const;
const DEEZER_SIZES = [120, 250, 500, 1000] as const;

const CLOUDINARY = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;
// One transformation segment: comma-separated `key_value` pairs of the keys
// our uploads use (w_640, h_720, c_limit, q_auto, f_auto…). A folder is
// never taken for one.
const TRANSFORMATION = /^(?:(?:w|h|c|q|f|g|ar|dpr|fl)_[^/,]+)(?:,(?:w|h|c|q|f|g|ar|dpr|fl)_[^/,]+)*$/;
const DEEZER = /^(https:\/\/[a-z0-9-]*\.dzcdn\.net\/images\/[a-z]+\/[a-f0-9]+\/)(\d+)x(\d+)(-.+)$/i;

const bucket = (pixels: number, sizes: readonly number[]) =>
  sizes.find(size => size >= pixels) ?? sizes[sizes.length - 1];

/**
 * Device pixels for something `cssPixels` wide. Thumbnails stop at 2×: a
 * third copy for 3× screens costs more than anyone can see at that size.
 */
export const devicePixels = (cssPixels: number, maxRatio = 2) => {
  const ratio = typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1;
  return Math.ceil(cssPixels * Math.min(Math.max(ratio, 1), maxRatio));
};

/** `url` at about `pixels` wide (never upscaled, never below the first bucket). */
export const sizedImage = (url: string, pixels: number): string => {
  const cloudinary = CLOUDINARY.exec(url);
  if (cloudinary) {
    const segments = cloudinary[2].split('/');
    while (segments.length > 1 && TRANSFORMATION.test(segments[0])) segments.shift();
    return `${cloudinary[1]}w_${bucket(pixels, IMAGE_WIDTHS)},c_limit,q_auto,f_auto/${segments.join('/')}`;
  }
  const deezer = DEEZER.exec(url);
  if (deezer) {
    // Never bigger than the copy the URL already asks for.
    const size = Math.min(bucket(pixels, DEEZER_SIZES), Number(deezer[2]) || 1000);
    return `${deezer[1]}${size}x${size}${deezer[4]}`;
  }
  return url;
};

/**
 * The picture that stands for a moment: a video's poster; a photo's own file
 * when its host can resize it (so any size can be asked for), else its stored
 * thumbnail, else the file as it is. null for a video without a poster.
 */
export const stillSource = (isVideo: boolean, mediaUrl?: string | null, thumbnailUrl?: string | null): string | null => {
  if (isVideo) return thumbnailUrl || null;
  if (mediaUrl && CLOUDINARY.test(mediaUrl)) return mediaUrl;
  return thumbnailUrl || mediaUrl || null;
};

type Still = { media_type?: string | null; media_url?: string | null; thumbnail_url?: string | null };

/** The still of a moment (a v_post_cards row) for a tile `cssWidth` wide. */
export const momentStill = (moment: Still, cssWidth: number): string | null => {
  const source = stillSource(moment.media_type === 'video', moment.media_url, moment.thumbnail_url);
  return source ? sizedImage(source, devicePixels(cssWidth)) : null;
};
