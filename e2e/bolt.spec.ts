import { test, expect, type Page } from '@playwright/test';

async function openUi(page: Page): Promise<void> {
  await expect(page.locator('#art-dock')).toBeVisible();
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
}

test('a Bolt rider export ZIP loads a complete artwork with all six views', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?intro=off');
  await expect(page.locator('.boot-format')).toHaveText('Uber and Bolt exports only.');
  await page.setInputFiles('#file-input', 'tests/fixtures/sample-bolt.zip');
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await openUi(page);
  await expect(page.locator('#legend')).not.toBeEmpty();
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // ROOTS');
  await expect(page.locator('#notice-text')).toContainText('Distances estimated from pickup and drop-off coordinates');
  await expect(page.locator('#notice-text')).toContainText('1 ride without fare');
  for (const id of ['city', 'compass', 'clock', 'odo', 'receipt', 'roads']) {
    await page.click(`[data-preset="${id}"]`);
    await expect(page.locator('#legend')).not.toBeEmpty();
  }
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});
