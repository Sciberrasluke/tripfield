/**
 * M5 PNG export. `exportLayout(viewW,viewH)` (pure) validates the view and returns the exact
 * 2560-long-edge backing size + pointScale (width / display width) so CSS-relative mark sizes
 * match the screen. exportPng renders at logical=export pixels with pixelRatio 1 and
 * preserveDrawingBuffer, excludes HUD/overlay/passive/audio, then dispose(true) force-loses the
 * temporary WebGL context. Do not pre-size the canvas to export pixels before constructing the
 * renderer (see ADR 0005). Tests: tests/export.test.ts, e2e/export.spec.ts.
 */
import type { Trip } from '../data/types';
import { applyCameraAt, clampCam, createCamera, type CamState } from './camera';
import { FieldRenderer, type StyleInput } from './engine';
import { buildArtScene } from './arttypes';
import { PRESETS } from './presetCatalog';
import type { PresetId, PresetScene, Vec3 } from './types';
import { Vector3 } from 'three';
import { DEFAULT_IMAGE_RATIO, IMAGE_LONG_EDGE, IMAGE_POINT_REFERENCE_WIDTH, imageRatioDims, imageRatioFileTag, isImageRatio, type ImageRatio } from './imageConfig';
export { IMAGE_RATIOS, imageRatioDims, imageRatioFileTag, IMAGE_LONG_EDGE, type ImageRatio } from './imageConfig';

export interface ExportRequest {
  presetId: PresetId;
  trips: Trip[];
  cutoff: number;
  seed: number;
  camera: CamState;
  driftDeg?: number;
  /** Art type index of the category (0..n-1; defaults to the canonical first type). */
  artIndex?: number;
  /** Full style (palette, glyph, wave, texture) currently on screen. */
  style?: StyleInput;
  /** Viewport size; used by the screen-shaped export when `ratio` is omitted. */
  viewW: number;
  viewH: number;
  /** Fixed Instagram ratio (4:5, 1:1 or 9:16); overrides the viewport aspect. */
  ratio?: ImageRatio;
}

const DEFAULT_LONG_EDGE = 2560;
const FALLBACK_WIDTH = 2560;
const FALLBACK_HEIGHT = 1440;

/**
 * M5 PNG export size: scale the view so its long edge is `longEdge` (default 2560),
 * preserving aspect. Both edges are integers >= 1. Invalid inputs fall back to 2560x1440.
 */
export function exportSize(
  viewW: number,
  viewH: number,
  longEdge: number = DEFAULT_LONG_EDGE,
): { width: number; height: number } {
  const viewOk = typeof viewW === 'number' && typeof viewH === 'number'
    && Number.isFinite(viewW) && Number.isFinite(viewH) && viewW > 0 && viewH > 0;
  const edgeOk = typeof longEdge === 'number' && Number.isFinite(longEdge) && longEdge > 0;
  if (!viewOk || !edgeOk) return { width: FALLBACK_WIDTH, height: FALLBACK_HEIGHT };

  const edge = Math.max(1, Math.round(longEdge));
  if (viewW >= viewH) {
    return { width: edge, height: Math.max(1, Math.round((edge * viewH) / viewW)) };
  }
  return { width: Math.max(1, Math.round((edge * viewW) / viewH)), height: edge };
}

export interface ExportLayout {
  width: number;
  height: number;
  /** Backing-pixel size of one on-screen CSS pixel (point/text scale), 1 when the view is invalid. */
  pointScale: number;
  viewOk: boolean;
}

/**
 * Pure export layout: validate the display view, derive exact backing dimensions (long edge 2560,
 * aspect preserved) and the point-size multiplier that keeps marks the same relative size as on
 * screen. Invalid views fall back to 2560x1440 at scale 1.
 */
export function exportLayout(viewW: number, viewH: number, longEdge: number = DEFAULT_LONG_EDGE): ExportLayout {
  const viewOk = typeof viewW === 'number' && typeof viewH === 'number'
    && Number.isFinite(viewW) && Number.isFinite(viewH) && viewW > 0 && viewH > 0;
  if (!viewOk) return { width: FALLBACK_WIDTH, height: FALLBACK_HEIGHT, pointScale: 1, viewOk: false };
  const { width, height } = exportSize(viewW, viewH, longEdge);
  return { width, height, pointScale: width / viewW, viewOk: true };
}

/**
 * Fixed-ratio Instagram layout: exact long-edge-2560 dimensions for 4:5, 1:1 or 9:16, with a
 * phone-like pointScale (width / 390) so fixed stills look consistent across devices.
 */
export function imageRatioLayout(ratio: ImageRatio, longEdge: number = IMAGE_LONG_EDGE): ExportLayout {
  const r = isImageRatio(ratio) ? ratio : DEFAULT_IMAGE_RATIO;
  const { width, height } = imageRatioDims(r, longEdge);
  return { width, height, pointScale: width / IMAGE_POINT_REFERENCE_WIDTH, viewOk: true };
}

/**
 * M5 export: render the current preset state once on a detached canvas whose backing store is
 * exactly `exportLayout().width x height` (pixel ratio 1, logical view = export size), with
 * `pointScale = width / displayWidth` so points keep their on-screen CSS-relative proportions.
 * No passive shift, no pointer highlight, no audio, no drift animation: the camera is the base
 * state plus the optional frozen idle-drift azimuth (`driftDeg`).
 */
export interface BeautyFrame {
  camera: CamState;
  target: Vec3;
  /** Absolute camera zoom that makes the central ~70% of the art fill the output frame. */
  zoom: number;
  /** Estimated fraction of sampled art vertices visible after framing (majority). */
  visibleFraction: number;
}

function geometrySamples(scene: PresetScene): Vec3[] {
  const pts: Vec3[] = [];
  const pushArr = (arr: Float32Array, max: number): void => {
    const n = Math.floor(arr.length / 3);
    if (n <= 0) return;
    const stride = Math.max(1, Math.ceil(n / max));
    for (let i = 0; i < n; i += stride) pts.push([arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]]);
  };
  if (scene.points) pushArr(scene.points.positions, 300);
  if (scene.lines) pushArr(scene.lines.ends, 320);
  if (scene.glyphs) pushArr(scene.glyphs.centers, 300);
  if (pts.length === 0) {
    const b = scene.bounds;
    for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) pts.push([x, y, z]);
  }
  return pts;
}
function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.max(0, Math.min(sorted.length - 1, Math.round((sorted.length - 1) * q)));
  return sorted[i];
}
function projectSamples(scene: PresetScene, pts: Vec3[], cam: CamState, target: Vec3, aspect: number): { cam3: ReturnType<typeof createCamera>; xs: number[]; ys: number[] } {
  const cam3 = createCamera(scene.bounds, aspect);
  cam3.zoom = 1;
  applyCameraAt(cam3, scene.bounds, cam, target);
  const xs: number[] = []; const ys: number[] = [];
  const v = new Vector3();
  for (const p of pts) {
    v.set(p[0], p[1], p[2]).project(cam3);
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
    xs.push(v.x); ys.push(v.y);
  }
  return { cam3, xs, ys };
}
/** Centre the target on the projected geometry and measure central 90% extents in NDC. */
function measure(scene: PresetScene, pts: Vec3[], az: number, pol: number, dist: number, aspect: number): {
  target: Vec3; wx: number; hy: number; az: number; pol: number; dist: number;
} {
  const b = scene.bounds;
  const cx0 = (b.min[0] + b.max[0]) / 2, cy0 = (b.min[1] + b.max[1]) / 2, cz0 = (b.min[2] + b.max[2]) / 2;
  let target: Vec3 = [cx0, cy0, cz0];
  const camBase: CamState = { az, pol, dist };
  const radius = Math.max(0.5, 0.5 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]));
  let wx = 1, hy = 1;
  for (let it = 0; it < 2; it++) {
    const { cam3, xs, ys } = projectSamples(scene, pts, camBase, target, aspect);
    if (xs.length === 0) break;
    const sx = xs.slice().sort((a, c) => a - c);
    const sy = ys.slice().sort((a, c) => a - c);
    const x0 = quantile(sx, 0.15), x1 = quantile(sx, 0.85);
    const y0 = quantile(sy, 0.15), y1 = quantile(sy, 0.85);
    const dx = (x0 + x1) / 2, dy = (y0 + y1) / 2;
    wx = Math.max(1e-4, (x1 - x0) / 2); hy = Math.max(1e-4, (y1 - y0) / 2);
    if (it === 1) break;
    // Move the look-at target so the measured centre sits at screen centre (zoom = 1 here).
    const e = cam3.matrixWorld.elements;
    const right: Vec3 = [e[0], e[1], e[2]];
    const up: Vec3 = [e[4], e[5], e[6]];
    const distance = radius * dist;
    const halfH = Math.tan((42 * Math.PI) / 360) * distance;
    const halfW = halfH * aspect;
    const sxw = dx * halfW, syw = dy * halfH;
    target = [
      target[0] + right[0] * sxw + up[0] * syw,
      target[1] + right[1] * sxw + up[1] * syw,
      target[2] + right[2] * sxw + up[2] * syw,
    ];
  }
  return { target, wx, hy, az, pol, dist };
}

/**
 * Beauty framing for PNG export: chooses a 3/4 view angle (trying several azimuths/elevations
 * around the preset camera), centres the artwork, then zooms so the central ~90% of the art fills
 * the frame (central 70% box; majority visible, sparse outliers cropped). This is deliberately independent of the
 * live autopilot camera: exports should be well-composed stills, close-up and screen-filling.
 */
export function beautyExportFrame(scene: PresetScene, preset: PresetId, viewW: number, viewH: number): BeautyFrame | null {
  if (preset === 'receipt') return null;
  const pts = geometrySamples(scene);
  if (pts.length < 4) return null;
  const aspect = viewW / Math.max(1, viewH);
  const baseAz = scene.camera.azimuthDeg;
  const basePol = scene.camera.polarDeg;
  const dist = Math.max(1.35, Math.min(1.85, scene.camera.distanceMul * 0.9));
  const azCand = [baseAz + 32, baseAz + 46, baseAz - 34, baseAz - 48, baseAz + 62, baseAz - 62, baseAz + 18];
  const portrait = aspect < 0.85;
  const polCand = portrait
    ? [Math.max(48, Math.min(62, basePol + 6)), 58, Math.max(46, Math.min(60, basePol + 12))]
    : [Math.max(38, Math.min(56, basePol + 4)), Math.max(36, Math.min(54, basePol - 4)), Math.max(40, Math.min(58, 50))];
  let best: { frame: BeautyFrame } | null = null;
  let bestAny: { frame: BeautyFrame } | null = null;
  let bestScore = -Infinity;
  let bestAnyScore = -Infinity;
  for (const azRaw of azCand) {
    const az = ((azRaw % 360) + 360) % 360;
    for (const pol of polCand) {
      // Refine target, then measure extents again.
      const m1 = measure(scene, pts, az, pol, dist, aspect);
      const zoomRaw = Math.min(0.94 / Math.max(m1.wx, 0.001), 0.94 / Math.max(m1.hy, 0.001));
      const zoom = Math.max(0.2, Math.min(6, zoomRaw));
      const p = projectSamples(scene, pts, { az, pol, dist }, m1.target, aspect);
      if (p.xs.length === 0) continue;
      let inside = 0;
      for (let i = 0; i < p.xs.length; i++) {
        if (Math.abs(p.xs[i] * zoom) <= 1 && Math.abs(p.ys[i] * zoom) <= 1) inside++;
      }
      const visibleFraction = inside / p.xs.length;
      const fillX = Math.min(1, m1.wx * zoom);
      const fillY = Math.min(1, m1.hy * zoom);
      const balance = Math.min(fillX, fillY) / Math.max(0.001, Math.max(fillX, fillY));
      const score = balance * 0.62 + visibleFraction * 0.38 + (fillX > 0.2 && fillY > 0.2 ? 0.15 : 0);
      const frame: BeautyFrame = { camera: { az, pol, dist }, target: m1.target, zoom, visibleFraction };
      if (visibleFraction >= 0.52 && score > bestAnyScore) { bestAnyScore = score; bestAny = { frame }; }
      if (visibleFraction >= 0.62 && score > bestScore) { bestScore = score; best = { frame }; }
    }
  }
  return (best ?? bestAny)?.frame ?? null;
}

export async function exportPng(req: ExportRequest): Promise<Blob> {
  // Card text is drawn with webfonts; wait (best effort) so the export uses the loaded faces.
  if (typeof document !== 'undefined') {
    const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    try { await fonts?.ready; } catch { /* fonts.ready is best-effort */ }
  }

  const layout = req.ratio ? imageRatioLayout(req.ratio) : exportLayout(req.viewW, req.viewH);
  const { width, height, pointScale } = layout;
  const canvas = document.createElement('canvas');
  // The canvas is created at its FINAL backing size; FieldRenderer gets pixelRatio 1, so Three's
  // setPixelRatio/setSize never inflates it transiently and the final dimensions are exact for
  // every aspect ratio (no floor/round off-by-one, no invalid-view mega-canvas).
  canvas.width = width;
  canvas.height = height;

  const engine = new FieldRenderer(canvas, { preserveDrawingBuffer: true, pixelRatio: 1, pointScale });
  try {
    // Slice-reveal presets must be built from the full history and revealed by setCutoff, matching
    // the on-screen scene exactly (accent + future geometry) when exporting at a partial cutoff.
    const sliceReveal = !PRESETS[req.presetId].aggregate && req.presetId !== 'receipt';
    const scene = buildArtScene(req.presetId, req.artIndex ?? 0, req.trips, sliceReveal ? Infinity : req.cutoff, req.seed);
    engine.setScene(scene);
    engine.setParallaxMode(null);
    engine.setStyle(req.style ?? { accent: '#C8FF1E', glyph: 0 });
    engine.setCutoff(req.cutoff);
    const beauty = beautyExportFrame(scene, req.presetId, width, height);
    if (beauty) {
      // Beauty still: close 3/4 view, centred, majority of the art filling the frame.
      engine.setAutoCamera({ az: 0, pol: 0, distMul: 1, target: beauty.target, mix: 1, zoomTarget: beauty.zoom });
      engine.setCamera(clampCam(beauty.camera));
    } else {
      engine.setCamera(clampCam({
        az: req.camera.az + (req.driftDeg ?? 0),
        pol: req.camera.pol,
        dist: req.camera.dist,
      }));
    }
    engine.renderFrame();
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`exportPng: toBlob returned null for preset "${req.presetId}"`));
      }, 'image/png');
    });
  } finally {
    // Release the temporary WebGL context and the large backing store promptly: repeated exports
    // must not exhaust the active-context budget or hold a 2560px RGBA buffer while PNG encodes.
    canvas.width = 0;
    canvas.height = 0;
    engine.dispose(true);
  }
}

/** M5 download: `tripfield-<presetId>[-<ratio>].png` via a temporary anchor + object URL. */
export function downloadPng(blob: Blob, presetId: string, ratio?: ImageRatio): void {
  const tag = ratio && isImageRatio(ratio) ? `-${imageRatioFileTag(ratio)}` : '';
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tripfield-${presetId}${tag}.png`;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
