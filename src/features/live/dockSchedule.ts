// When ConcertDock asks the server again. It is mounted on every tab and ran
// its three reads (notices, saved tickets, merch orders) on every launch and
// every resume, for features almost nobody uses yet:
// - notices: once per launch, and on resume at most every 10 minutes (the
//   last list is kept, so the pill shows before the answer);
// - tickets and merch: on launch / resume (10 min) only on devices where the
//   person has used them (saved a ticket, reserved merch, or a check found
//   some); anyone else is checked at most once a day, which also catches
//   things done on another device.
// Light on purpose: no service imports, it is in the main chunk.

export type DockFeature = 'tickets' | 'merch';

export const RESUME_MIN_MS = 10 * 60 * 1000;
export const UNUSED_CHECK_MS = 24 * 60 * 60 * 1000;

const usedKey = (feature: DockFeature) => `live_space.used.${feature}`;
const checkedKey = (kind: string, userId: string) => `live_space.dock.${kind}.${userId}`;
const noticesKey = (userId: string) => `live_space.dock.notices_list.${userId}`;

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Without storage it just asks more often.
  }
};

/** The person used tickets / merch on this device: the dock checks them on every launch. */
export const markFeatureUsed = (feature: DockFeature) => {
  if (read(usedKey(feature)) !== '1') write(usedKey(feature), '1');
};

export const hasUsedFeature = (feature: DockFeature) => read(usedKey(feature)) === '1';

export const lastCheckedAt = (kind: string, userId: string) => {
  const value = Number(read(checkedKey(kind, userId)));
  return Number.isFinite(value) && value > 0 ? value : 0;
};

export const rememberChecked = (kind: string, userId: string, now = Date.now()) => write(checkedKey(kind, userId), String(now));

/**
 * Whether to read again. `firstThisLaunch`: the dock has not read it since
 * the app started. A clock that went backwards counts as due.
 */
export const isDue = (options: { used: boolean; firstThisLaunch: boolean; lastAt: number; now: number }) => {
  const { used, firstThisLaunch, lastAt, now } = options;
  const age = now - lastAt;
  if (age < 0) return true;
  if (!used) return age >= UNUSED_CHECK_MS;
  return firstThisLaunch || age >= RESUME_MIN_MS;
};

export const readSavedNotices = <T>(userId: string): T[] => {
  try {
    const parsed = JSON.parse(read(noticesKey(userId)) || '[]');
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

export const saveNotices = <T>(userId: string, list: T[]) => write(noticesKey(userId), JSON.stringify(list.slice(0, 20)));
