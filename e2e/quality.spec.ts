import { test, expect } from '@playwright/test';

test('adaptive quality steps the canvas render scale down under sustained slow frames', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    // Make every animation frame look ~40 ms slower than the last, so 30-frame windows exceed 22 ms.
    const orig = window.requestAnimationFrame.bind(window);
    let n = 0;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      orig((ts: number) => { n += 1; cb(ts + n * 40); })) as typeof window.requestAnimationFrame;
  });
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', 'tests/fixtures/sample-uber.zip');
  await expect(page.locator('#piece')).toBeVisible();
  const ratio = () => page.evaluate(() => {
    const c = document.querySelector('#gl') as HTMLCanvasElement;
    return c.width / Math.max(1, c.clientWidth);
  });
  await expect.poll(ratio, { timeout: 8000 }).toBeLessThan(1.9);
  expect(errors).toEqual([]);
});
