import { test, expect } from '@playwright/test';

const ZIP = 'tests/fixtures/sample-uber.zip';

test('trip data stays local through upload, sound, timeframe and view switching and PNG export', async ({ page, context, baseURL }) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const websockets: string[] = [];
  page.on('websocket', (socket) => websockets.push(socket.url()));
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

  await page.goto('/?intro=off');
  await page.waitForLoadState('networkidle');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.waitForTimeout(1600);

  // Open the HUD, switch views, enable the procedural score, and export a still.
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  await page.click('[data-preset="receipt"]');
  await page.waitForTimeout(1200);
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'true');
  await page.click('#timeframe-all');
  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'true');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-image'),
  ]);
  expect(download.suggestedFilename()).toMatch(/^tripfield-.*-4x5\.png$/);
  await expect(page.locator('#sheet')).not.toBeVisible();

  // Every request, including lazy art/audio chunks and fonts, is same-origin.
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
  expect(websockets).toEqual([]);
  const external = requests.filter((url) => !url.startsWith(origin));
  expect(external, 'only same-origin requests are allowed in the local build').toEqual([]);

  // No cookies, web storage, IndexedDB, Cache Storage or service worker state.
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe('');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(await page.evaluate(() => indexedDB.databases().then((dbs) => dbs.length))).toBe(0);
  expect(await page.evaluate(() => caches.keys().then((keys) => keys.length))).toBe(0);
  expect(await page.evaluate(() => navigator.serviceWorker?.getRegistrations().then((r) => r.length) ?? 0)).toBe(0);
  expect(errors).toEqual([]);
});
