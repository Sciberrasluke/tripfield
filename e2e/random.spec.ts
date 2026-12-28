import { test, expect } from '@playwright/test';

test('randomly generated sample data opens a complete local piece with a sample notice', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?intro=off');
  const random = page.locator('#random');
  await expect(random).toBeVisible();
  await expect(random).toHaveText('Use randomly generated data');
  await random.click();
  await expect(page.locator('#boot')).toHaveClass(/is-busy/);
  await expect(page.locator('#boot-loader')).toHaveClass(/is-on/);
  await expect(page.locator('#bl-label')).toHaveText('GENERATING SAMPLE');
  await expect(page.locator('#piece')).toHaveClass(/is-on/, { timeout: 15000 });
  await expect(page.locator('#boot')).toBeHidden({ timeout: 3000 });
  await expect(page.locator('#notice-text')).toContainText('Randomly generated sample trips, not your ride data.');
  await expect(page.locator('#notice-text')).toContainText('Nothing was read from your device or uploaded.');
  await expect(page.locator('#notice-text')).not.toContainText('Uber');
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  for (const id of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt']) {
    await expect(page.locator(`[data-preset="${id}"]`)).toBeEnabled();
    await page.click(`[data-preset="${id}"]`);
    await expect(page.locator('#legend')).not.toBeEmpty();
    await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
  }
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  const allSummary = (await page.locator('#timeframe-summary').textContent()) ?? '';
  const range = allSummary.match(/(\d{4})\.(\d{2}) – (\d{4})\.(\d{2})/);
  expect(range, `expected a month range in "${allSummary}"`).not.toBeNull();
  const months = (Number(range![3]) - Number(range![1])) * 12 + (Number(range![4]) - Number(range![2]));
  expect(months).toBeGreaterThanOrEqual(18);
  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-summary')).toContainText(' of ');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});
