import { test, expect, type Page } from '@playwright/test';

const ZIP = 'tests/fixtures/sample-uber.zip';

async function loadPiece(page: Page, settle = true, openUi = true): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  if (openUi) {
    await page.click('#ui-toggle');
    await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
    // Return sequential focus to the top of the document so Tab lands on the canvas.
    await page.evaluate(() => {
      const b = document.body;
      b.tabIndex = -1;
      b.focus();
      b.removeAttribute('tabindex');
    });
  }
  if (settle) await page.waitForTimeout(500);
  // The data notice is a real overlay at the top of the art; hide it via DOM so these
  // pointer/keyboard tests keep a clean focus start (resilience.spec covers dismissal).
  await page.evaluate(() => {
    const n = document.querySelector('#notice');
    if (n) (n as HTMLElement).hidden = true;
  });
}

/** Element screenshots composite overlapping layers, so hide chrome/overlays while sampling WebGL. */
async function glPng(page: Page): Promise<Buffer> {
  await page.evaluate(() => {
    const sels = ['#overlay', '.vignette', '.grain', '.brackets', '#readout', '#strip', '#rail', '#hint', '#sound-hint', '#sheet', '#boot', '#notice', '#audio-veil', '.art-tex', '#art-dock', '#art-nav'];
    const restore: string[] = [];
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (el && !el.hasAttribute('hidden')) { el.setAttribute('hidden', ''); restore.push(sel); }
    }
    (window as unknown as { __glRestore?: string[] }).__glRestore = restore;
  });
  const buf = await page.locator('#gl').screenshot();
  await page.evaluate(() => {
    const restore = (window as unknown as { __glRestore?: string[] }).__glRestore ?? [];
    for (const sel of restore) document.querySelector(sel)?.removeAttribute('hidden');
    (window as unknown as { __glRestore?: string[] }).__glRestore = [];
  });
  await page.waitForTimeout(40);
  return buf;
}
const differs = (a: Buffer, b: Buffer): boolean => Buffer.compare(a, b) !== 0;

test('autoplay: the piece moves by itself (camera + reveal), shows its movement label and makes zero network requests after load', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await loadPiece(page);
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));

  await expect(page.locator('#app')).toHaveClass(/is-playing/);
  await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
  await expect(page.locator('#play')).toHaveCount(0);
  await expect(page.locator('#scrub')).toHaveCount(0);
  const gl0 = await glPng(page);
  const date0 = await page.textContent('#date');
  await page.waitForTimeout(1300);
  const gl1 = await glPng(page);
  expect(differs(gl0, gl1), 'autoplay changes the WebGL frame (camera/reveal/shader wave)').toBe(true);
  expect(await page.textContent('#date')).not.toBe(date0);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('keyboard steps focus, Enter pins, Home resets; zero network after load (reduced motion keeps the field still)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadPiece(page);
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));

  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('gl');
  const focus = await page.evaluate(() => {
    const s = getComputedStyle(document.querySelector('#gl') as Element);
    return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor };
  });
  expect(focus).toEqual({ style: 'solid', width: '1px', color: 'rgb(111, 231, 255)' });
  await page.keyboard.press('ArrowRight');
  const readout = page.locator('#readout');
  await expect(readout).toBeVisible();
  await expect(readout).toContainText(/UTC/);
  await page.keyboard.press('Enter');
  await expect(readout).toBeVisible();
  await page.keyboard.press('Home');
  await expect(readout).toBeHidden();

  await page.waitForTimeout(300);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('stops autoplay: full history, STILL label, no sound, and the WebGL frame rests', async ({ page }) => {
    await loadPiece(page, false, false);
    await page.waitForTimeout(450);
    await expect(page.locator('#cycle-label')).toHaveText('STILL · FULL VIEW');
    await expect(page.locator('#app')).not.toHaveClass(/is-playing/);
    await expect(page.locator('#sound')).toBeDisabled();
    await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
    const date0 = await page.textContent('#date');
    expect(date0).toMatch(/^\d{4}\.\d{2}\.\d{2}$/);
    const gl0 = await glPng(page);
    await page.waitForTimeout(900);
    expect(await page.textContent('#date')).toBe(date0);
    const gl1 = await glPng(page);
    expect(Buffer.compare(gl0, gl1), 'no motion under reduced motion').toBe(0);
    const legendBox = await page.locator('#legend').boundingBox();
    expect(await page.locator('#legend').boundingBox()).toEqual(legendBox);
  });
});

test('opening a sheet pauses the autoplay loop behind it and closing resumes from the same frame', async ({ page }) => {
  await loadPiece(page);
  await expect(page.locator('#app')).toHaveClass(/is-playing/);
  await page.waitForTimeout(600);
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#app')).not.toHaveClass(/is-playing/);
  const date = await page.textContent('#date');
  await page.waitForTimeout(650);
  expect(await page.textContent('#date')).toBe(date); // paused behind the sheet
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toBeVisible();
  await expect(page.locator('#app')).toHaveClass(/is-playing/);
  await expect.poll(async () => (await page.textContent('#date')) ?? '', { timeout: 4000 }).not.toBe(date);
});

test('LED quantise toggles the canvas class and aria-pressed without leaving More', async ({ page }) => {
  await loadPiece(page);
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await page.click('#led-toggle');
  await expect(page.locator('#gl')).toHaveClass(/led/);
  await expect(page.locator('#led-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#led-toggle .sheet-val')).toHaveText('ON');
  await page.click('#led-toggle');
  await expect(page.locator('#gl')).not.toHaveClass(/led/);
  await expect(page.locator('#led-toggle')).toHaveAttribute('aria-pressed', 'false');
});

test('COMPASS is a 3D rose: drag orbits it, wheel zooms it; fixed camera changes the frame', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadPiece(page);
  await page.click('[data-preset="compass"]');
  await expect(page.locator('#legend')).not.toBeEmpty();
  await page.waitForTimeout(250);
  const gl0 = await glPng(page);
  await page.mouse.move(150, 300);
  await page.mouse.down();
  await page.mouse.move(260, 250, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const gl1 = await glPng(page);
  expect(differs(gl0, gl1), 'drag orbits the 3D compass').toBe(true);
  await page.mouse.move(195, 300);
  for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(60); }
  await page.waitForTimeout(300);
  const gl2 = await glPng(page);
  expect(differs(gl1, gl2), 'wheel zooms the compass').toBe(true);
  // Double click empty resets the camera back to the default framing.
  await page.mouse.click(40, 120);
  await page.waitForTimeout(70);
  await page.mouse.click(40, 120);
  await page.waitForTimeout(300);
  const gl3 = await glPng(page);
  expect(differs(gl2, gl3)).toBe(true);
  expect(errors).toEqual([]);
});

test('sheet grip: mouse click and short drag stay open; a long drag dismisses once without leaving the app', async ({ page }) => {
  await page.goto('/?prior=1&intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.waitForTimeout(400);
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  const sheet = page.locator('#sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.sheet-grip')).toBeVisible();
  const gripCentre = async (): Promise<{ x: number; y: number }> => {
    const g = await page.locator('#sheet .sheet-grip').boundingBox();
    if (!g) throw new Error('sheet grip missing');
    return { x: g.x + g.width / 2, y: g.y + g.height / 2 };
  };

  let c = await gripCentre();
  await page.mouse.click(c.x, c.y);
  await page.waitForTimeout(400);
  await expect(sheet).toBeVisible();

  c = await gripCentre();
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y + 22, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(450);
  await expect(sheet).toBeVisible();

  c = await gripCentre();
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y + 150, { steps: 8 });
  await page.mouse.up();
  await expect(sheet).not.toBeVisible();
  await page.waitForTimeout(250);
  expect(page.url()).toContain('/?prior=1');
  expect(await page.evaluate(() => location.search)).toBe('?prior=1&intro=off');
  await expect(page.locator('#rail')).toBeVisible();
});

test('switching reduced motion on mid-autoplay completes the artwork and stops the loop', async ({ page }) => {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.waitForTimeout(700);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#cycle-label')).toHaveText('STILL · FULL VIEW');
  await expect(page.locator('#app')).not.toHaveClass(/is-playing/);
  await expect(page.locator('#sound')).toBeDisabled();
  const full = await page.textContent('#date');
  await page.waitForTimeout(450);
  expect(await page.textContent('#date')).toBe(full);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('#app')).toHaveClass(/is-playing/);
  await expect(page.locator('#cycle-label')).toHaveText(/^[A-Z][A-Z ]+ · [A-Z]+$/);
});

// ---- mocked orientation session states ----
type MockMode = 'grant' | 'deny' | 'denyOnce' | 'reject' | 'missing' | 'defer';

async function installOrientationMock(page: Page, mode: MockMode): Promise<void> {
  await page.addInitScript((m: MockMode) => {
    if (m === 'missing') {
      Object.defineProperty(window, 'DeviceOrientationEvent', { value: undefined, configurable: true });
      return;
    }
    const Fake = function FakeDOE(): void { /* constructor only */ } as unknown as {
      new (): void; requestPermission?: () => Promise<string>;
    };
    if (m === 'grant') Fake.requestPermission = () => Promise.resolve('granted');
    if (m === 'deny') Fake.requestPermission = () => Promise.resolve('denied');
    if (m === 'denyOnce') {
      let calls = 0;
      Fake.requestPermission = () => Promise.resolve(++calls === 1 ? 'denied' : 'granted');
    }
    if (m === 'reject') Fake.requestPermission = () => Promise.reject(new Error('rejected'));
    if (m === 'defer') {
      Fake.requestPermission = () => new Promise<string>((resolve) => {
        (window as unknown as { __resolveOrientation?: (v: string) => void }).__resolveOrientation = resolve;
      });
    }
    Object.defineProperty(window, 'DeviceOrientationEvent', { value: Fake, configurable: true });
  }, mode);
}

async function openMore(page: Page): Promise<void> {
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#sheet-title')).toHaveText('More');
}

test('tilt: granted + sensor event turns Tilt on, survives a preset switch, and Tilt off returns to the plain state', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await installOrientationMock(page, 'grant');
  await loadPiece(page, false);
  await page.waitForTimeout(500);

  await openMore(page);
  await page.click('#tilt-toggle');
  await expect(page.locator('#sheet')).toContainText('TILT · CALIBRATING');
  await page.evaluate(() => {
    const ev = new Event('deviceorientation');
    Object.defineProperty(ev, 'beta', { value: 20 });
    Object.defineProperty(ev, 'gamma', { value: 15 });
    window.dispatchEvent(ev);
  });
  await expect(page.locator('#sheet')).toContainText('TILT · ON');
  await expect(page.locator('#tilt-recenter')).toBeVisible();
  await expect(page.locator('#tilt-off')).toBeVisible();
  await page.click('#tilt-recenter');

  await page.click('[data-sheet-close]');
  await expect(page.locator('#sheet')).not.toBeVisible();
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  const before = await page.evaluate(() => location.href);

  // Tilt stays on across every preset switch.
  for (const [id, name] of [
    ['city', 'CANOPY'],
    ['compass', 'HELIOTROPE'],
    ['clock', 'BLOOMCLOCK'],
    ['odo', 'RINGS'],
    ['receipt', 'FIELD LOG'],
    ['roads', 'ROOTS'],
  ] as const) {
    await page.click(`[data-preset="${id}"]`);
    await expect(page.locator('#legend')).not.toBeEmpty();
    await expect(page.locator('#strip')).toContainText(name);
    await openMore(page);
    await expect(page.locator('#tilt-status')).toHaveText('TILT · ON');
    await page.click('[data-sheet-close]');
    await expect(page.locator('#sheet')).not.toBeVisible();
  }

  await openMore(page);
  await page.click('#tilt-off');
  await expect(page.locator('#tilt-toggle')).toBeVisible();
  await expect(page.locator('#sheet')).not.toContainText('TILT · ON');
  await page.waitForTimeout(300);
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => location.href)).toBe(before);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(errors).toEqual([]);
});

test('tilt: denied permission shows the fallback copy and allows a manual retry', async ({ page }) => {
  await installOrientationMock(page, 'denyOnce');
  await loadPiece(page, false);
  await page.waitForTimeout(400);
  await openMore(page);
  await page.click('#tilt-toggle');
  await expect(page.locator('#tilt-status')).toHaveText('Motion access was denied. Allow motion in browser settings, or use touch or mouse.');
  await expect(page.locator('#tilt-toggle')).toBeEnabled();

  // Second tap retries the permission (now granted) and calibrates on the first sensor event.
  await page.click('#tilt-toggle');
  await expect(page.locator('#sheet')).toContainText('TILT · CALIBRATING');
  await page.evaluate(() => {
    const ev = new Event('deviceorientation');
    Object.defineProperty(ev, 'beta', { value: 10 });
    Object.defineProperty(ev, 'gamma', { value: -5 });
    window.dispatchEvent(ev);
  });
  await expect(page.locator('#tilt-status')).toHaveText('TILT · ON');
});

test('tilt: rejected permission promise shows the same fallback without an unhandled error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await installOrientationMock(page, 'reject');
  await loadPiece(page, false);
  await page.waitForTimeout(400);
  await openMore(page);
  await page.click('#tilt-toggle');
  await expect(page.locator('#tilt-status')).toHaveText('Tilt unavailable. Use touch or mouse instead.');
  await expect(page.locator('#tilt-toggle')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('tilt: a missing DeviceOrientationEvent API falls back safely', async ({ page }) => {
  await installOrientationMock(page, 'missing');
  await loadPiece(page, false);
  await page.waitForTimeout(400);
  await openMore(page);
  await page.click('#tilt-toggle');
  await expect(page.locator('#tilt-status')).toHaveText('Tilt unavailable. Use touch or mouse instead.');
  await expect(page.locator('#tilt-toggle')).toBeEnabled();
});

test('tilt: no sensor event within 2 s times out to unavailable', async ({ page }) => {
  await installOrientationMock(page, 'grant');
  await loadPiece(page, false);
  await page.waitForTimeout(400);
  await openMore(page);
  await page.click('#tilt-toggle');
  await expect(page.locator('#sheet')).toContainText('TILT · CALIBRATING');
  await expect(page.locator('#tilt-status')).toHaveText('Tilt unavailable. Use touch or mouse instead.', { timeout: 4000 });
  await expect(page.locator('#tilt-toggle')).toBeEnabled();
});

test('tilt: late permission resolution after reduced-motion cancels it stays off', async ({ page }) => {
  await installOrientationMock(page, 'defer');
  await loadPiece(page, false);
  await page.waitForTimeout(400);
  await openMore(page);
  await page.click('#tilt-toggle');
  await expect(page.locator('#tilt-status')).toHaveText('TILT · ASKING');

  // Reduced motion cancels the pending session while the permission promise is still open.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#tilt-status')).toHaveText('Tilt is off while reduced motion is on.');
  await page.evaluate(() => {
    (window as unknown as { __resolveOrientation?: (v: string) => void }).__resolveOrientation?.('granted');
  });
  await page.waitForTimeout(350);
  await expect(page.locator('#sheet')).not.toContainText('TILT · ON');
  await expect(page.locator('#tilt-status')).toHaveText('Tilt is off while reduced motion is on.');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('#tilt-toggle')).toBeVisible();
  await expect(page.locator('#sheet')).not.toContainText('TILT · ON');
});
