import { test, expect, type Page } from '@playwright/test';

const ZIP = 'tests/fixtures/sample-uber.zip';

async function load(page: Page): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
}

test('sound is off by default; the autoplaying piece starts its generative score on toggle with zero network', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await load(page);
  requests.length = 0;

  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sound-label')).toHaveText('SOUND OFF');
  await expect(page.locator('#play')).toHaveCount(0);
  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sound-label')).toHaveText('SOUND ON');
  await expect(page.locator('#sound-hint')).toContainText('Headphones on?');
  await expect(page.locator('#sound-hint')).toBeVisible();

  // The audio-reactive veil rises while the procedural score plays under the autoplay loop.
  await expect.poll(async () => Number(await page.locator('#audio-veil').evaluate((el) => getComputedStyle(el).opacity)), { timeout: 10000 }).toBeGreaterThan(0.01);

  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sound-label')).toHaveText('SOUND OFF');
  await expect.poll(async () => Number(await page.locator('#audio-veil').evaluate((el) => getComputedStyle(el).opacity)), { timeout: 1500 }).toBeLessThan(0.01);

  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('turning on reduced motion during an audio-reactive movement stops the score and the art response', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await load(page);
  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Number(await page.locator('#audio-veil').evaluate((el) => getComputedStyle(el).opacity)), { timeout: 10000 }).toBeGreaterThan(0.01);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#sound')).toBeDisabled();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sound-label')).toHaveText('SOUND OFF');
  await expect(page.locator('#cycle-label')).toHaveText('STILL · FULL VIEW');
  await expect(page.locator('#app')).not.toHaveClass(/is-playing/);
  await expect.poll(async () => Number(await page.locator('#audio-veil').evaluate((el) => getComputedStyle(el).opacity)), { timeout: 1500 }).toBeLessThan(0.01);
  await page.waitForTimeout(500);
  expect(Number(await page.locator('#audio-veil').evaluate((el) => getComputedStyle(el).opacity))).toBe(0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('#sound')).toBeEnabled();
  await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
  expect(errors).toEqual([]);
});

test('a browser without Web Audio turns sound back off and explains why', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    Object.defineProperty(window, 'webkitAudioContext', { configurable: true, value: undefined });
  });
  await load(page);
  await page.click('#sound');
  await expect(page.locator('#notice-text')).toContainText('Sound is unavailable in this browser');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sound-label')).toHaveText('SOUND OFF');
  expect(errors).toEqual([]);
});

test('rapid sound on/off while enabling ends off and never shows the unavailable notice', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await load(page);
  await page.click('#sound');
  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sound-label')).toHaveText('SOUND OFF');
  await page.waitForTimeout(350);
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  const notice = (await page.locator('#notice-text').textContent().catch(() => '')) ?? '';
  expect(notice).not.toContain('Sound is unavailable');
  expect(errors).toEqual([]);
});
