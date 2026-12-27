import { expect, test } from '@playwright/test';

const guides = [
  {
    path: '/how-it-works.html',
    title: 'How TRIPFIELD turns ride data into art | TRIPFIELD',
    h1: 'How a ride export becomes a field.',
  },
  {
    path: '/uber-trip-art.html',
    title: 'Turn your Uber trip history into art | TRIPFIELD',
    h1: 'Turn your Uber trip history into art.',
  },
  {
    path: '/bolt-trip-art.html',
    title: 'Turn your Bolt ride history into art | TRIPFIELD',
    h1: 'Turn your Bolt ride history into art.',
  },
];

for (const guide of guides) {
  test(`${guide.path} renders as a static guide at phone and narrow widths`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(guide.path);
    await expect(page).toHaveTitle(guide.title);
    await expect(page.locator('h1')).toHaveText(guide.h1);
    await expect(page.locator('.btn.primary').first()).toHaveAttribute('href', '/');
    await expect(page.locator('a[href="/privacy"]').first()).toBeVisible();
    await expect(page.locator('.site-foot')).toContainText('Not affiliated with');
    await expect(page.locator('script')).toHaveCount(1);
    await expect(page.locator('script')).toHaveAttribute('type', 'application/ld+json');
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
    expect(errors).toEqual([]);
  });
}
