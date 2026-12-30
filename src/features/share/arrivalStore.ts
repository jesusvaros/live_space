// What the device remembers about shared links (localStorage, like the rest
// of the app's device state):
//
// - whose «te ha compartido este concierto» sheet was already shown, so it
//   never comes up twice for the same person;
// - a «Seguir» tapped without an account, completed once the account exists
//   (the sign-in can come back through a deep link into a fresh app start);
// - that the Play install referrer was already read (once per install).

const SEEN_KEY = 'live_space.share.seen';
const PENDING_KEY = 'live_space.share.pending_follow';
const REFERRER_KEY = 'live_space.share.install_referrer_read';
const SEEN_MAX = 100;
// Long enough for an email confirmation; short enough not to follow someone
// on behalf of whoever uses the phone next week.
export const PENDING_FOLLOW_TTL_MS = 24 * 60 * 60 * 1000;

export type PendingFollow = {
  profileId: string;
  subjectId: string;
  name: string;
};

const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(window.localStorage.getItem(key) || 'null') as T | null;
  } catch {
    return null;
  }
};

const write = (key: string, value: unknown) => {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // No storage (private mode): the sheet may show again, nothing breaks.
  }
};

const seenList = () => {
  const list = read<unknown>(SEEN_KEY);
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
};

export const wasSharerSeen = (username: string) => seenList().includes(username.toLowerCase());

export const markSharerSeen = (username: string) => {
  const name = username.toLowerCase();
  write(SEEN_KEY, [...seenList().filter(item => item !== name), name].slice(-SEEN_MAX));
};

export const savePendingFollow = (follow: PendingFollow, now = Date.now()) => write(PENDING_KEY, { ...follow, at: now });

export const readPendingFollow = (now = Date.now()): PendingFollow | null => {
  const saved = read<Partial<PendingFollow> & { at?: number }>(PENDING_KEY);
  if (!saved || typeof saved.at !== 'number' || now - saved.at > PENDING_FOLLOW_TTL_MS || now < saved.at) return null;
  if (typeof saved.profileId !== 'string' || typeof saved.subjectId !== 'string' || !saved.profileId || !saved.subjectId) return null;
  return { profileId: saved.profileId, subjectId: saved.subjectId, name: typeof saved.name === 'string' ? saved.name : '' };
};

export const clearPendingFollow = () => write(PENDING_KEY, null);

export const wasInstallReferrerRead = () => read<boolean>(REFERRER_KEY) === true;

export const markInstallReferrerRead = () => write(REFERRER_KEY, true);
