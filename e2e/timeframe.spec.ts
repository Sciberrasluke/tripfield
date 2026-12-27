import { test, expect, type Page } from '@playwright/test';
import { readFileSync, statSync } from 'node:fs';

const CSV_HEADER = 'city_name,currency_code,product_type_name,request_timestamp_utc,begintrip_timestamp_utc,begintrip_lat,begintrip_lng,dropoff_timestamp_utc,dropoff_lat,dropoff_lng,trip_distance_miles,client_upfront_fare_local,status';

interface RowOpts {
  city?: string;
  product?: string;
  begin: string;
  end: string;
  lat?: string;
  lng?: string;
  dropLat?: string;
  dropLng?: string;
  miles?: string;
  fare?: string;
  currency?: string;
}

function row(o: RowOpts): string {
  return [
    o.city ?? 'Kuala Lumpur',
    o.currency ?? 'MYR',
    o.product ?? 'UberX',
    o.begin,
    o.begin,
    o.lat ?? '3.1466',
    o.lng ?? '101.6950',
    o.end,
    o.dropLat ?? '3.1620',
    o.dropLng ?? '101.7120',
    o.miles ?? '',
    o.fare ?? '',
    'completed',
  ].join(',');
}

/** Two-plus years of synthetic rides anchored to the newest (2024-08-31 12:00 UTC). */
const WIDE_CSV = ((): string => {
  const rows: RowOpts[] = [
    { begin: '2022-01-10 08:00:00', end: '2022-01-10 08:45:00', miles: '26.1', fare: '45.00' },
    { begin: '2022-07-15 09:00:00', end: '2022-07-15 09:25:00', miles: '3.1', fare: '20.00' },
    { begin: '2023-01-20 10:00:00', end: '2023-01-20 10:20:00', miles: '3.7', fare: '22.00' },
    { begin: '2023-06-05 11:00:00', end: '2023-06-05 11:25:00', miles: '2.5', fare: '18.00' },
    { begin: '2023-10-12 12:00:00', end: '2023-10-12 12:30:00', miles: '4.3', fare: '25.00' },
    { begin: '2024-03-10 09:00:00', end: '2024-03-10 09:20:00', miles: '5.0', fare: '28.00' },
    { begin: '2024-06-18 14:00:00', end: '2024-06-18 14:35:00', miles: '5.6', fare: '30.00' },
    { begin: '2024-08-31 12:00:00', end: '2024-08-31 12:20:00', miles: '2.5', fare: '26.00' },
  ];
  return [CSV_HEADER, ...rows.map(row)].join('\n');
})();

/**
 * Older ride has full coordinates, so the full export opens on ROOTS. The only ride inside
 * the last 6 months has dates only, so that view is unavailable in the subset.
 */
const FALLBACK_CSV = [
  CSV_HEADER,
  row({ begin: '2023-05-01 08:00:00', end: '2023-05-01 08:25:00', miles: '3.0', fare: '15.00' }),
  row({
    begin: '2024-08-01 12:00:00', end: '2024-08-01 12:20:00',
    lat: '', lng: '', dropLat: '', dropLng: '', miles: '', fare: '',
  }),
].join('\n');

async function loadCsv(page: Page, csv: string, name = 'trips.csv'): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', { name, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
}

async function openUi(page: Page): Promise<void> {
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#sheet-title')).toHaveText('More');
}

test('More timeframe switches All -> 6m -> 1y -> All with live counts, range, focus and keyboard', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?intro=off');
  await loadCsv(page, WIDE_CSV);

  // The strip range comes from the active trip set and updates without closing the sheet.
  await expect(page.locator('#stripRange')).toHaveText('2022.01.10 – 2024.08.31');
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();

  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-1y')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#timeframe-summary')).toHaveText('8 rides · 2022.01 – 2024.08');
  await expect(page.locator('#timeframe-insight')).toContainText('ROOTS · LONGEST UBER RIDE · 42.0 KM');
  await expect(page.locator('#app')).toHaveAttribute('data-active-timeframe', 'all');

  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#timeframe-6m')).toBeFocused();
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');
  await expect(page.locator('#timeframe-insight')).toContainText('ROOTS · LONGEST UBER RIDE · 9.0 KM');
  await expect(page.locator('#app')).toHaveAttribute('data-active-timeframe', '6m');
  await expect(page.locator('#piece')).toHaveAttribute('data-active-timeframe', '6m');
  await expect(page.locator('#stripRange')).toHaveText('2024.03.10 – 2024.08.31');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Clicking 1y keeps the sheet open, moves focus and updates count/range/insight.
  await page.click('#timeframe-1y');
  await expect(page.locator('#timeframe-1y')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-1y')).toBeFocused();
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#timeframe-summary')).toHaveText('4 of 8 rides · 2023.10 – 2024.08');
  await expect(page.locator('#timeframe-insight')).toContainText('ROOTS · LONGEST UBER RIDE · 9.0 KM');
  await expect(page.locator('#stripRange')).toHaveText('2023.10.12 – 2024.08.31');

  // Back to All time is lossless.
  await page.click('#timeframe-all');
  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-all')).toBeFocused();
  await expect(page.locator('#timeframe-summary')).toHaveText('8 rides · 2022.01 – 2024.08');
  await expect(page.locator('#timeframe-insight')).toContainText('ROOTS · LONGEST UBER RIDE · 42.0 KM');
  await expect(page.locator('#stripRange')).toHaveText('2022.01.10 – 2024.08.31');

  // Arrow keys follow the radiogroup pattern and activate the next range.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#timeframe-1y')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-1y')).toBeFocused();
  await expect(page.locator('#timeframe-summary')).toHaveText('4 of 8 rides · 2023.10 – 2024.08');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-all')).toBeFocused();
  await expect(page.locator('#timeframe-summary')).toHaveText('8 rides · 2022.01 – 2024.08');

  // Leaving the sheet resumes the cycle from act 0 of the active programme.
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();
  await expect(page.locator('#app')).toHaveClass(/is-playing/);

  expect(errors).toEqual([]);
});

test('320px wide keeps the timeframe controls and summary inside the sheet without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await loadCsv(page, WIDE_CSV);
  await openUi(page);
  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const overflow = await page.evaluate(() => {
    const p = document.querySelector<HTMLElement>('.sheet-plate')!;
    return p.scrollWidth > p.clientWidth + 1;
  });
  expect(overflow).toBe(false);
  for (const id of ['all', '1y', '6m']) {
    const box = await page.locator(`#timeframe-${id}`).boundingBox();
    expect(box, `timeframe-${id}`).not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320.5);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }
});

test('unavailable view falls back to the first available view with a notice', async ({ page }) => {
  await loadCsv(page, FALLBACK_CSV);
  await expect(page.locator('#stripRange')).toHaveText('2023.05.01 – 2024.08.01');
  await openUi(page);
  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-summary')).toHaveText('2 rides · 2023.05 – 2024.08');
  await expect(page.locator('#timeframe-insight')).toContainText('ROOTS · ');

  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#timeframe-summary')).toHaveText('1 of 2 rides · 2024.08 – 2024.08');
  await expect(page.locator('#timeframe-insight')).toContainText('FIELD LOG · ');
  await expect(page.locator('#stripRange')).toHaveText('2024.08.01');
  await expect(page.locator('#strip')).toContainText('FIELD LOG');
  await expect(page.locator('[data-preset="receipt"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-preset="roads"]')).toBeDisabled();
  // The explanation is visible inside the open sheet; the top-layer notice waits until close.
  await expect(page.locator('#timeframe-fallback')).toContainText('ROOTS is not available in this timeframe. Showing FIELD LOG.');
  await expect(page.locator('#notice')).toBeHidden();

  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();
  await expect(page.locator('#notice-text')).toContainText('ROOTS is not available in this timeframe. Showing FIELD LOG.');
  await expect(page.locator('#app')).toHaveClass(/is-playing/);

  // Returning to All time restores the view the range had hidden.
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await page.click('#timeframe-all');
  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-summary')).toHaveText('2 rides · 2023.05 – 2024.08');
  await expect(page.locator('[data-preset="roads"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#timeframe-fallback')).toBeHidden();
});

test('a reload returns to All time and the full export', async ({ page }) => {
  await loadCsv(page, WIDE_CSV);
  await openUi(page);
  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();

  await loadCsv(page, WIDE_CSV);
  await openUi(page);
  await expect(page.locator('#timeframe-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-summary')).toHaveText('8 rides · 2022.01 – 2024.08');
  await expect(page.locator('#app')).toHaveAttribute('data-active-timeframe', 'all');
});

test('Save image exports the active timeframe artwork and reopening keeps the range', async ({ page }) => {
  await loadCsv(page, WIDE_CSV);
  await openUi(page);

  const allDownload = page.waitForEvent('download');
  await page.click('#save-image');
  const first = await allDownload;
  expect(first.suggestedFilename()).toMatch(/^tripfield-roads.*\.png$/);
  const firstPath = await first.path();
  expect(firstPath).toBeTruthy();
  if (firstPath) expect(statSync(firstPath).size).toBeGreaterThan(1000);

  await expect(page.locator('#sheet')).not.toBeVisible();
  await expect(page.locator('#app')).toHaveClass(/is-playing/);

  // Switch to the 6-month subset while open and export again: the PNG must not be byte-identical.
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');
  const sixDownload = page.waitForEvent('download');
  await page.click('#save-image');
  const second = await sixDownload;
  expect(second.suggestedFilename()).toMatch(/^tripfield-roads.*\.png$/);
  const secondPath = await second.path();
  expect(secondPath).toBeTruthy();
  if (firstPath && secondPath) {
    expect(statSync(secondPath).size).toBeGreaterThan(1000);
    expect(readFileSync(firstPath).equals(readFileSync(secondPath))).toBe(false);
  }
  await expect(page.locator('#sheet')).not.toBeVisible();

  // Reopening the sheet still shows the 6-month range (no stale All-time counts) and focus works.
  await page.click('#more');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('tabindex', '0');
  await expect(page.locator('#timeframe-all')).toHaveAttribute('tabindex', '-1');
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');
  await expect(page.locator('#share-status')).toBeHidden();
  await expect(page.locator('#video-status')).toBeHidden();
});


test('WebGL context restore keeps the full export and the active timeframe', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await loadCsv(page, WIDE_CSV);
  await openUi(page);
  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();

  await page.evaluate(() => {
    const canvas = document.querySelector('#gl') as HTMLCanvasElement;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
  });
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await expect(page.locator('#app')).toHaveAttribute('data-active-timeframe', '6m');
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');

  // The older rides survived in allTrips: going back to All time is lossless.
  await page.click('#timeframe-all');
  await expect(page.locator('#timeframe-summary')).toHaveText('8 rides · 2022.01 – 2024.08');
  expect(errors).toEqual([]);
});


test('reduced motion timeframe switch stays still and silent', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadCsv(page, WIDE_CSV);
  await openUi(page);
  await expect(page.locator('#timeframe-summary')).toHaveText('8 rides · 2022.01 – 2024.08');
  await page.click('#timeframe-6m');
  await expect(page.locator('#timeframe-6m')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#timeframe-summary')).toHaveText('3 of 8 rides · 2024.03 – 2024.08');
  await expect(page.locator('#sound')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();
  await expect(page.locator('#app')).not.toHaveClass(/is-playing/);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await expect(page.locator('#timeframe-fallback')).toHaveCount(0);
});
