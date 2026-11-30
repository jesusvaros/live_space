// When the Map tab was last opened. Its data (three whole tables) is only
// warmed in the background for people who actually use it (prefetchTabs).

const MAP_RECENT_MS = 7 * 24 * 60 * 60 * 1000;
const MAP_OPENED_KEY = 'live_space.map_opened_at';

export const rememberMapOpened = (now = Date.now()) => {
  try {
    localStorage.setItem(MAP_OPENED_KEY, String(now));
  } catch {
    // Without storage the Map just loads when opened.
  }
};

export const mapOpenedRecently = (now = Date.now()) => {
  try {
    const at = Number(localStorage.getItem(MAP_OPENED_KEY));
    return Number.isFinite(at) && at > 0 && now - at < MAP_RECENT_MS;
  } catch {
    return false;
  }
};
