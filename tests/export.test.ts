import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { loadTrips } from '../src/data/index';
import { buildArtScene } from '../src/render/arttypes';
import { applyCameraAt, createCamera } from '../src/render/camera';
import { beautyExportFrame, exportLayout, exportSize, imageRatioLayout, imageRatioDims, IMAGE_RATIOS } from '../src/render/exportPng';
import type { PresetId, PresetScene } from '../src/render/types';

describe('M5 PNG export sizing', () => {
  it('imports in node without a DOM (no engine construction at module load)', () => {
    expect(typeof exportSize).toBe('function');
  });

  it('scales portrait views to a 2560 long edge', () => {
    // 390/844 * 2560 = 1182.94 -> 1183 (Math.round; the prompt's 1182 was an arithmetic slip).
    expect(exportSize(390, 844)).toEqual({ width: 1183, height: 2560 });
  });

  it('scales landscape views to a 2560 long edge', () => {
    expect(exportSize(844, 390)).toEqual({ width: 2560, height: 1183 });
  });

  it('handles square, desktop and extreme aspect ratios', () => {
    expect(exportSize(500, 500)).toEqual({ width: 2560, height: 2560 });
    expect(exportSize(1440, 900)).toEqual({ width: 2560, height: 1600 });
    expect(exportSize(1, 10000)).toEqual({ width: 1, height: 2560 });
    expect(exportSize(10000, 1)).toEqual({ width: 2560, height: 1 });
  });

  it('honours an explicit long edge', () => {
    expect(exportSize(390, 844, 1280)).toEqual({ width: 591, height: 1280 });
    expect(exportSize(844, 390, 1280)).toEqual({ width: 1280, height: 591 });
    expect(exportSize(1920, 1080, 3840)).toEqual({ width: 3840, height: 2160 });
    expect(exportSize(844, 390, undefined)).toEqual({ width: 2560, height: 1183 });
  });

  it('keeps both edges at least 1 for tiny long edges', () => {
    expect(exportSize(390, 844, 1)).toEqual({ width: 1, height: 1 });
    expect(exportSize(1000, 1, 100)).toEqual({ width: 100, height: 1 });
    expect(exportSize(1, 1000, 100)).toEqual({ width: 1, height: 100 });
  });

  it('falls back to 2560x1440 when view dimensions are invalid', () => {
    const fb = { width: 2560, height: 1440 };
    expect(exportSize(0, 844)).toEqual(fb);
    expect(exportSize(390, 0)).toEqual(fb);
    expect(exportSize(-390, 844)).toEqual(fb);
    expect(exportSize(390, -844)).toEqual(fb);
    expect(exportSize(Number.NaN, 844)).toEqual(fb);
    expect(exportSize(390, Number.NaN)).toEqual(fb);
    expect(exportSize(Number.POSITIVE_INFINITY, 844)).toEqual(fb);
    expect(exportSize(390, Number.POSITIVE_INFINITY)).toEqual(fb);
    expect(exportSize(undefined as unknown as number, 844)).toEqual(fb);
    expect(exportSize(390, '844' as unknown as number)).toEqual(fb);
  });

  it('falls back to 2560x1440 when the long edge is invalid', () => {
    const fb = { width: 2560, height: 1440 };
    expect(exportSize(390, 844, 0)).toEqual(fb);
    expect(exportSize(390, 844, -10)).toEqual(fb);
    expect(exportSize(390, 844, Number.NaN)).toEqual(fb);
    expect(exportSize(390, 844, Number.POSITIVE_INFINITY)).toEqual(fb);
    expect(exportSize(390, 844, Number.NEGATIVE_INFINITY)).toEqual(fb);
  });

  it('always returns positive integers', () => {
    const cases: Array<[number, number, number?]> = [
      [390, 844], [844, 390], [1, 1], [123.4, 56.7], [1440, 900], [17, 1023], [2560, 1, 7],
    ];
    for (const [w, h, l] of cases) {
      const out = l === undefined ? exportSize(w, h) : exportSize(w, h, l);
      expect(Number.isInteger(out.width)).toBe(true);
      expect(Number.isInteger(out.height)).toBe(true);
      expect(out.width).toBeGreaterThanOrEqual(1);
      expect(out.height).toBeGreaterThanOrEqual(1);
    }
  });

  it('exportLayout keeps point proportions and exact backing size for every valid aspect', () => {
    const portrait = exportLayout(390, 844);
    expect([portrait.width, portrait.height]).toEqual([1183, 2560]);
    expect(portrait.pointScale).toBeCloseTo(1183 / 390, 12);
    expect(portrait.viewOk).toBe(true);
    const landscape = exportLayout(844, 390);
    expect([landscape.width, landscape.height]).toEqual([2560, 1183]);
    expect(landscape.pointScale).toBeCloseTo(2560 / 844, 12);
    const square = exportLayout(500, 500);
    expect([square.width, square.height, square.pointScale]).toEqual([2560, 2560, 2560 / 500]);
    // Extreme views still get positive integer dimensions and a sane point scale.
    const thin = exportLayout(1, 10000);
    expect([thin.width, thin.height]).toEqual([1, 2560]);
    expect(thin.pointScale).toBe(1);
    const wide = exportLayout(10000, 1);
    expect([wide.width, wide.height]).toEqual([2560, 1]);
    expect(wide.pointScale).toBeCloseTo(0.256, 12);
  });

  it('exportLayout falls back cleanly for invalid views (no mega-canvas scale)', () => {
    for (const [w, h] of [[0, 844], [390, 0], [390, -1], [NaN, 844], [390, Infinity]] as Array<[number, number]>) {
      expect(exportLayout(w, h)).toEqual({ width: 2560, height: 1440, pointScale: 1, viewOk: false });
    }
  });
});


describe('Image ratio export options (Instagram)', () => {
  it('offers 4:5, 1:1 and 9:16 with exact long-edge-2560 dimensions', () => {
    expect(IMAGE_RATIOS).toEqual(['4:5', '1:1', '9:16']);
    expect(imageRatioDims('4:5')).toEqual({ width: 2048, height: 2560 });
    expect(imageRatioDims('1:1')).toEqual({ width: 2560, height: 2560 });
    expect(imageRatioDims('9:16')).toEqual({ width: 1440, height: 2560 });
    expect(imageRatioDims('9:16', 1080)).toEqual({ width: 608, height: 1080 });
  });

  it('keeps a consistent phone-like point scale for fixed ratios', () => {
    const r45 = imageRatioLayout('4:5');
    expect([r45.width, r45.height, r45.viewOk]).toEqual([2048, 2560, true]);
    expect(r45.pointScale).toBeCloseTo(2048 / 390, 10);
    const r11 = imageRatioLayout('1:1');
    expect([r11.width, r11.height]).toEqual([2560, 2560]);
    expect(r11.pointScale).toBeCloseTo(2560 / 390, 10);
    const r916 = imageRatioLayout('9:16');
    expect([r916.width, r916.height]).toEqual([1440, 2560]);
    expect(r916.pointScale).toBeCloseTo(1440 / 390, 10);
  });
});

describe('M5 beauty export framing', () => {
  const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
  const CATS: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo'];
  function samples(scene: PresetScene): [number, number, number][] {
    const out: [number, number, number][] = [];
    const arrs: Float32Array[] = [];
    if (scene.points) arrs.push(scene.points.positions);
    if (scene.lines) arrs.push(scene.lines.ends);
    if (scene.glyphs) arrs.push(scene.glyphs.centers);
    for (const a of arrs) {
      const n = Math.floor(a.length / 3);
      const stride = Math.max(1, Math.ceil(n / 400));
      for (let i = 0; i < n; i += stride) out.push([a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]);
    }
    return out;
  }
  function stats(scene: PresetScene, preset: PresetId, w: number, h: number): { vis: number; fill: number; off: number } {
    const f = beautyExportFrame(scene, preset, w, h);
    expect(f).not.toBeNull();
    if (!f) return { vis: 0, fill: 0, off: 1 };
    expect(f.zoom).toBeGreaterThan(0.2);
    expect(f.zoom).toBeLessThanOrEqual(6);
    expect(f.visibleFraction).toBeGreaterThanOrEqual(0.5);
    expect(f.camera.pol).toBeGreaterThanOrEqual(0);
    expect(f.camera.pol).toBeLessThanOrEqual(85);
    const pts = samples(scene);
    const cam = createCamera(scene.bounds, w / h);
    cam.zoom = f.zoom;
    applyCameraAt(cam, scene.bounds, f.camera, f.target);
    const xs: number[] = []; const ys: number[] = [];
    let inside = 0;
    const v = new Vector3();
    for (const p of pts) {
      v.set(p[0], p[1], p[2]).project(cam);
      xs.push(v.x); ys.push(v.y);
      if (Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1) inside++;
    }
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const q = (s: number[], k: number): number => s[Math.max(0, Math.min(s.length - 1, Math.round((s.length - 1) * k)))];
    const fx = (q(xs, 0.85) - q(xs, 0.15)) / 2, fy = (q(ys, 0.85) - q(ys, 0.15)) / 2;
    return {
      vis: inside / Math.max(1, pts.length),
      fill: Math.max(fx, fy),
      off: Math.max(Math.abs((q(xs, 0.15) + q(xs, 0.85)) / 2), Math.abs((q(ys, 0.15) + q(ys, 0.85)) / 2)),
    };
  }
  it('close-up portrait and landscape frames keep the majority visible, centred and filling the frame', () => {
    let checked = 0;
    for (const preset of CATS) {
      for (const ai of [0, 6, 7]) {
        const scene = buildArtScene(preset, ai, trips, Infinity, 42);
        for (const [w, h] of [[1183, 2560], [2560, 1600]]) {
          const s = stats(scene, preset, w, h);
          expect(s.vis, `${preset} ${ai} ${w}x${h} visible`).toBeGreaterThanOrEqual(0.52);
          expect(s.fill, `${preset} ${ai} ${w}x${h} fill`).toBeGreaterThanOrEqual(0.65);
          expect(s.off, `${preset} ${ai} ${w}x${h} centre`).toBeLessThanOrEqual(0.35);
          checked++;
        }
      }
    }
    expect(checked).toBe(30);
  });
  it('keeps the receipt card on its straight-on fitted framing', () => {
    const scene = buildArtScene('receipt', 0, trips, Infinity, 42);
    expect(beautyExportFrame(scene, 'receipt', 1183, 2560)).toBeNull();
  });
});
