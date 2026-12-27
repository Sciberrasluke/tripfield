import { test, expect, type Page } from '@playwright/test';

async function load(page: Page): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', 'tests/fixtures/sample-uber.zip');
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
}

test.describe('mobile shell regressions', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('keeps focus on the canvas, the clean toast below the dock and the strip uncollided', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await load(page);
    await expect.poll(async () => page.evaluate(() => document.activeElement?.id ?? '')).toBe('gl');

    const layout = await page.evaluate(() => {
      const box = (sel: string) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      const prefix = document.querySelector('#stripPrefix') as HTMLElement | null;
      return {
        notice: box('#notice'), dock: box('#art-dock'), left: box('#stripLeft'), mid: box('#stripRange'), right: box('#stripDate'),
        prefixDisplay: prefix ? getComputedStyle(prefix).display : '',
        chips: [...document.querySelectorAll('.chip')].map((c) => (c.textContent ?? '').trim()),
      };
    });
    expect(layout.notice && layout.dock && layout.notice.top).toBeGreaterThanOrEqual(layout.dock!.bottom + 8);
    expect(layout.prefixDisplay).toBe('none');
    const l = layout.left!, m = layout.mid!, r = layout.right!;
    expect(l.right).toBeLessThanOrEqual(m.left - 4);
    expect(m.right).toBeLessThanOrEqual(r.left - 4);
    expect(layout.chips).toEqual(['01 ROOTS', '02 CANOPY', '03 HELIOTROPE', '04 BLOOMCLOCK', '05 RINGS', '06 FIELD LOG']);

    // Long botanical names must not collide with the centred date range.
    await page.click('#ui-toggle');
    const chipsLayout = await page.evaluate(() => {
      const chips = document.querySelector('.chips')!;
      const rail = document.querySelector('#rail')!;
      const cr = chips.getBoundingClientRect();
      const rr = rail.getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.chip')].map((e) => e.getBoundingClientRect());
      const ctr = [...document.querySelectorAll('.rail-controls > *')].map((e) => e.getBoundingClientRect());
      return {
        overflow: chips.scrollWidth > chips.clientWidth + 1,
        inside: boxes.every((b) => b.left >= cr.left - 1 && b.right <= cr.right + 1 && b.left >= rr.left && b.right <= rr.right),
        rows: new Set(boxes.map((b) => Math.round(b.top))).size,
        controlsGap: ctr.slice(1).map((c, i) => c.left - ctr[i].right),
      };
    });
    expect(chipsLayout.overflow).toBe(false);
    expect(chipsLayout.inside).toBe(true);
    expect(chipsLayout.rows).toBe(2);
    expect(chipsLayout.controlsGap.every((g) => g >= 10)).toBe(true);
    await page.click('[data-preset="compass"]');
    const after = await page.evaluate(() => {
      const r = (sel: string) => { const b = document.querySelector(sel)!.getBoundingClientRect(); return { left: b.left, right: b.right }; };
      return { left: r('#stripLeft'), mid: r('#stripRange'), right: r('#stripDate') };
    });
    expect(after.left.right).toBeLessThanOrEqual(after.mid.left - 4);
    expect(after.mid.right).toBeLessThanOrEqual(after.right.left - 4);
    expect(errors).toEqual([]);
  });
});

test.describe('desktop More sheet', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('arrow keys move radiogroups, desktop tilt is inert and focus restores', async ({ page }) => {
  await load(page);
  await page.click('#ui-toggle');
  await expect.poll(async () => page.evaluate(() => {
    const chips = document.querySelector('.chips')!;
    const ctr = [...document.querySelectorAll('.rail-controls > *')].map((e) => e.getBoundingClientRect());
    return {
      fits: chips.scrollWidth <= chips.clientWidth + 1,
      gap: Math.min(...ctr.slice(1).map((c, i) => c.left - ctr[i].right)),
    };
  })).toEqual({ fits: true, gap: 12 });
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();

  // Roving tabindex + ArrowRight moves and selects the next image ratio.
  const ratio = page.locator('[data-image-ratio][aria-checked="true"]');
  await expect(ratio).toHaveAttribute('data-image-ratio', '4:5');
  await ratio.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-image-ratio][aria-checked="true"]')).toHaveAttribute('data-image-ratio', '1:1');
  await expect(page.locator('[data-image-ratio][aria-checked="true"]')).toBeFocused();
  expect(await page.locator('[data-image-ratio]').evaluateAll((els) => els.map((e) => (e as HTMLButtonElement).tabIndex))).toEqual([-1, 0, -1]);

  // Story length radiogroup follows the same pattern.
  const dur = page.locator('[data-story-sec][aria-checked="true"]');
  await expect(dur).toHaveAttribute('data-story-sec', '15');
  await dur.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-story-sec][aria-checked="true"]')).toHaveAttribute('data-story-sec', '20');
  await page.keyboard.press('Home');
  await expect(page.locator('[data-story-sec][aria-checked="true"]')).toHaveAttribute('data-story-sec', '10');

  // Fine-pointer desktop starts unavailable and now shows an inert row instead of a dead retry.
  await expect(page.locator('#tilt-status')).toHaveText('Tilt unavailable. Use touch or mouse instead.');
  await expect(page.locator('#tilt-toggle')).toBeDisabled();

  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();
  await expect(page.locator('#more')).toBeFocused();
});
});
