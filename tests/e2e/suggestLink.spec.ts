import { expect, test, type Route } from '@playwright/test';
import { signInWithFakeBackend, supabaseUrl } from './fakeSession';

// «No encuentro mi concierto» while uploading: the ticket-link sheet, with
// what became of the links already sent («Tus links»), so a link we could not
// read by ourselves is never a dead end. Answered from fixtures.

test.use({ viewport: { width: 390, height: 844 } });

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '0-0/*' }, body: JSON.stringify(body) });

const LINKS = [
  { id: 'l1', url: 'https://salax.es/agenda/concierto-13-nov', url_host: 'salax.es', status: 'review', kind: 'event', error: 'no-structured-data', result_event_id: null, result_venue_place_id: null, result_artist_id: null, created_at: '2026-12-29T10:00:00Z' },
  { id: 'l2', url: 'https://dice.fm/event/viejo', url_host: 'dice.fm', status: 'failed', kind: 'event', error: 'event-too-old', result_event_id: null, result_venue_place_id: null, result_artist_id: null, created_at: '2026-12-28T10:00:00Z' },
];

test('uploading, the concert is not there: paste its link and see how the ones sent are going', async ({ page }) => {
  const backend = await signInWithFakeBackend(page);
  await page.route(`${supabaseUrl}/rest/v1/events?**`, route => json(route, []));
  await page.route(`${supabaseUrl}/rest/v1/event_attendance?**`, route => json(route, []));
  await page.route(`${supabaseUrl}/rest/v1/event_link_suggestions**`, route => {
    const request = route.request();
    if (request.method() === 'GET') return json(route, LINKS);
    backend.calls.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData() });
    return route.fulfill({ status: 201, contentType: 'application/json', body: '' });
  });

  await page.goto('/tabs/upload');
  await page.getByRole('button', { name: /No encuentro mi concierto|No está tu concierto/ }).click();

  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: '¿Qué concierto falta?' })).toBeVisible();
  const mine = sheet.getByTestId('my-links');
  await expect(mine).toContainText('salax.es/agenda/concierto-13-nov');
  await expect(mine).toContainText('Lo revisamos a mano y te avisamos.');
  await expect(mine).toContainText('Ese concierto es de hace más de un año y medio');
  await page.screenshot({ path: 'test-results/suggest-link-tus-links.png' });

  await sheet.getByPlaceholder('https://').fill('https://entradium.com/events/concierto-cartuja');
  await sheet.getByRole('button', { name: 'Enviar' }).click();
  await expect(sheet.getByRole('heading', { name: '¡Recibido!' })).toBeVisible();
  await expect(sheet.getByText(/si no sabemos leer la página, lo revisamos a mano/)).toBeVisible();
  await page.screenshot({ path: 'test-results/suggest-link-recibido.png' });

  const posted = backend.calls.filter(call => call.method === 'POST' && call.path.endsWith('/event_link_suggestions'));
  expect(posted.map(call => JSON.parse(call.body ?? '{}'))).toEqual([{ url: 'https://entradium.com/events/concierto-cartuja', note: null }]);
});
