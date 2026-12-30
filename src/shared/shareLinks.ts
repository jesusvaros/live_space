// «Compartir un concierto»: the public link, how the app reads it back and
// how it survives an install (docs/arquitectura.md, "Compartir un concierto").
//
//   https://<site>/c/<event id>?de=<username>[&m=<moment id>]
//
// `de` is the public @username of whoever shared it (never an email or an
// account id); `m` is a moment of that concert. With the app installed the
// link opens it (App Links, or the «Abrir en la app» button of the landing
// page). Without it, the landing sends to Google Play with the same data in
// `referrer=`, and the app reads it back on its first launch.
//
// No imports: used by the app, the public site and the prerender (Node).

export const APP_SCHEME = 'com.livespace.app';
export const ANDROID_PACKAGE = 'com.livespace.app';
export const SHARE_PATH = '/c';
export const DEFAULT_PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

export type ShareTarget = {
  eventId: string;
  /** Public username of the sharer, without «@». */
  sharer: string | null;
  momentId: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// profiles.username: 3 to 32 characters. Anything else is dropped, so a
// crafted link cannot put arbitrary text in the «te ha compartido» sheet.
const USERNAME = /^[A-Za-z0-9_.-]{3,32}$/;

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

export const cleanSharer = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const username = value.trim().replace(/^@+/, '');
  return USERNAME.test(username) ? username.toLowerCase() : null;
};

const target = (eventId: unknown, sharer: unknown, momentId: unknown): ShareTarget | null =>
  isUuid(eventId)
    ? { eventId: eventId.toLowerCase(), sharer: cleanSharer(sharer), momentId: isUuid(momentId) ? momentId.toLowerCase() : null }
    : null;

const query = (input: ShareTarget) => {
  const params = new URLSearchParams();
  if (input.sharer) params.set('de', input.sharer);
  if (input.momentId) params.set('m', input.momentId);
  const text = params.toString();
  return text ? `?${text}` : '';
};

/** The link that goes in the share sheet. */
export const buildShareUrl = (
  siteUrl: string,
  input: { eventId: string; sharer?: string | null; momentId?: string | null },
) => {
  const clean = target(input.eventId, input.sharer, input.momentId);
  if (!clean) return '';
  return `${siteUrl.replace(/\/+$/, '')}${SHARE_PATH}/${clean.eventId}${query(clean)}`;
};

/**
 * Reads https://<site>/c/<id>?de=… (App Links, a pasted link) and
 * com.livespace.app://c/<id>?de=… (the landing's «Abrir en la app»).
 */
export const parseShareUrl = (rawUrl: string): ShareTarget | null => {
  try {
    const custom = rawUrl.startsWith(`${APP_SCHEME}://`);
    const url = new URL(custom ? rawUrl.replace(`${APP_SCHEME}://`, 'https://app/') : rawUrl);
    if (!/^https?:$/.test(url.protocol)) return null;
    const match = /^\/c\/([^/]+)\/?$/.exec(url.pathname);
    if (!match) return null;
    return target(match[1], url.searchParams.get('de'), url.searchParams.get('m'));
  } catch {
    return null;
  }
};

/** Where the app goes for a shared link: the concert, or the moment in it. */
export const shareAppPath = (input: ShareTarget) => {
  const path = input.momentId ? `/post/${input.momentId}` : `/event/${input.eventId}`;
  return input.sharer ? `${path}?de=${encodeURIComponent(input.sharer)}` : path;
};

// Google Play hands `referrer=` back to the app untouched after the install
// (Play Install Referrer). An organic install reads
// "utm_source=google-play&utm_medium=organic": no `c`, so it is not ours.
export const buildInstallReferrer = (input: ShareTarget) => {
  const params = new URLSearchParams({ utm_source: 'share', utm_medium: 'link', c: input.eventId });
  if (input.sharer) params.set('de', input.sharer);
  if (input.momentId) params.set('m', input.momentId);
  return params.toString();
};

export const parseInstallReferrer = (raw: string | null | undefined): ShareTarget | null => {
  if (!raw) return null;
  try {
    // Some stores hand it over still percent-encoded.
    const text = raw.includes('=') ? raw : decodeURIComponent(raw);
    const params = new URLSearchParams(text);
    return target(params.get('c'), params.get('de'), params.get('m'));
  } catch {
    return null;
  }
};

/** Google Play with the concert and the sharer in `referrer=`. */
export const buildPlayStoreUrl = (input: ShareTarget, storeUrl?: string | null) => {
  let url: URL;
  try {
    url = new URL(storeUrl?.trim() || DEFAULT_PLAY_STORE_URL);
    // A testing opt-in link or another store would drop the referrer.
    if (url.hostname !== 'play.google.com' || !url.searchParams.get('id')) url = new URL(DEFAULT_PLAY_STORE_URL);
  } catch {
    url = new URL(DEFAULT_PLAY_STORE_URL);
  }
  url.searchParams.set('referrer', buildInstallReferrer(input));
  return url.toString();
};

/** com.livespace.app://c/<id>?de=… */
export const buildAppSchemeUrl = (input: ShareTarget) => `${APP_SCHEME}://c/${input.eventId}${query(input)}`;

/**
 * Android: opens the app on the concert if it is installed; if not, Chrome
 * follows `browser_fallback_url` (Google Play, with the referrer).
 */
export const buildAndroidIntentUrl = (input: ShareTarget, fallbackUrl: string) =>
  `intent://c/${input.eventId}${query(input)}#Intent;scheme=${APP_SCHEME};package=${ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`;

/** The `de` of an in-app URL (/event/<id>?de=…), cleaned. */
export const sharerFromSearch = (search: string) => cleanSharer(new URLSearchParams(search).get('de'));

/** The same search without `de`, with its «?» (or empty). */
export const searchWithoutSharer = (search: string) => {
  const params = new URLSearchParams(search);
  params.delete('de');
  const text = params.toString();
  return text ? `?${text}` : '';
};

// Digital Asset Links (/.well-known/assetlinks.json): what lets Android open
// https://<site>/c/… in the app without asking. The fingerprint is the
// SHA-256 of the Play app signing certificate (Play Console → Integridad de la
// app); it is public, but only the owner can read it.
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export const parseCertFingerprints = (raw: string | null | undefined): string[] =>
  (raw || '')
    .split(/[\s,;]+/)
    .map((value) => value.trim().toUpperCase())
    .filter((value) => FINGERPRINT.test(value));

export const buildAssetLinks = (fingerprints: string[]) => [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: ANDROID_PACKAGE,
      sha256_cert_fingerprints: fingerprints,
    },
  },
];
