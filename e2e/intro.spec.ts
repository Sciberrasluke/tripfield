import { test, expect } from '@playwright/test';

test('intro types the wordmark, relays the project notes and can skip to the minimal landing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  const boot = page.locator('#boot');
  await expect(boot).toHaveClass(/is-intro/);
  const version = page.locator('.intro-version');
  await expect(version).toBeVisible();
  await expect(version).toHaveText(/^v\d+\.\d+\.\d+ BETA$/);
  await expect(page.locator('.intro-word')).toBeVisible();
  const [verBox, wordBox] = await Promise.all([version.boundingBox(), page.locator('.intro-word').boundingBox()]);
  expect(verBox && wordBox && verBox.y).toBeLessThan(wordBox!.y);
  await expect(page.locator('.intro-by')).toHaveText('BY LUKE SCIBERRAS');
  // The Command Prompt starts with the privacy note, then types the description and the ASCII flower.
  await expect(page.locator('#intro-term')).toHaveClass(/is-in/, { timeout: 8000 });
  await expect.poll(async () => ((await page.locator('#term-text').textContent()) ?? ''), { timeout: 8000 })
    .toContain('Your trip file stays on this device.');
  // Skip ends the film and reveals the minimal landing: no lead sentence and no TRIPFIELD // 01.
  await page.click('#intro-skip');
  await expect(boot).toHaveClass(/is-final/);
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#go')).toBeVisible();
  await expect(page.locator('.boot-lead')).toHaveCount(0);
  await expect(page.locator('.boot-kicker')).toHaveCount(0);
  await expect(page.locator('#boot')).not.toContainText('I made this from my Uber trips');
  await expect(page.locator('#boot')).not.toContainText('TRIPFIELD // 01');
  await expect(page.locator('.boot-legal')).toContainText('Not affiliated with, endorsed by or sponsored by Uber');
  await expect(page.locator('.boot-legal')).toContainText('Your trip file stays on this device');
  expect(errors).toEqual([]);
});

test('intro can be skipped to the landing screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#boot')).toHaveClass(/is-intro/);
  await page.click('#intro-skip');
  await expect(page.locator('#boot')).toHaveClass(/is-final/);
  await expect(page.locator('#go')).toBeVisible();
  await expect(page.locator('#intro')).toBeHidden();
});

test('upload shows the loading ring again before the artwork transition', async ({ page }) => {
  await page.goto('/?intro=off');
  await expect(page.locator('#go')).toBeVisible();
  await page.setInputFiles('#file-input', 'tests/fixtures/sample-uber.zip');
  await expect(page.locator('#boot')).toHaveClass(/is-busy/);
  await expect(page.locator('#boot-loader')).toHaveClass(/is-on/);
  await expect(page.locator('#bl-pct')).toHaveText(/^\d{3}$/);
  await expect(page.locator('#piece')).toHaveClass(/is-on/, { timeout: 10000 });
  await expect(page.locator('#boot')).toBeHidden({ timeout: 3000 });
});
