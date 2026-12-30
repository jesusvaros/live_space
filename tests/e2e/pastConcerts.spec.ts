import { expect, test } from '@playwright/test';

// Real production data: La Riviera has well over a page of past concerts.
const LA_RIVIERA = '66242507-0439-4b3b-9e72-550d324a1571';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('live_space.onboarding_seen', '1'));
});

test('a venue lists its past concerts, most recent first, a page at a time (6, then 12)', async ({ page }) => {
  const pastRequests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/rest/v1/events') && url.includes('starts_at=lt.')) pastRequests.push(url);
  });

  await page.goto(`/tabs/venue/${LA_RIVIERA}`);
  await expect(page.getByRole('heading', { name: 'Próximos conciertos' })).toBeVisible();

  // The agenda first: the next few dates as rows (day, poster, who, time),
  // the rest behind «Ver más conciertos».
  const agenda = page.getByRole('region', { name: 'Próximos conciertos' });
  const upcoming = agenda.getByRole('listitem');
  await expect(upcoming.first()).toBeVisible();
  const folded = await upcoming.count();
  expect(folded).toBeLessThanOrEqual(6);
  const more = agenda.getByRole('button', { name: /Ver más conciertos/ });
  if (await more.isVisible()) {
    await more.click();
    await expect.poll(() => upcoming.count()).toBeGreaterThan(folded);
  }

  const section = page.getByTestId('past-concerts');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('heading', { name: 'Conciertos pasados' })).toBeVisible();
  const rows = section.getByRole('listitem');
  await expect(rows).toHaveCount(6);
  expect(pastRequests.length).toBe(1);
  // Most recent first.
  expect(pastRequests[0]).toContain('order=starts_at.desc');

  await section.getByRole('button', { name: 'Ver más' }).click();
  await expect(rows).toHaveCount(18);
  expect(pastRequests[1]).toContain('offset=6');

  // Tapping one opens the concert.
  await rows.first().getByRole('button').click();
  await expect(page).toHaveURL(/\/event\/[0-9a-f-]{36}$/);
});

test("a past concert's card never shows a fan photo, only how many moments it has", async ({ page }) => {
  // What the server answered before 20261230153700: the newest moment's
  // thumbnail next to the count. The card must ignore it.
  const FAN_PHOTO = 'https://res.cloudinary.com/demo/image/upload/w_640,h_720,c_limit/fans/momento.jpg';
  const fanPhotoRequests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/fans/momento.jpg')) fanPhotoRequests.push(request.url());
  });
  await page.route('**/rest/v1/rpc/get_event_moment_stats', async route => {
    const ids: string[] = route.request().postDataJSON()?.p_event_ids ?? [];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ids.map(id => ({ event_id: id, moment_count: 3, latest_thumbnail_url: FAN_PHOTO }))),
    });
  });

  await page.goto(`/tabs/venue/${LA_RIVIERA}`);
  const section = page.getByTestId('past-concerts');
  await section.scrollIntoViewIfNeeded();
  const rows = section.getByRole('listitem');
  await expect(rows).toHaveCount(6);
  await expect(rows.first().getByText('3 momentos')).toBeVisible();

  // One image at most per card (the concert's own cover), and never the fan's.
  for (const row of await rows.all()) {
    expect(await row.locator('img').count()).toBeLessThanOrEqual(1);
  }
  expect(await section.locator('img[src*="/fans/"]').count()).toBe(0);
  expect(fanPhotoRequests).toEqual([]);
});
