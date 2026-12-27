import { test, expect, type Page } from '@playwright/test';

const ZIP = 'tests/fixtures/sample-uber.zip';

async function load(page: Page): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
}

test.describe('short landscape interface', () => {
  test('boot link is tappable; edge arrows yield to the open rail and return in art-only mode', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/?intro=off');
    await expect(page.locator('#boot')).toBeVisible();
    const linkH = await page.locator('.boot-legal a[href="/privacy"]').evaluate((el) => el.getBoundingClientRect().height);
    expect(linkH).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => {
      const b = document.querySelector('#boot')!;
      return b.scrollWidth > b.clientWidth + 1;
    })).toBe(false);

    await page.setInputFiles('#file-input', ZIP);
    await expect(page.locator('#piece')).toHaveClass(/is-on/);
    await expect(page.locator('#art-nav')).toBeVisible();
    await page.click('#ui-toggle');
    await expect(page.locator('#rail')).toBeVisible();
    await expect(page.locator('#art-nav')).toBeHidden();
    await page.click('#ui-toggle');
    await expect(page.locator('#art-nav')).toBeVisible();
  });
});

test.describe('More sheet focus and scroll', () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test('reopens at the top, focuses the title, and Back returns focus to About', async ({ page }) => {
    await load(page);
    await page.click('#ui-toggle');
    await page.click('#more');
    await expect(page.locator('#sheet')).toBeVisible();
    await expect(page.locator('#sheet-title')).toBeFocused();
    await expect.poll(() => page.evaluate(() => {
      const p = document.querySelector<HTMLElement>('.sheet-plate')!;
      return p.scrollHeight > p.clientHeight + 20;
    })).toBe(true);
    await page.evaluate(() => { document.querySelector<HTMLElement>('.sheet-plate')!.scrollTop = 140; });
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.sheet-plate')!.scrollTop)).toBeGreaterThan(100);
    await page.keyboard.press('Escape');
    await expect(page.locator('#sheet')).not.toBeVisible();

    await page.click('#more');
    await expect(page.locator('#sheet')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.sheet-plate')!.scrollTop)).toBe(0);
    await expect(page.locator('#sheet-title')).toBeFocused();

    await page.click('#about-open');
    await expect(page.locator('#sheet-title')).toHaveText('About');
    await expect(page.locator('#sheet-title')).toBeFocused();
    await page.click('#sheet-back');
    await expect(page.locator('#sheet-title')).toHaveText('More');
    await expect(page.locator('#about-open')).toBeFocused();
  });
});

test('without video capability only video controls are gated and the reason stays visible', async ({ page }) => {
  await page.addInitScript(() => {
    const hide = (obj: object, prop: string): void => {
      try { Object.defineProperty(obj, prop, { value: undefined, configurable: true }); } catch { /* ignore */ }
    };
    hide(window, 'VideoEncoder');
    hide(window, 'VideoFrame');
    hide(window, 'MediaRecorder');
    hide(HTMLCanvasElement.prototype, 'captureStream');
  });
  await load(page);
  await page.click('#ui-toggle');
  await page.click('#more');
  await expect(page.locator('#video-status')).toBeVisible();
  await expect(page.locator('#video-status')).toContainText('Story video needs');
  await expect(page.locator('#save-video')).toBeDisabled();
  await expect(page.locator('#share-app')).toBeDisabled();
  await expect(page.locator('[data-story-sec]').first()).toBeDisabled();
  for (const ratio of ['4:5', '1:1', '9:16']) {
    await expect(page.locator(`[data-image-ratio="${ratio}"]`)).toBeEnabled();
  }
  await expect(page.locator('#save-image')).toBeEnabled();
  await page.click('[data-image-ratio="9:16"]');
  await expect(page.locator('[data-image-ratio="9:16"]')).toHaveAttribute('aria-checked', 'true');
});

test('sound hint sits beside the dock, clear of the dock and any notice', async ({ page }) => {
  await load(page);
  await page.click('#sound');
  const hint = page.locator('#sound-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveClass(/is-on/);
  await expect(hint).toContainText('Headphones on?');
  const geom = await page.evaluate(() => {
    const box = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const notice = document.querySelector('#notice');
    return {
      hint: box('#sound-hint')!,
      dock: box('#art-dock')!,
      notice: notice && !notice.hasAttribute('hidden') ? box('#notice') : null,
      vw: window.innerWidth,
    };
  });
  expect(geom.hint.left).toBeGreaterThanOrEqual(0);
  expect(geom.hint.right).toBeLessThanOrEqual(geom.dock.left);
  if (geom.notice) {
    const h = geom.hint;
    const n = geom.notice;
    const overlap = h.left < n.right && h.right > n.left && h.top < n.bottom && h.bottom > n.top;
    expect(overlap).toBe(false);
  }
});

test.describe('reduced motion note', () => {
  test.use({ reducedMotion: 'reduce' });

  test('explains the disabled sound control beside the dock', async ({ page }) => {
    await load(page);
    await expect(page.locator('#sound')).toBeDisabled();
    const note = page.locator('#sound-note');
    await expect(note).toBeVisible();
    await expect(note).toHaveText('Sound is off while reduced motion is on.');
    const box = await page.evaluate(() => {
      const d = document.querySelector('#art-dock')!.getBoundingClientRect();
      const n = document.querySelector('#sound-note')!.getBoundingClientRect();
      return { dockLeft: d.left, noteLeft: n.left, noteRight: n.right, vw: window.innerWidth };
    });
    expect(box.noteLeft).toBeGreaterThanOrEqual(0);
    expect(box.noteRight).toBeLessThanOrEqual(box.vw);
  });
});

test.describe('narrow 320 screen', () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test('legal link has a 44px target and chips stay at 10px without overflow', async ({ page }) => {
    await page.goto('/?intro=off');
    await expect(page.locator('#boot')).toBeVisible();
    const link = page.locator('.boot-legal a[href="/privacy"]');
    await expect(link).toBeVisible();
    expect(await link.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => {
      const b = document.querySelector('#boot')!;
      return b.scrollWidth > b.clientWidth + 1;
    })).toBe(false);

    await page.setInputFiles('#file-input', ZIP);
    await expect(page.locator('#piece')).toHaveClass(/is-on/);
    await page.click('#ui-toggle');
    await expect(page.locator('#rail')).toBeVisible();
    const chips = await page.evaluate(() => {
      const chipsEl = document.querySelector('.chips')!;
      const first = document.querySelector('.chip')!;
      const boxes = [...document.querySelectorAll('.chip')].map((e) => e.getBoundingClientRect());
      const rr = document.querySelector('#rail')!.getBoundingClientRect();
      return {
        fontSize: getComputedStyle(first).fontSize,
        overflow: chipsEl.scrollWidth > chipsEl.clientWidth + 1,
        inside: boxes.every((b) => b.left >= rr.left - 1 && b.right <= rr.right + 1),
      };
    });
    expect(chips.fontSize).toBe('10px');
    expect(chips.overflow).toBe(false);
    expect(chips.inside).toBe(true);
  });
});
