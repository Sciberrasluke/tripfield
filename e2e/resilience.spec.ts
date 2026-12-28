import { test, expect, type Page } from '@playwright/test';

const ZIP = 'tests/fixtures/sample-uber.zip';
const HEADER = 'City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng,Distance (miles),Fare Amount,Fare Currency';

function csv(rows: string[]): Buffer {
  return Buffer.from([HEADER, ...rows].join('\n') + '\n', 'utf8');
}

async function openUi(page: Page): Promise<void> {
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
}

async function loadPiece(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', { name, mimeType: name.endsWith('.csv') ? 'text/csv' : 'application/zip', buffer });
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await openUi(page);
}

test('the data notice shows a 10 s countdown and clears itself', async ({ page }) => {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await openUi(page);
  const notice = page.locator('#notice');
  const timer = page.locator('#notice-timer');
  await expect(notice).toBeVisible();
  await expect(timer).toBeVisible();
  const first = (await timer.textContent()) ?? '';
  expect(first).toMatch(/^(10|9|8|7|6)s$/);
  await expect.poll(async () => (await timer.textContent()) ?? '', { timeout: 3000 }).not.toBe(first);
  await expect(notice).toBeHidden({ timeout: 12000 });
  await expect(timer).toBeHidden();
  await expect(page.locator('#notice-text')).toHaveText('');
});

test('bad uploads explain exactly what happened without leaving the boot screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?intro=off');
  const upload = async (name: string, buffer: Buffer, text: string) => {
    await page.setInputFiles('#file-input', { name, mimeType: 'application/octet-stream', buffer });
    await expect(page.locator('#error')).toHaveText(text);
    await expect(page.locator('#boot')).toBeVisible();
    await expect(page.locator('#piece')).toBeHidden();
    await expect(page.locator('#go')).toBeEnabled();
  };
  await upload('empty.zip', Buffer.alloc(0), 'That file is empty. Choose an Uber or Bolt ZIP, or the trips CSV inside it.');
  await upload('broken.zip', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 1, 2]), "That ZIP looks damaged, incomplete or protected. Download it again, or choose the CSV inside it.");
  await upload('notes.pdf', Buffer.from('%PDF-1.7 hello', 'utf8'), "That file type isn't supported. Choose an Uber or Bolt ZIP, or the trips CSV inside it.");
  await upload('junk.csv', Buffer.from('a,b\n1,2\n', 'utf8'), "We couldn't find Uber or Bolt trips in that file. Only Uber and Bolt exports are accepted.");
  await upload('header-only.csv', csv([]), 'No trips found in that file. Request a fresh export from Uber or Bolt.');
  await upload('blank-dates.csv', csv(['KL,UberX,completed,,,,,,,2,10,USD']), 'We found a trips table, but none of its rows had a usable date. Request a fresh export from Uber or Bolt.');
  expect(errors).toEqual([]);
});

test('normal export shows the data notice and it can be dismissed', async ({ page }) => {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await openUi(page);
  const notice = page.locator('#notice');
  await expect(notice).toBeVisible();
  await expect(page.locator('#notice-text')).toContainText('2 rows had no usable date and were skipped');
  await expect(page.locator('#notice-text')).toContainText('2 currencies, never converted');
  await expect(page.locator('#notice-text')).toContainText('4 services: Comfort, UberXL, Uber Go, UberX');
  await expect(page.locator('#notice-text')).toContainText('Loaded 40 trips. Missing fields stay as gaps:');
  await page.click('#notice-close');
  await expect(notice).toBeHidden();
});

test('a single-trip export opens, explains itself, disables replay and still renders every view', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await loadPiece(page, 'one-trip.csv', csv([
    'KL,UberX,completed,2025-01-02T08:00:00Z,2025-01-02T08:05:00Z,3.1,101.6,2025-01-02T08:20:00Z,3.2,101.7,3.2,11.50,MYR',
  ]));
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // ROOTS');
  await expect(page.locator('#notice-text')).toHaveText('Only 1 ride in this export. Some views will look sparse.');
  await expect(page.locator('#play')).toHaveCount(0);
  await expect(page.locator('#scrub')).toHaveCount(0);
  await expect(page.locator('#stripRange')).toHaveText('2025.01.02');
  await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
  for (const id of ['city', 'compass', 'clock', 'odo', 'receipt', 'roads']) {
    await page.click(`[data-preset="${id}"]`);
    await expect(page.locator(`[data-preset="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
  expect(errors).toEqual([]);
});

test('a coordinate-less export opens on CLOCK and disables map views with reasons', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await loadPiece(page, 'no-coords.csv', csv([
    'KL,UberX,completed,2025-01-02T08:00:00Z,2025-01-02T08:05:00Z,,,2025-01-02T08:20:00Z,,,3.2,11.50,MYR',
    'KL,UberX,completed,2025-01-03T09:00:00Z,2025-01-03T09:05:00Z,,,2025-01-03T09:25:00Z,,,4.1,14.00,MYR',
    'KL,UberX,completed,2025-01-04T10:00:00Z,2025-01-04T10:05:00Z,,,2025-01-04T10:30:00Z,,,2.0,9.00,MYR',
  ]));
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // BLOOMCLOCK');
  await expect(page.locator('#notice-text')).toHaveText('No pickup coordinates. ROOTS, CANOPY and HELIOTROPE are off.');
  for (const id of ['roads', 'city', 'compass']) await expect(page.locator(`[data-preset="${id}"]`)).toBeDisabled();
  await expect(page.locator('[data-preset="roads"]')).toHaveAttribute('title', 'Needs pickup and drop-off coordinates');
  await expect(page.locator('[data-preset="clock"]')).toBeEnabled();
  await expect(page.locator('[data-preset="odo"]')).toBeEnabled();
  await page.click('[data-preset="odo"]');
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // RINGS');
  await page.click('[data-preset="receipt"]');
  await expect(page.locator('[data-preset="receipt"]')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('a pickup-only export opens on CANOPY; ROOTS stays off and the notice says why', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await loadPiece(page, 'pickups.csv', csv([
    'KL,UberX,completed,2025-01-02T08:00:00Z,2025-01-02T08:05:00Z,3.1,101.6,2025-01-02T08:20:00Z,,,3.2,11.50,MYR',
    'KL,UberX,completed,2025-01-03T09:00:00Z,2025-01-03T09:05:00Z,3.15,101.65,2025-01-03T09:25:00Z,,,4.1,14.00,MYR',
    'KL,UberX,completed,2025-01-04T10:00:00Z,2025-01-04T10:05:00Z,3.2,101.7,2025-01-04T10:30:00Z,,,2.0,9.00,MYR',
  ]));
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // CANOPY');
  await expect(page.locator('#notice-text')).toHaveText('No complete pickup-to-drop-off routes. ROOTS and HELIOTROPE are off.');
  await expect(page.locator('[data-preset="roads"]')).toHaveAttribute('aria-label', /Needs pickup and drop-off coordinates/);
  await expect(page.locator('[data-preset="roads"]')).toBeDisabled();
  await expect(page.locator('[data-preset="compass"]')).toBeDisabled();
  await expect(page.locator('[data-preset="city"]')).toBeEnabled();
  await expect(page.locator('[data-preset="clock"]')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('an export without distances keeps ROOTS but turns off HELIOTROPE, BLOOMCLOCK and RINGS', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await loadPiece(page, 'no-distance.csv', csv([
    'KL,UberX,completed,2025-01-02T08:00:00Z,2025-01-02T08:05:00Z,3.1,101.6,2025-01-02T08:20:00Z,3.2,101.7,,11.50,MYR',
    'KL,UberX,completed,2025-01-03T09:00:00Z,2025-01-03T09:05:00Z,3.15,101.65,2025-01-03T09:25:00Z,3.3,101.8,,14.00,MYR',
    'KL,UberX,completed,2025-01-04T10:00:00Z,2025-01-04T10:05:00Z,3.2,101.7,2025-01-04T10:30:00Z,3.4,101.9,,9.00,MYR',
  ]));
  await expect(page.locator('#strip')).toContainText('TRIPFIELD // ROOTS');
  await expect(page.locator('#notice-text')).toHaveText('No distances. HELIOTROPE, BLOOMCLOCK and RINGS are off.');
  for (const id of ['compass', 'clock', 'odo']) await expect(page.locator(`[data-preset="${id}"]`)).toBeDisabled();
  await expect(page.locator('[data-preset="clock"]')).toHaveAttribute('title', 'Needs distance data');
  await expect(page.locator('[data-preset="roads"]')).toBeEnabled();
  await expect(page.locator('[data-preset="city"]')).toBeEnabled();
  await page.click('[data-preset="receipt"]');
  await expect(page.locator('[data-preset="receipt"]')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('a browser without WebGL gets a plain error on boot, not a blank page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    (HTMLCanvasElement.prototype as unknown as { getContext: (this: HTMLCanvasElement, type: string, ...a: unknown[]) => unknown }).getContext = function (type: string, ...args: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return (orig as unknown as (this: HTMLCanvasElement, t: string, ...a: unknown[]) => unknown).call(this, type, ...args);
    };
  });
  await page.goto('/?intro=off');
  await expect(page.locator('#boot')).toBeVisible();
  await expect(page.locator('#error')).toContainText('WebGL is unavailable');
  await expect(page.locator('#go')).toBeDisabled();
  await expect(page.locator('#piece')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('losing the WebGL context after load returns to boot with the WebGL message', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await loadPiece(page, 'one-trip.csv', csv([
    'KL,UberX,completed,2025-01-02T08:00:00Z,2025-01-02T08:05:00Z,3.1,101.6,2025-01-02T08:20:00Z,3.2,101.7,3.2,11.50,MYR',
  ]));
  await page.evaluate(() => {
    const c = document.querySelector('#gl') as HTMLCanvasElement;
    c.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  });
  await expect(page.locator('#boot')).toBeVisible();
  await expect(page.locator('#error')).toContainText('WebGL is unavailable or was interrupted');
  await expect(page.locator('#piece')).toBeHidden();
  expect(errors).toEqual([]);
});
