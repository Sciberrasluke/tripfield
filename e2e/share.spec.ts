import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const ZIP = 'tests/fixtures/sample-uber.zip';

async function load(page: Page): Promise<void> {
  await page.goto('/?intro=off');
  await page.setInputFiles('#file-input', ZIP);
  await expect(page.locator('#piece')).toBeVisible();
  await expect(page.locator('#piece')).toHaveClass(/is-on/);
  await page.click('#ui-toggle');
  await expect(page.locator('#rail')).toHaveCSS('opacity', '1');
}

interface MockShareFile {
  name: string; type: string; size: number; sig: number[]; duration: number | null;
}
interface MockShareCall { title: string | null; text: string | null; url: string | null; files: MockShareFile[] }

async function installShareMock(page: Page, rejectFirst?: boolean): Promise<void> {
  await page.addInitScript((rejectFirstArg: boolean) => {
    (window as unknown as { __shares: unknown[]; __shareAttempts: number }).__shares = [];
    (window as unknown as { __shares: unknown[]; __shareAttempts: number }).__shareAttempts = 0;
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data: { files?: File[] }) => !!(data && data.files && data.files.length > 0),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: { title?: string; text?: string; url?: string; files?: File[] }) => {
        const w = window as unknown as { __shareAttempts: number };
        w.__shareAttempts += 1;
        // Real browsers reject navigator.share after a long async render because transient user
        // activation has expired; the app must keep the clip cached and succeed on the next tap.
        if (rejectFirstArg && w.__shareAttempts === 1) throw new DOMException('Activation required', 'NotAllowedError');
        const files = [];
        for (const f of data.files ?? []) {
          const head = new Uint8Array(await f.slice(0, 65536).arrayBuffer());
          const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
          const sig = Array.from(head.slice(4, 8));
          let duration: number | null = null;
          const tag = 'mvhd';
          for (let i = 0; i + 32 < head.length; i++) {
            if (head[i] === 0x6d && head[i + 1] === 0x76 && head[i + 2] === 0x68 && head[i + 3] === 0x64) {
              const version = head[i + 4];
              const timescale = version === 1 ? dv.getUint32(i + 24) : dv.getUint32(i + 16);
              const length = version === 1 ? Number(dv.getBigUint64(i + 28)) : dv.getUint32(i + 20);
              if (timescale > 0) duration = length / timescale;
              break;
            }
          }
          void tag;
          files.push({ name: f.name, type: f.type, size: f.size, sig, duration });
        }
        (window as unknown as { __shares: unknown[] }).__shares.push({
          title: data.title ?? null, text: data.text ?? null, url: data.url ?? null, files,
        });
      },
    });
  }, rejectFirst === true);
}

async function shares(page: Page): Promise<MockShareCall[]> {
  return page.evaluate(() => (window as unknown as { __shares: MockShareCall[] }).__shares);
}

test('More -> Share hands the 15 s 9:16 story video to the native share sheet (no link, no trip data)', async ({ page }) => {
  // Headless 15 s story encodes have been observed taking well over 90 s under load; leave
  // room for the encode plus the two share taps (mirrors the HDR export budget).
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await installShareMock(page, true);
  await load(page);
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('[data-story-sec="15"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#share-app')).toBeEnabled();
  await page.click('#share-app');
  // The clip renders with progress, then the automatic share attempt is rejected (expired
  // activation); the finished clip stays cached with a prompt for one more tap.
  await expect(page.locator('#share-status')).toContainText('Rendering', { timeout: 10_000 });
  await expect(page.locator('#share-status')).toContainText('Video ready', { timeout: 240_000 });
  await expect(page.locator('#share-app')).toBeEnabled();
  await expect.poll(async () => (await shares(page)).length).toBe(0);
  await page.click('#share-app');
  await expect.poll(async () => (await shares(page)).length, { timeout: 3000 }).toBe(1);
  const first = (await shares(page))[0];
  expect(first.title).toBe('TRIPFIELD');
  expect(first.url).toBeNull();
  expect(first.text).toBeNull();
  expect(first.files).toHaveLength(1);
  const f = first.files[0];
  expect(f.name).toMatch(/^tripfield-roads-story-9x16-15s-[a-z0-9]+\.(mp4|webm)$/);
  expect(f.type.startsWith('video/')).toBe(true);
  expect(f.size).toBeGreaterThan(100 * 1024);
  expect(f.sig).toEqual([0x66, 0x74, 0x79, 0x70]); // MP4 ftyp
  expect(f.duration ?? 0).toBeGreaterThan(14.9);
  expect(f.duration ?? 0).toBeLessThan(15.1);

  // The finished file is cached: a second tap shares immediately inside the tap gesture.
  await expect(page.locator('#share-app')).toBeEnabled();
  await page.click('#share-app');
  await expect.poll(async () => (await shares(page)).length, { timeout: 3000 }).toBe(2);
  expect((await shares(page))[1].files[0].name).toBe(f.name);
  expect(errors).toEqual([]);
});

test('Share falls back to saving the story MP4 when the browser has no Web Share API', async ({ page }) => {
  // Unified Art can start on heavier forms than the old fixed ROOTS act; a headless 15 s 9:16
  // story encode can run past 90 s under CI load, so allow the same budget as the Web Share test.
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
  });
  await load(page);
  await page.click('#more');
  await expect(page.locator('#share-app')).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 240_000 }),
    page.click('#share-app'),
  ]);
  expect(download.suggestedFilename()).toMatch(/^tripfield-roads-story-9x16-15s-[a-z0-9]+\.(mp4|webm)$/);
  await expect(page.locator('#share-status')).toContainText('Sharing is not available');
  const path = await download.path();
  if (!path) throw new Error('download had no path');
  const buf = readFileSync(path);
  expect(buf.length).toBeGreaterThan(100 * 1024);
  expect(buf.subarray(4, 8).toString('ascii')).toBe('ftyp');
});

test('a damaged share link shows the damaged-link message on boot and never opens the piece', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#v=1&p=roads&s=1&c=0,20,2.4&d=AAAA');
  await expect(page.locator('#boot')).toBeVisible();
  await expect(page.locator('#piece')).toBeHidden();
  await expect(page.locator('#error')).toContainText('That link is damaged or from a newer version');
  await expect(page.locator('#error')).toBeVisible();
  await expect(page.locator('#go')).toBeEnabled();
  expect(errors).toEqual([]);
});
