import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { describeHdr10Mp4 } from '../src/render/hdrMp4';

const ZIP = 'tests/fixtures/sample-uber.zip';

test('More -> Save image downloads a non-blank 4:5 PNG whose long edge is 2560', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.waitForTimeout(3900);
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');

  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-image'),
  ]);
  expect(download.suggestedFilename()).toBe('tripfield-roads-4x5.png');
  const path = await download.path();
  if (!path) throw new Error('download had no path');
  const buf = readFileSync(path);
  expect(buf.length).toBeGreaterThan(50 * 1024);
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  // Default Instagram ratio is 4:5 -> 2048x2560 exactly (long edge 2560).
  expect(width).toBe(2048);
  expect(height).toBe(2560);

  const stats = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    if (!ctx) return { w: 0, h: 0, lit: 0 };
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (d[i] > 12 || d[i + 1] > 12 || d[i + 2] > 12) lit += 1;
    }
    return { w: img.width, h: img.height, lit };
  }, buf.toString('base64'));
  expect(stats.w).toBe(width);
  expect(stats.h).toBe(height);
  expect(stats.lit, 'export must contain visible artwork, not a blank frame').toBeGreaterThan(100);
  await expect(page.locator('#sheet')).not.toBeVisible();
  expect(errors).toEqual([]);
});

test('image ratio selector exports a 9:16 PNG at 1440x2560', async ({ page }) => {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  await expect(page.locator('[data-image-ratio]')).toHaveCount(3);
  await expect(page.locator('[data-image-ratio="4:5"]')).toHaveAttribute('aria-checked', 'true');
  await page.click('[data-image-ratio="9:16"]');
  await expect(page.locator('[data-image-ratio="9:16"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#share-app')).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-image'),
  ]);
  expect(download.suggestedFilename()).toBe('tripfield-roads-9x16.png');
  const path = await download.path();
  if (!path) throw new Error('download had no path');
  const buf = readFileSync(path);
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(buf.readUInt32BE(16)).toBe(1440);
  expect(buf.readUInt32BE(20)).toBe(2560);
});

test('More exposes the 9:16 story video option with unsupported state handled', async ({ page }) => {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  const btn = page.locator('#save-video');
  await expect(btn).toBeVisible();
  const info = await btn.evaluate((el) => ({
    disabled: (el as HTMLButtonElement).disabled,
    label: el.textContent ?? '',
    status: document.getElementById('video-status')?.textContent ?? '',
    statusHidden: document.getElementById('video-status')?.hasAttribute('hidden') ?? true,
  }));
  expect(info.label).toContain('Save story video');
  expect(info.label).toContain('9:16');
  if (info.disabled) {
    expect(info.status.length).toBeGreaterThan(10);
    expect(info.statusHidden).toBe(false);
  } else {
    expect(info.statusHidden).toBe(true);
    await expect(page.locator('[data-story-sec]')).toHaveCount(3);
    await expect(page.locator('[data-story-sec="15"]')).toHaveAttribute('aria-checked', 'true');
    await page.locator('[data-story-sec="20"]').click();
    await expect(page.locator('[data-story-sec="20"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#save-video')).toContainText('9:16 · 20s');
    await page.locator('[data-story-sec="10"]').click();
    await expect(page.locator('#save-video')).toContainText('9:16 · 10s');
  }
});

test('HDR/SDR toggle is always visible: enabled when HDR10 is supported, disabled with SDR fallback when unsupported', async ({ page }) => {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  const sdr = page.locator('#save-video');
  await expect(sdr).toBeVisible();
  const range = page.locator('[data-story-range]');
  await expect(range).toHaveCount(2);
  await expect(page.locator('#story-range-label')).toHaveText('Dynamic range');
  await expect(page.locator('[data-story-range="sdr"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-story-range="hdr10"]')).toHaveAttribute('aria-checked', 'false');
  await expect(sdr).toBeEnabled();
  // Capability probing is async and browser/GPU dependent. Wait for the probe to settle.
  await page.waitForTimeout(5000);
  const hdr = page.locator('[data-story-range="hdr10"]');
  if (!(await hdr.isEnabled())) {
    await expect(hdr).toBeDisabled();
    await expect(page.locator('[data-story-range="sdr"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-story-range="sdr"]')).toBeEnabled();
    await expect(page.locator('#hdr-note')).toContainText('HDR10 is not available in this browser');
    await expect(sdr).toBeEnabled();
    return;
  }
  await expect(hdr).toBeEnabled();
  await expect(page.locator('#hdr-note')).toHaveCount(0);
  await hdr.click();
  await expect(hdr).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-story-range="sdr"]')).toHaveAttribute('aria-checked', 'false');
  await page.locator('[data-story-sec="20"]').click();
  await expect(sdr).toContainText('9:16 · 20s');
  await expect(sdr).toBeEnabled();
  await page.locator('[data-story-range="sdr"]').click();
  await expect(page.locator('[data-story-range="sdr"]')).toHaveAttribute('aria-checked', 'true');
});

test('HDR10 export via the HDR/SDR toggle downloads an HDR10 HEVC Main10 MP4 with metadata boxes', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.waitForTimeout(3900);
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
  await page.click('#more');
  await expect(page.locator('#save-video')).toBeVisible();
  await page.waitForTimeout(5000);
  const hdr = page.locator('[data-story-range="hdr10"]');
  await expect(hdr).toBeVisible();
  if (!(await hdr.isEnabled())) {
    test.skip(true, 'HEVC Main10 encoding is unavailable in this browser');
  }
  await hdr.click();
  await expect(page.locator('[data-story-range="hdr10"]')).toHaveAttribute('aria-checked', 'true');
  await page.locator('[data-story-sec="10"]').click();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 150_000 }),
    page.click('#save-video'),
  ]);
  expect(download.suggestedFilename()).toBe('tripfield-roads-story-9x16-10s-hdr10-hevc.mp4');
  const path = await download.path();
  if (!path) throw new Error('download had no path');
  const buf = readFileSync(path);
  expect(buf.length).toBeGreaterThan(1024 * 1024);
  const ab = new ArrayBuffer(buf.length);
  new Uint8Array(ab).set(buf);
  const desc = describeHdr10Mp4(ab);
  const entry = desc.entries.find((e) => e.type === 'hvc1');
  expect(entry, 'HDR MP4 must contain an hvc1 sample entry').toBeTruthy();
  expect(entry!.colr).toContain('nclx 9/16/9');
  for (const tag of ['hvcC', 'colr', 'mdcv', 'clli']) {
    expect(entry!.children.some((c) => c.type === tag), `hvc1 must contain ${tag}`).toBe(true);
  }
  expect(desc.chunkOffsets.length).toBeGreaterThan(0);
  for (const off of desc.chunkOffsets) {
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(buf.length);
  }
});
