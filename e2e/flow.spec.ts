import { test, expect, type Page } from '@playwright/test';

const CHIP_NAMES: Record<string, string> = { roads: 'ROOTS', city: 'CANOPY', compass: 'HELIOTROPE', clock: 'BLOOMCLOCK', odo: 'RINGS', receipt: 'FIELD LOG' };

async function openUi(page: Page): Promise<void> {
  await expect(page.locator('#art-dock')).toBeVisible();
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
}

async function uploadFixture(page: Page): Promise<void> {
  await page.setInputFiles('#file-input', 'tests/fixtures/sample-uber.zip');
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await openUi(page);
}

test('boot shows the waiting strip and the onboarding sheet opens from #howto; Back closes it', async ({ page }) => {
  await page.goto('/?intro=off');
  await expect(page.locator('#stripLeft')).toHaveText('');
  await expect(page.locator('#stripRange')).toHaveText('WAITING FOR FILE');
  await expect(page.locator('.boot-format')).toHaveText('Uber and Bolt exports only.');
  await page.click('#howto');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#sheet-title')).toHaveText('Get your Uber or Bolt export');
  await expect(page.locator('#sheet .steps li')).toHaveCount(4);
  await expect(page.locator('#export-open')).toHaveAttribute('href', 'https://privacy.uber.com/');
  await expect(page.locator('#export-open')).toHaveText('Open privacy.uber.com');
  await page.click('#export-tab-bolt');
  await expect(page.locator('#export-tab-bolt')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#export-panel')).toContainText('Privacy, Personal data');
  await expect(page.locator('#export-panel')).toContainText('help@bolt.eu');
  await expect(page.locator('#export-panel .step-link')).toHaveCount(2);
  await expect(page.locator('#export-open')).toHaveAttribute('href', 'https://bolt.eu/en/privacy/rider-data-export/');
  await expect(page.locator('#export-open')).toHaveText('Open Bolt data export');
  await page.goBack();
  await expect(page.locator('#sheet')).not.toBeVisible();
});

test('uploading plays itself: live movement label, moving artwork, no play/scrub controls, six chips, More closes with Back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?intro=off');
  await uploadFixture(page);

  await expect(page.locator('#legend')).not.toBeEmpty();
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // ROOTS');
  await expect(page.locator('#strip')).not.toContainText('LOCAL');
  await expect(page.locator('#stripRange')).toHaveText(/^\d{4}\.\d{2}\.\d{2} – \d{4}\.\d{2}\.\d{2}$/);
  await expect(page.locator('[data-preset="roads"]')).toHaveAttribute('aria-pressed', 'true');
  // The play bar is gone: the piece autoplays and reports its current art act instead.
  await expect(page.locator('#play')).toHaveCount(0);
  await expect(page.locator('#scrub')).toHaveCount(0);
  await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
  await expect(page.locator('#app')).toHaveClass(/is-playing/);

  const frame0 = await page.locator('#piece').screenshot();
  await page.waitForTimeout(1200);
  expect(Buffer.compare(frame0, await page.locator('#piece').screenshot())).not.toBe(0);
  await page.click('#notice-close').catch(() => {});

  for (const id of ['city', 'compass', 'clock', 'odo', 'receipt', 'roads']) {
    await page.click(`[data-preset="${id}"]`);
    await expect(page.locator('#legend')).not.toBeEmpty();
    await expect(page.locator('#strip')).toContainText(CHIP_NAMES[id]);
    await expect(page.locator(`[data-preset="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.chip.is-active')).toHaveCount(1);
    await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
  }

  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#sheet-title')).toHaveText('More');
  await expect(page.locator('#sheet')).toContainText('Local only. Trip data never leaves this device.');
  await expect(page.locator('#instagram-link')).toHaveAttribute('href', 'https://www.instagram.com/sciberrasluke/');
  await expect(page.locator('#instagram-link')).toHaveAttribute('target', '_blank');
  await expect(page.locator('#instagram-link')).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('#github-link')).toHaveAttribute('href', 'https://github.com/Sciberrasluke/tripfield');
  await expect(page.locator('#github-link')).toHaveAttribute('target', '_blank');
  await page.goBack();
  await expect(page.locator('#sheet')).not.toBeVisible();

  expect(errors).toEqual([]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(await page.evaluate(() => location.hash)).toBe('');
});

test('garbage upload shows the error copy and keeps boot on screen', async ({ page }) => {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('hello') });
  await expect(page.locator('#error')).toBeVisible();
  await expect(page.locator('#error')).toContainText("We couldn't find Uber or Bolt trips in that file");
  await expect(page.locator('#boot')).toBeVisible();
  await expect(page.locator('#piece')).toBeHidden();
  await expect(page.locator('#strip')).toContainText('WAITING FOR FILE');
  await expect(page.locator('#go')).toBeEnabled();
});

test('a direct lifetime trips CSV is accepted without a zip', async ({ page }) => {
  await page.goto('/?intro=off');
  const csv = [
    'city_name,currency_code,product_type_name,request_timestamp_utc,begintrip_timestamp_utc,begintrip_lat,begintrip_lng,dropoff_timestamp_utc,dropoff_lat,dropoff_lng,trip_distance_miles,client_upfront_fare_local,status',
    'London,GBP,uberX,2024-01-02 03:04:05,2024-01-02 03:05:00,51.5,-0.12,2024-01-02 03:20:00,51.51,-0.13,2.0,12.50,completed',
    'London,GBP,uberX,2024-01-05 09:00:00,2024-01-05 09:05:00,51.5,-0.12,2024-01-05 09:30:00,51.52,-0.14,3.0,15.00,completed',
  ].join('\n');
  await page.setInputFiles('#file-input', { name: 'rider_lifetime_trips-0.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await openUi(page);
  await expect(page.locator('#legend')).not.toBeEmpty();
  await expect(page.locator('#strip')).toContainText('ROOTS');
});

test('320px wide keeps every element on screen with no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/?intro=off');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await uploadFixture(page);
  await expect(page.locator('#piece')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const chips = page.locator('.chip');
  await expect(chips).toHaveCount(6);
  // Wait for the 420 ms rail-reveal transform to settle before measuring boxes: mid-transition
  // compositing gives 44 - 1/32768 px and a false sub-pixel failure.
  await expect(page.locator('#rail')).toHaveClass(/is-up/);
  await expect.poll(
    () => page.locator('#chips').evaluate((el) => getComputedStyle(el).transform),
    { timeout: 3000 },
  ).toBe('matrix(1, 0, 0, 1, 0, 0)');
  for (let i = 0; i < 6; i++) {
    const r = await chips.nth(i).boundingBox();
    expect(r, `chip ${i} box`).not.toBeNull();
    if (r) {
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(320.5);
    }
  }
  await expect(page.locator('#rail')).toBeVisible();
  const cycle = await page.locator('#cycle-label').boundingBox();
  expect(cycle).not.toBeNull();
  if (cycle) expect(cycle.x + cycle.width).toBeLessThanOrEqual(320.5);
});

test('a coordinate-less export starts on CLOCK and autoplays its reveal', async ({ page }) => {
  await page.goto('/?intro=off');
  const csv = [
    'City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng,Distance (miles),Fare Amount,Fare Currency',
    'KL,UberX,completed,2024-01-01 08:00:00,2024-01-01 08:05:00,,,2024-01-01 08:30:00,,,3.0,12.00,MYR',
    'KL,UberX,completed,2024-06-01 09:00:00,2024-06-01 09:05:00,,,2024-06-01 09:20:00,,,2.0,9.00,MYR',
  ].join('\n');
  await page.setInputFiles('#file-input', { name: 'no-coords.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await openUi(page);
  await expect(page.locator('#legend')).not.toBeEmpty();
  await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
  const first = await page.locator('#piece').screenshot();
  await page.waitForTimeout(1200);
  expect(Buffer.compare(first, await page.locator('#piece').screenshot())).not.toBe(0);
  await expect(page.locator('[data-preset="roads"]')).toBeDisabled();
  await expect(page.locator('[data-preset="city"]')).toBeDisabled();
  await expect(page.locator('[data-preset="compass"]')).toBeDisabled();
});
