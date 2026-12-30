import { test, expect, type Page } from '@playwright/test';

const ZIP = 'tests/fixtures/sample-uber.zip';

async function loadArt(page: Page): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.waitForTimeout(450);
}

test('art-only default hides the interface; dock opens it and the fullscreen button enters real fullscreen', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __fsCalls: number }).__fsCalls = 0;
    let current: Element | null = null;
    Object.defineProperty(Document.prototype, 'fullscreenElement', { configurable: true, get: () => current });
    Object.defineProperty(Document.prototype, 'fullscreenEnabled', { configurable: true, get: () => true });
    const proto = Element.prototype as Element & { requestFullscreen?: () => Promise<void> };
    proto.requestFullscreen = () => {
      (window as unknown as { __fsCalls: number }).__fsCalls += 1;
      current = document.documentElement;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    };
    Document.prototype.exitFullscreen = () => {
      (window as unknown as { __fsCalls: number }).__fsCalls += 1;
      current = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    };
  });
  await loadArt(page);
  const app = page.locator('#app');
  await expect(app).toHaveClass(/is-clean/);
  await expect(page.locator('#rail')).toHaveCSS('opacity', '0');
  await expect(page.locator('#strip')).toHaveCSS('opacity', '0');
  // The dataset caveat toasts over the artwork once (10 s countdown) even in art-only mode.
  await expect(page.locator('#app')).toHaveClass(/is-toast/);
  await expect(page.locator('#notice')).toBeVisible();
  // Only the minimal dock and edge arrows are on screen by default.
  await expect(page.locator('#art-dock')).toBeVisible();
  await expect(page.locator('#sound')).toBeVisible();
  const ui = page.locator('#ui-toggle');
  await expect(ui).toBeVisible();
  await expect(ui).toHaveAttribute('aria-label', 'Show interface');
  await expect(page.locator('#art-nav')).toBeVisible();
  await expect(page.locator('#art-prev')).toBeEnabled();
  await expect(page.locator('#art-next')).toBeEnabled();

  await ui.click();
  await expect(app).not.toHaveClass(/is-clean/);
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await expect(page.locator('#strip')).toHaveCSS('opacity', '1');
  await expect(ui).toHaveAttribute('aria-label', 'Hide interface');
  await expect(page.locator('#notice')).toBeVisible();

  // The rail button is a real fullscreen control: it requests fullscreen and gives art-only.
  const fs = page.locator('#fullscreen');
  await expect(fs).toHaveAttribute('aria-label', 'Fullscreen');
  await expect(fs).toHaveAttribute('aria-pressed', 'false');
  await fs.click();
  expect(await page.evaluate(() => (window as unknown as { __fsCalls: number }).__fsCalls)).toBe(1);
  await expect(app).toHaveClass(/is-clean/);
  await expect(page.locator('#rail')).toHaveCSS('opacity', '0');
  await expect(fs).toHaveAttribute('aria-label', 'Exit fullscreen');
  await expect(fs).toHaveAttribute('aria-pressed', 'true');

  // Reopen the interface while fullscreen and use the same button to exit fullscreen.
  await ui.click();
  await expect(app).not.toHaveClass(/is-clean/);
  await expect(fs).toHaveAttribute('aria-label', 'Exit fullscreen');
  await fs.click();
  expect(await page.evaluate(() => (window as unknown as { __fsCalls: number }).__fsCalls)).toBe(2);
  await expect(fs).toHaveAttribute('aria-label', 'Fullscreen');
  await expect(fs).toHaveAttribute('aria-pressed', 'false');
  await expect(app).not.toHaveClass(/is-clean/);

  // Escape still closes the interface when it is open.
  await page.keyboard.press('Escape');
  await expect(app).toHaveClass(/is-clean/);
  await expect(ui).toHaveAttribute('aria-label', 'Show interface');
});

test('edge arrows step to the next and previous artwork without opening the interface', async ({ page }) => {
  await loadArt(page);
  const app = page.locator('#app');
  await expect(app).toHaveClass(/is-clean/);
  const active = (): Promise<string | null> => page.locator('.chip.is-active').getAttribute('data-preset');
  expect(await active()).toBe('roads');

  await page.click('#art-next');
  await expect(page.locator('[data-preset="receipt"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // FIELD LOG');
  expect(await active()).toBe('receipt');
  await expect(app).toHaveClass(/is-clean/);
  await expect(page.locator('#rail')).toHaveCSS('opacity', '0');
  await expect(page.locator('#ui-toggle')).toHaveAttribute('aria-label', 'Show interface');

  await page.click('#art-prev');
  await expect(page.locator('[data-preset="roads"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await active()).toBe('roads');

  // Previous from the first mode wraps to the last one.
  await page.click('#art-prev');
  await expect(page.locator('[data-preset="receipt"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(app).toHaveClass(/is-clean/);
  await page.click('#art-next');
  await expect(page.locator('[data-preset="roads"]')).toHaveAttribute('aria-pressed', 'true');
});

test('sound toggles from the dock while the interface stays hidden', async ({ page }) => {
  await loadArt(page);
  const app = page.locator('#app');
  const sound = page.locator('#sound');
  await expect(sound).toBeVisible();
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sound-label')).toHaveText('SOUND ON');
  await expect(page.locator('#sound-hint')).toBeVisible();
  await expect(app).toHaveClass(/is-clean/);
  await expect(page.locator('#rail')).toHaveCSS('opacity', '0');
});
