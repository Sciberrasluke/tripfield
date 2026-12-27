import { test, expect } from '@playwright/test';

test('the static fallback never flashes while the main bundle is still loading', async ({ page }) => {
  // Hold the entry bundle for a moment so a cold load would otherwise paint the fallback.
  await page.route('**/assets/index-*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.goto('/?intro=off', { waitUntil: 'commit' });
  await page.waitForSelector('#seo-fallback', { state: 'attached' });
  await page.waitForFunction(() =>
    Array.from(document.styleSheets).some((sheet) => sheet.href?.includes('/assets/')),
  );
  const display = await page.locator('#seo-fallback').evaluate((el) => getComputedStyle(el).display);
  expect(display).toBe('none');
  // The app still boots once the bundle arrives.
  await expect(page.locator('#boot')).toBeVisible();
});

test('visitors without JavaScript still get the readable fallback page', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/');
  const fallback = page.locator('.seo-fallback');
  await expect(fallback).toBeVisible();
  await expect(fallback).toContainText('A floral sci-fi field grown from your rides.');
  await context.close();
});
