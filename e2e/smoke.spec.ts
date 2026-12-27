import { test, expect } from '@playwright/test';

test('loads with zero network after load, no page errors, empty storage', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('/?intro=off');
  await page.waitForLoadState('load');

  const after: string[] = [];
  page.on('request', (r) => after.push(r.url()));
  await page.waitForTimeout(800);

  expect(after).toEqual([]);
  expect(errors).toEqual([]);
  await expect(page.locator('body')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('TRIPFIELD');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(5, 5, 6)');
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').count()).toBe(1);
  expect(await page.evaluate(() => {
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    const script = document.querySelector('script');
    return Boolean(meta && script && (meta.compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING));
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.evaluate(() => document.fonts.check('800 20px "Archivo Variable"'))).toBe(true);
});
