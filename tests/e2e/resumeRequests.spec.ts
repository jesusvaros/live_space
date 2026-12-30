import { expect, test, type Page } from '@playwright/test';
import { ME, signInWithFakeBackend, supabaseUrl } from './fakeSession';

// Back from the background with a session, supabase-js announces the session
// again (SIGNED_IN, or TOKEN_REFRESHED once an hour) while it holds its auth
// lock, and waits for whoever listens. Every request needs that lock to read
// its token, so a listener that awaits a request there stops ALL of them until
// something gives up: an artist opened right after returning to the app sat on
// its skeleton for up to 20 s on a good connection.

const ARTIST = '60000000-0000-4000-8000-000000000002';
const ARTIST_SUBJECT = '61000000-0000-4000-8000-000000000002';

const artistRow = {
  artist_id: ARTIST,
  subject_id: ARTIST_SUBJECT,
  name: 'Los Sin Foto',
  artist_type: 'band',
  city: null,
  bio: null,
  avatar_url: null,
  avatar_credit: null,
  genres: [],
  external_links: {},
  created_at: '2026-11-01T10:00:00Z',
  updated_at: '2026-11-01T10:00:00Z',
};

/** The app goes to the background and comes back, as the WebView reports it. */
const leaveAndReturn = (page: Page) =>
  page.evaluate(() => {
    const set = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    };
    set('hidden');
    set('visible');
  });

const openInApp = (page: Page, path: string) =>
  page.evaluate(to => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);

test('an artist opens at once right after coming back to the app', async ({ page }) => {
  const backend = await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/v_subject_artists*`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(artistRow) }),
  );
  await page.clock.install();

  await page.goto('/tabs/events');
  const profileReads = () => backend.calls.filter(call => call.path.startsWith('/rest/v1/profiles') && call.path.includes(ME)).length;
  await expect.poll(profileReads).toBeGreaterThan(0);

  // Away for a while: the profile read on launch is no longer fresh, so the
  // session announced on return reads it again.
  await page.clock.fastForward(45_000);
  const before = profileReads();
  await leaveAndReturn(page);

  const started = Date.now();
  await openInApp(page, `/tabs/artist/${ARTIST}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Los Sin Foto' })).toBeVisible({ timeout: 5_000 });
  test.info().annotations.push({ type: 'artist after resume', description: `${Date.now() - started} ms` });

  // The profile is still refreshed on return, behind what is on screen.
  await expect.poll(profileReads).toBeGreaterThan(before);
});
