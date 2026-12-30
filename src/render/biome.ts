/**
 * Biome art types: 5 procedural variants per visual category (index 1..5; index 0 is the
 * canonical preset in ./presets/*.ts). Every variant is built from the shared flora primitives
 * so the whole gallery reads as one living terrarium grown from travel data.
 */
import type { Trip } from '../data/types';
import type { Hit, PresetScene, Vec3 } from './types';
import { LineBuilder, PointBuilder, regionMap, timeSpan, type RegionMap } from './presets/shared';
import {
  basisFromDir, bellFlower, bloom, coralFan, frond, grassBlade, growthRing, leafOn, leavesAlong,
  lilyPad, mushroom, polyline, rootSystem, seedHead, sporeCloud, stemPoints, TAU, vAdd, vLerp, vMul, vNorm,
} from './flora';
import { mulberry32 } from '../util/seeded';

export type BiomeBuilder = (trips: Trip[], cutoff: number, seed: number) => PresetScene;
const DATUM = -8.64e15;

function spatial(t: Trip): boolean {
  return t.lat0 !== null && t.lng0 !== null && t.lat1 !== null && t.lng1 !== null;
}
function densityOf(n: number): number {
  return Math.min(1, 1.55 / Math.sqrt(Math.max(1, n / 22)));
}
export function tripKey(t: Trip): string {
  return `${t.t0}|${t.lat0}|${t.lng0}|${t.lat1}|${t.lng1}|${t.km}|${t.fareRank}|${t.product}`;
}
export function keyHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function topFareIndex(trips: readonly Trip[], cutoff: number): number {
  let idx = -1, best = -Infinity;
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (t.t0 > cutoff || t.fareRank === null) continue;
    if (t.fareRank > best) { best = t.fareRank; idx = i; }
  }
  return idx;
}
function projectTrips(trips: readonly Trip[]): {
  regions: RegionMap;
  pt: (i: number, which: 0 | 1) => [number, number] | null;
} {
  const regions = regionMap(trips);
  return {
    regions,
    pt: (i, which) => {
      const t = trips[i];
      const panel = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
      const lat = which === 0 ? t.lat0 : t.lat1;
      const lng = which === 0 ? t.lng0 : t.lng1;
      return lat === null || lng === null ? null : panel.project(lat, lng);
    },
  };
}
function groundLoop(lb: LineBuilder, cx: number, cz: number, hw: number, hh: number, seed: number, b: number, y = 0.002): void {
  let px = 0, pz = 0;
  const N = 44;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * TAU;
    const wob = 1 + 0.035 * Math.sin(a * 5 + seed) + 0.02 * Math.sin(a * 11 + seed * 2);
    const x = cx + Math.cos(a) * hw * 0.9 * wob;
    const z = cz + Math.sin(a) * hh * 0.9 * wob;
    if (i > 0) lb.add(px, y, pz, x, y, z, b, 0, DATUM);
    px = x; pz = z;
  }
}

interface CityCell { panel: number; latKey: number; lngKey: number; count: number; key: string; }
function cKey(latKey: number, lngKey: number): number { return (latKey + 9000) * 36001 + (lngKey + 18000); }
interface CityData {
  regions: RegionMap;
  pickupCells: CityCell[];
  dropCells: CityCell[];
  /** Keys of every occupied pickup cell, so drop-off cells can be tested in O(1). */
  pickupKeys: Set<string>;
  maxByPanel: Map<number, number>;
  tallestKey: string | null;
  tMin: number;
  tMax: number;
  tSpanAll: number;
}
function cityCells(trips: readonly Trip[], cutoff: number): CityData {
  const regions = regionMap(trips);
  const { tMin, tMax } = timeSpan(trips);
  const tSpanAll = Math.max(1, tMax - tMin);
  const pickups = new Map<string, CityCell>();
  const drops = new Map<string, CityCell>();
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (t.t0 > cutoff) continue;
    const p = regions.panelOf[i] ?? 0;
    if (t.lat0 !== null && t.lng0 !== null) {
      const latKey = Math.round(t.lat0 / 0.01), lngKey = Math.round(t.lng0 / 0.01);
      const k = `${p}:${cKey(latKey, lngKey)}`;
      const c = pickups.get(k);
      if (c) c.count++; else pickups.set(k, { panel: p, latKey, lngKey, count: 1, key: k });
    }
    if (t.lat1 !== null && t.lng1 !== null) {
      const latKey = Math.round(t.lat1 / 0.01), lngKey = Math.round(t.lng1 / 0.01);
      const k = `${p}:${cKey(latKey, lngKey)}`;
      const c = drops.get(k);
      if (c) c.count++; else drops.set(k, { panel: p, latKey, lngKey, count: 1, key: k });
    }
  }
  const byCell = (a: CityCell, b: CityCell): number => a.panel - b.panel || a.latKey - b.latKey || a.lngKey - b.lngKey;
  const pickupCells = [...pickups.values()].sort(byCell);
  const dropCells = [...drops.values()].sort(byCell);
  const pickupKeys = new Set(pickups.keys());
  const maxByPanel = new Map<number, number>();
  for (const c of pickupCells) {
    const m = maxByPanel.get(c.panel) ?? 0;
    if (c.count > m) maxByPanel.set(c.panel, c.count);
  }
  let tallestKey: string | null = null;
  let tallest = 0;
  for (const c of pickupCells) {
    if (c.count > tallest) { tallest = c.count; tallestKey = c.key; }
  }
  return { regions, pickupCells, dropCells, pickupKeys, maxByPanel, tallestKey, tMin, tMax, tSpanAll };
}
function drawTrails(
  lb: LineBuilder, pb: PointBuilder, trips: readonly Trip[], cutoff: number,
  regions: RegionMap, tMin: number, tSpanAll: number, seed: number,
  opts: { arch: number; cap: number; yBase: number; yAmp: number; bloomTrail?: boolean },
): void {
  // Decorate-sort-undecorate: t0 first, then the exact tripKey string tie-break (stable for equal
  // keys, matching the original comparator), with each key built once and reused for the RNG.
  const ordered: { t: Trip; i: number; k: string }[] = [];
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (t.t0 <= cutoff) ordered.push({ t, i, k: tripKey(t) });
  }
  ordered.sort((a, b) => a.t.t0 - b.t.t0 || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  const step = ordered.length > opts.cap ? Math.ceil(ordered.length / opts.cap) : 1;
  const density = densityOf(trips.length);
  for (let oi = 0; oi < ordered.length; oi += step) {
    const { t, i, k } = ordered[oi];
    if (!spatial(t)) continue;
    const panel = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
    const [x0, z0] = panel.project(t.lat0 as number, t.lng0 as number);
    const [x1, z1] = panel.project(t.lat1 as number, t.lng1 as number);
    const rank = t.fareRank ?? 0;
    const kmNorm = Math.max(0, Math.min(1, (t.km ?? 0) / 40));
    const scale = 0.45 + 0.55 * (panel.hh / 0.92);
    const u = Math.max(0, Math.min(1, (t.t0 - tMin) / tSpanAll));
    const rng = mulberry32((keyHash(k) ^ Math.imul(seed, 2246822519)) >>> 0);
    const pts: Vec3[] = [];
    const segs = trips.length <= 600 ? 7 : 4;
    for (let s = 0; s <= segs; s++) {
      const f = s / segs;
      const bend = Math.sin(Math.PI * f) * ((rng() - 0.5) * 0.2 + (u - 0.5) * 0.07);
      const dx = x1 - x0, dz = z1 - z0;
      const len = Math.hypot(dx, dz) || 1;
      pts.push([
        x0 + dx * f - (dz / len) * bend,
        opts.yBase + opts.yAmp * u * scale + (0.04 + opts.arch * kmNorm + 0.05 * rank) * scale * Math.sin(Math.PI * f),
        z0 + dz * f + (dx / len) * bend,
      ]);
    }
    polyline(lb, pts, (0.16 + 0.3 * rank) * density, (0.11 + 0.22 * rank) * density, 0, t.t0);
    const tip = pts[pts.length - 1];
    pb.add(tip[0], tip[1], tip[2], 0.36 + 0.28 * rank, rank > 0.85 ? 1 : 0, t.t0);
    if (opts.bloomTrail && trips.length <= 500) {
      const mid = pts[Math.floor(pts.length / 2)];
      pb.add(mid[0], mid[1] + 0.008, mid[2], 0.28, 0, t.t0);
    }
  }
}

/* ------------------------------------------------------------------ */
/* ROOTS (id roads) variants                                           */
/* ------------------------------------------------------------------ */

/** 2 · VINE — one climbing vine per ride, leaves and a bell flower rising from the soil line. */
export const rootVine: BiomeBuilder = (trips, cutoff, seed) => {
  const { tMin, tMax } = timeSpan(trips);
  const span = Math.max(1, tMax - tMin);
  const included = trips.map((t, i) => ({ t, i })).filter((x) => x.t.t0 <= cutoff);
  let maxKm = 1;
  for (const { t } of included) maxKm = Math.max(maxKm, t.km ?? 0);
  const top = topFareIndex(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const baseline = -0.38;
  for (let k = 0; k < 5; k++) {
    const z = -0.3 + k * 0.15;
    let px = -0.98, py = baseline, pz = z;
    for (let s = 1; s <= 24; s++) {
      const x = -0.98 + (1.96 * s) / 24;
      const zz = z + Math.sin(s * 0.7 + k + seed) * 0.03;
      lb.add(px, py, pz, x, py, zz, 0.12, 0, DATUM); px = x; pz = zz;
    }
  }
  const stride = Math.max(1, Math.ceil(included.length / 160));
  included.forEach(({ t, i }, idx) => {
    const topHit = i === top;
    if (idx % stride !== 0 && !topHit) return;
    const rank = t.fareRank ?? 0;
    const kmNorm = Math.max(0, Math.min(1, (t.km ?? 0) / Math.max(1, maxKm)));
    const u = (t.t0 - tMin) / span;
    const rng = mulberry32((i + 1) * 2654435761 + seed);
    const x = -0.95 + 1.9 * (0.04 + 0.92 * u);
    const z = (rng() - 0.5) * 0.62;
    const height = 0.22 + 0.62 * (0.55 * kmNorm + 0.45 * rank) + 0.12 * rng();
    const topPt: Vec3 = [x + (rng() - 0.5) * 0.18, baseline + height, z + (rng() - 0.5) * 0.16];
    const stem = stemPoints([x, baseline, z], topPt, height * 0.12, 0.085, seed + i, 8);
    const bright = 0.42 + 0.36 * rank;
    polyline(lb, stem, bright, bright * 0.65, topHit ? 1 : 0, t.t0);
    leavesAlong(lb, stem, trips.length <= 200 ? 5 : 3, 0.055 + 0.03 * kmNorm, bright * 0.9, topHit ? 0.7 : 0.25, t.t0, i + seed, 0.2, 0.86);
    const tip = stem[stem.length - 1];
    bellFlower(lb, pb, tip, vNorm([0.15 * Math.cos(i), 1, 0.15 * Math.sin(i)]), 0.06 + 0.04 * rank, 0.035 + 0.025 * rank, 0.62 + 0.3 * rank, topHit ? 1 : rank > 0.8 ? 0.5 : 0, t.t0, i);
    pb.add(x, baseline, z, 0.55 + 0.2 * rank, topHit ? 1 : 0, t.t0);
    hits.push({ key: i, t: t.t0, a: [x, baseline, z], b: tip, tripIndex: i });
  });
  // Phase 1K: scattered groundcover sprigs fill the trellis gaps at the back and edges.
  const spRng = mulberry32((seed ^ 0x51b1) >>> 0);
  for (let k = 0; k < 22; k++) {
    const x = (spRng() * 2 - 1) * 0.9;
    const z = (spRng() - 0.5) * 0.48;
    const h = 0.14 + 0.24 * spRng();
    const tip: Vec3 = [x + (spRng() - 0.5) * 0.12, baseline + h, z + (spRng() - 0.5) * 0.1];
    const st = stemPoints([x, baseline, z], tip, h * 0.12, 0.05, k + seed, 5);
    polyline(lb, st, 0.19 + 0.1 * spRng(), 0.14, 0.05, DATUM);
    leavesAlong(lb, st, 2, 0.036 + 0.02 * spRng(), 0.20, 0.06, DATUM, k + seed, 0.22, 0.78);
    bellFlower(lb, pb, tip, vNorm([0.12 * Math.cos(k), 1, 0.12 * Math.sin(k)]), 0.036 + 0.02 * spRng(), 0.022 + 0.014 * spRng(), 0.24 + 0.12 * spRng(), 0.06, DATUM, k);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.02, -0.44, -0.46], max: [1.02, 0.62, 0.46] },
    camera: { azimuthDeg: 18, polarDeg: 64, distanceMul: 1.8 }, aggregate: false, hits,
  };
};

/** 3 · MYCELIUM — roots and hyphae fan across the ground from every pickup to its drop-off. */
export const rootMycelium: BiomeBuilder = (trips, cutoff, seed) => {
  const { regions, pt } = projectTrips(trips);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  regions.panels.forEach((p, i) => groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + i, 0.13));
  const stride = Math.max(1, Math.ceil(trips.length / 520));
  for (let i = 0; i < trips.length; i += stride) {
    const t = trips[i];
    if (t.t0 > cutoff || !spatial(t)) continue;
    const a = pt(i, 0), b = pt(i, 1);
    if (!a || !b) continue;
    const rank = t.fareRank ?? 0;
    const rng = mulberry32((i + 1) * 2654435761 + seed);
    rootSystem(lb, pb, a[0], a[1], b[0], b[1], 0.022, 0.7 + 0.28 * rank, rank > 0.84 ? 0.6 : 0.34, t.t0, rng, 2, 0.09);
    pb.add(a[0], 0.03, a[1], 0.92 + 0.08 * rank, rank > 0.84 ? 1 : 0, t.t0);
    hits.push({ key: i, t: t.t0, a: [a[0], 0.03, a[1]], b: [b[0], 0.03, b[1]], tripIndex: i });
  }
  sporeCloud(pb, 0, 0.14, 0, 1.06, 0.26, 1.06, 190, 0.48, 0.3, DATUM, mulberry32((seed ^ 0x22) >>> 0));
  // A few loose root runners curl outward from each panel edge to widen the colony.
  const rr = mulberry32((seed ^ 0x2f) >>> 0);
  regions.panels.forEach((p) => {
    for (let k = 0; k < 9; k++) {
      const a = rr() * TAU;
      const x0 = p.cx + Math.cos(a) * p.hw * 0.92;
      const z0 = p.cz + Math.sin(a) * p.hh * 0.92;
      const len = 0.12 + 0.14 * rr();
      const pts: Vec3[] = [];
      for (let s = 0; s <= 5; s++) {
        const f = s / 5;
        const aa = a + Math.sin(f * 2.4 + k) * 0.45;
        pts.push([x0 + Math.cos(aa) * len * f, 0.015 + 0.01 * Math.sin(f * Math.PI), z0 + Math.sin(aa) * len * f]);
      }
      polyline(lb, pts, 0.46 + 0.14 * rr(), 0.26, 0.14, DATUM);
    }
  });
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -0.02, -1.04], max: [1.06, 0.4, 1.04] },
    camera: { azimuthDeg: 26, polarDeg: 32, distanceMul: 1.62 }, aggregate: false, hits,
  };
};

/** 4 · FERN — one great crown of unfurling fronds; each frond is a ride, rising and arcing out. */
export const rootFern: BiomeBuilder = (trips, cutoff, seed) => {
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const inc = trips.map((t, i) => ({ t, i })).filter((x) => x.t.t0 <= cutoff && spatial(x.t));
  let maxKm = 1;
  for (const x of inc) maxKm = Math.max(maxKm, x.t.km ?? 0);
  const stride = Math.max(1, Math.ceil(inc.length / 74));
  const chosen = inc.filter((_, k) => k % stride === 0);
  // Root knot and inner coil at the crown.
  growthRing(lb, 0, 0.012, 0, 0.09, 0.04, mulberry32((seed ^ 0xf3) >>> 0), 0.34, 0.12, DATUM, 28);
  growthRing(lb, 0, 0.014, 0, 0.17, 0.05, mulberry32((seed ^ 0xf4) >>> 0), 0.2, 0.08, DATUM, 32);
  const rng = mulberry32((seed ^ 0xfe4b) >>> 0);
  // Tall outer crown first so the smaller inner fronds sit in front.
  chosen.forEach(({ t, i }, k) => {
    const rank = t.fareRank ?? 0;
    const kmN = Math.max(0, Math.min(1, (t.km ?? 0) / maxKm));
    const bearing = t.bearing !== null ? t.bearing * (Math.PI / 180) : k * 2.399963 + seed * 0.1;
    const a = bearing + Math.sin(i * 1.7 + seed) * 0.34;
    const len = 0.44 + 0.5 * kmN + 0.08 * rank;
    const startR = 0.11 + 0.075 * rng();
    const base: Vec3 = [Math.cos(a) * startR, 0.025 + 0.02 * rng(), Math.sin(a) * startR];
    const dir = vNorm([Math.cos(a), 0.24 + 0.26 * kmN, Math.sin(a)]);
    const accent = rank > 0.8 ? 0.8 : 0.2;
    const bright = 0.32 + 0.22 * kmN + 0.14 * rank;
    frond(lb, pb, base, dir, [0, 1, 0], len, 0.52 + 0.24 * kmN, trips.length <= 190 ? 9 : 6, bright, accent, t.t0, i * 0.7 + seed, 0.1 + 0.12 * kmN);
    lb.add(0, 0.01, 0, base[0], base[1], base[2], bright * 0.8, accent * 0.4, t.t0);
    pb.add(0, 0.03, 0, 0.75, accent * 0.5, t.t0);
    const tip: Vec3 = [base[0] + dir[0] * len, base[1] + dir[1] * len + 0.18, base[2] + dir[2] * len];
    if (k < 26) hits.push({ key: i, t: t.t0, a: [0, 0.03, 0], b: tip, tripIndex: i });
  });
  // A second ring of young croziers curls tight around the crown for density.
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * TAU + seed * 0.13;
    const base: Vec3 = [Math.cos(a) * 0.07, 0.03, Math.sin(a) * 0.07];
    const dir = vNorm([Math.cos(a), 0.72, Math.sin(a)]);
    frond(lb, pb, base, dir, [0, 1, 0], 0.24 + 0.1 * rng(), 0.28, 4, 0.34 + 0.12 * rng(), 0.25, DATUM, k * 1.3, 0.32);
  }
  // Phase 1K: satellite fern crowns around the hero plant so zoomed-out and background views
  // read as a fern grove rather than a single plant floating in empty space.
  const satRng = mulberry32((seed ^ 0xfe4d) >>> 0);
  for (let k = 0; k < 12; k++) {
    const ang = k * 2.399963229728653 + seed * 0.31;
    const rad = k === 0 ? 0.40 : 0.40 + 0.26 * satRng();
    const sx = Math.cos(ang) * rad, sz = Math.sin(ang) * rad;
    const sScale = 0.40 + 0.30 * satRng();
    growthRing(lb, sx, 0.012, sz, 0.16 * sScale, 0.055 * sScale, satRng, 0.16, 0.05, DATUM, 20);
    const fronds = 5 + Math.round(2 * satRng());
    for (let f = 0; f < fronds; f++) {
      const fa = (f / fronds) * TAU + satRng() * 0.6;
      const base: Vec3 = [sx + Math.cos(fa) * 0.07 * sScale, 0.02, sz + Math.sin(fa) * 0.07 * sScale];
      const dir = vNorm([Math.cos(fa), 0.36 + 0.30 * satRng(), Math.sin(fa)]);
      frond(lb, pb, base, dir, [0, 1, 0], 0.22 + 0.18 * sScale + 0.08 * satRng(), 0.44 + 0.2 * satRng(), 4 + Math.round(satRng() * 2), 0.13 + 0.10 * satRng(), 0.06, DATUM, k * 3.1 + f, 0.18);
    }
    if (k < 6) pb.add(sx, 0.13 * sScale, sz, 0.30, 0.12, DATUM);
  }
  // Spores lifting off the crowns.
  sporeCloud(pb, 0, 0.42, 0, 0.96, 0.44, 0.96, 78, 0.3, 0.2, DATUM, mulberry32((seed ^ 0xfe4c) >>> 0));
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.12, -0.04, -1.12], max: [1.12, 1.05, 1.12] },
    camera: { azimuthDeg: 24, polarDeg: 48, distanceMul: 1.62 }, aggregate: false, hits,
  };
};

/** 5 · SEEDFALL — rides let go as floating dandelion clocks; seeds drift high above the ground. */
export const rootSeedfall: BiomeBuilder = (trips, cutoff, seed) => {
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const { regions, pt } = projectTrips(trips);
  regions.panels.forEach((p, i) => groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + i, 0.14));
  const inc = trips.map((t, i) => ({ t, i })).filter((x) => x.t.t0 <= cutoff && spatial(x.t));
  const stride = Math.max(1, Math.ceil(inc.length / 84));
  const rng = mulberry32((seed ^ 0x5eedfa11) >>> 0);
  let maxKm = 1;
  for (const x of inc) maxKm = Math.max(maxKm, x.t.km ?? 0);
  inc.forEach(({ t, i }, k) => {
    if (k % stride !== 0) return;
    const a = pt(i, 0), b = pt(i, 1);
    if (!a || !b) return;
    const rank = t.fareRank ?? 0;
    const kmN = Math.max(0, Math.min(1, (t.km ?? 0) / maxKm));
    // The head floats above the midpoint, high into the top half of the frame.
    const x = (a[0] * 0.45 + b[0] * 0.55) + (rng() - 0.5) * 0.12;
    const z = (a[1] * 0.45 + b[1] * 0.55) + (rng() - 0.5) * 0.12;
    const y = 0.2 + 0.78 * Math.pow(kmN, 0.72) + 0.14 * rank + 0.12 * rng();
    const head = 0.065 + 0.075 * kmN + 0.035 * rank;
    const stalk = stemPoints([a[0], 0.015, a[1]], [x, y, z], 0.12 + 0.18 * kmN, 0.09, seed + i, 9);
    polyline(lb, stalk, 0.28 + 0.22 * rank, 0.18 + 0.14 * rank, rank > 0.84 ? 0.7 : 0.14, t.t0);
    leavesAlong(lb, stalk, 2, 0.055 + 0.03 * kmN, 0.26 + 0.2 * rank, 0.12, t.t0, i + seed, 0.22, 0.72);
    seedHead(lb, pb, x, y, z, head, 14 + Math.round(8 * kmN), 0.48 + 0.36 * rank, rank > 0.84 ? 0.95 : 0.25, t.t0, rng, false);
    pb.add(a[0], 0.03, a[1], 0.68 + 0.2 * rank, rank > 0.84 ? 1 : 0, t.t0);
    pb.add(x, y, z, 0.78 + 0.2 * rank, 0.3, t.t0);
    hits.push({ key: i, t: t.t0, a: [a[0], 0.03, a[1]], b: [x, y, z], tripIndex: i });
  });
  // Phase 1K: background dandelion clocks across the whole field so the air is full even when
  // zoomed out; smaller and dimmer than data clocks, with their own stems and leaves.
  const satRng = mulberry32((seed ^ 0x5eedfa12) >>> 0);
  for (let k = 0; k < 14; k++) {
    const ang = k * 2.399963229728653 + satRng() * 0.4;
    const rad = 0.22 + 0.68 * Math.sqrt(satRng());
    const bx = Math.cos(ang) * rad, bz = Math.sin(ang) * rad * 0.92;
    const hx = bx + (satRng() - 0.5) * 0.16, hz = bz + (satRng() - 0.5) * 0.16;
    const y = 0.16 + 0.62 * satRng();
    const head = 0.038 + 0.05 * satRng();
    const st = stemPoints([bx, 0.015, bz], [hx, y, hz], 0.08 + 0.10 * satRng(), 0.06, k * 1.7 + seed, 6);
    polyline(lb, st, 0.20 + 0.10 * satRng(), 0.14, 0.06, DATUM);
    leavesAlong(lb, st, 2, 0.04 + 0.02 * satRng(), 0.20, 0.08, DATUM, k + seed, 0.24, 0.7);
    seedHead(lb, pb, hx, y, hz, head, 10 + Math.round(5 * satRng()), 0.30 + 0.18 * satRng(), 0.16, DATUM, satRng, false);
    pb.add(bx, 0.03, bz, 0.42, 0.10, DATUM);
  }
  // Detached seeds drifting free in the upper air: each is a tiny pappus star.
  const free = 78;
  for (let k = 0; k < free; k++) {
    const x = (rng() * 2 - 1) * 0.94;
    const z = (rng() * 2 - 1) * 0.9;
    const y = 0.32 + 0.74 * rng();
    const r = 0.032 + 0.03 * rng();
    lb.add(x, y, z, x, y + r * 0.9, z, 0.22, 0.12, DATUM);
    pb.add(x, y, z, 0.62, 0.32, DATUM);
    for (let s = 0; s < 7; s++) {
      const aa = (s / 7) * TAU + k;
      const rr = r * (0.7 + 0.35 * rng());
      const ex = x + Math.cos(aa) * rr, ez = z + Math.sin(aa) * rr, ey = y + r * 0.95 + Math.sin(aa * 2) * r * 0.22;
      lb.add(x, y + r * 0.55, z, ex, ey, ez, 0.17, 0.1, DATUM);
      pb.add(ex, ey, ez, 0.34, 0.16, DATUM);
    }
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.05, -0.04, -1.05], max: [1.05, 1.42, 1.05] },
    camera: { azimuthDeg: 24, polarDeg: 50, distanceMul: 1.72 }, aggregate: false, hits,
  };
};

/** 6 · LILY — a night pond: broad floating pads carry lotus blooms, with ripples and tall buds. */
export const rootLily: BiomeBuilder = (trips, cutoff, seed) => {
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const { regions, pt } = projectTrips(trips);
  regions.panels.forEach((p, i) => groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + i, 0.13));
  const { tMin, tMax } = timeSpan(trips);
  const span = Math.max(1, tMax - tMin);
  const inc = trips.map((t, i) => ({ t, i })).filter((x) => x.t.t0 <= cutoff && spatial(x.t));
  const stride = Math.max(1, Math.ceil(inc.length / 44));
  const chosen = inc.filter((_, k) => k % stride === 0);
  let maxKm = 1;
  for (const x of inc) maxKm = Math.max(maxKm, x.t.km ?? 0);
  const rng = mulberry32((seed ^ 0x11e5) >>> 0);
  // Water surface: concentric currents around the pond and a few shimmer dashes.
  for (let k = 0; k < 3; k++) growthRing(lb, 0, 0.005 + k * 0.004, 0, 0.52 + k * 0.2, 0.06, rng, 0.16 - k * 0.03, 0.05, DATUM, 44);
  for (let k = 0; k < 70; k++) {
    const a = rng() * TAU;
    const r = 0.25 + 0.68 * Math.sqrt(rng());
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.9;
    const l = 0.04 + 0.08 * rng();
    lb.add(x - Math.cos(a) * l, 0.006, z - Math.sin(a) * l, x + Math.cos(a) * l, 0.006, z + Math.sin(a) * l, 0.13 + 0.1 * rng(), 0.04, DATUM);
  }
  const golden = 2.399963229728653;
  chosen.forEach(({ t, i }, k) => {
    const p0 = pt(i, 0), p1 = pt(i, 1);
    if (!p0 || !p1) return;
    const rank = t.fareRank ?? 0;
    const kmN = Math.max(0, Math.min(1, (t.km ?? 0) / maxKm));
    const u = (t.t0 - tMin) / span;
    // Vogel-spiral pond layout keeps the pads spread across the frame; original route angle nudges each pad.
    const routeA = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
    const a = k * golden + routeA * 0.28 + seed * 0.08;
    const rad = 0.16 + 0.7 * Math.sqrt((k + 0.5) / Math.max(1, chosen.length));
    const cx = Math.cos(a) * rad;
    const cz = Math.sin(a) * rad * 0.92;
    const R = 0.08 + 0.09 * kmN + 0.035 * rank;
    const y = 0.035 + 0.16 * u;
    const accent = rank > 0.84 ? 1 : rank > 0.68 ? 0.45 : 0;
    lilyPad(lb, cx, y, cz, R * 1.42, 0.34 + 0.3 * rank, accent, t.t0, mulberry32((i + 1) * 2269 + seed));
    // Ripples around every pad.
    growthRing(lb, cx, y - 0.012, cz, R * 1.9, 0.04, rng, 0.16 + 0.1 * rank, 0, t.t0, 30);
    growthRing(lb, cx, y - 0.014, cz, R * 2.35, 0.05, rng, 0.1 + 0.06 * rank, 0, t.t0, 30);
    bloom(lb, pb, cx, y + 0.018, cz, [0.1 * Math.cos(i), 1, 0.1 * Math.sin(i)], R * 0.92, 7 + Math.round(rank * 4), 2, 0.5 + 0.34 * rank, accent, t.t0, i * 0.8 + seed, 0.38, true);
    // Every third pad also sends up a tall lotus bud on a curved stalk.
    if (k % 3 === 1) {
      const ha = a + 0.9 + k;
      const hx = cx + Math.cos(ha) * (R * 0.6), hz = cz + Math.sin(ha) * (R * 0.6);
      const hy = y + 0.18 + 0.28 * kmN;
      const st = stemPoints([cx, y + 0.01, cz], [hx, hy, hz], 0.08, 0.05, i, 6);
      polyline(lb, st, 0.36 + 0.22 * rank, 0.24, accent * 0.5, t.t0);
      bloom(lb, pb, hx, hy, hz, [Math.cos(i), 0.55, Math.sin(i)], R * (0.7 + 0.35 * rank), 6 + Math.round(rank * 3), 2, 0.52 + 0.32 * rank, accent, t.t0, i, 0.28, true);
    }
    // A short stem drops from the pad to the water.
    lb.add(cx, y - 0.01, cz, cx + 0.01, 0.006, cz + 0.01, 0.18, 0, t.t0);
    hits.push({ key: i, t: t.t0, a: [p0[0], 0.02, p0[1]], b: [cx, y, cz], tripIndex: i });
  });
  // Phase 1K: satellite pads and lotus buds around the pond so the outer rings stay full.
  const satRng = mulberry32((seed ^ 0x1175) >>> 0);
  for (let k = 0; k < 12; k++) {
    const a = k * 2.399963229728653 + seed * 0.17;
    const rad = 0.46 + 0.46 * Math.sqrt(satRng());
    const cx = Math.cos(a) * rad, cz = Math.sin(a) * rad * 0.9;
    const R = 0.045 + 0.055 * satRng();
    const y = 0.03 + 0.05 * satRng();
    lilyPad(lb, cx, y, cz, R * 1.45, 0.16 + 0.12 * satRng(), 0.1, DATUM, mulberry32((k + 7) * 2269 + seed));
    growthRing(lb, cx, y - 0.01, cz, R * 2.0, 0.03, satRng, 0.10, 0, DATUM, 20);
    bloom(lb, pb, cx, y + 0.02, cz, [0.08 * Math.cos(a), 1, 0.08 * Math.sin(a)], R * 0.95, 6, 1, 0.30 + 0.14 * satRng(), 0.12, DATUM, k * 0.8 + seed, 0.34, true);
  }
  sporeCloud(pb, 0, 0.2, 0, 1.0, 0.2, 0.92, 80, 0.28, 0.2, DATUM, mulberry32((seed ^ 0x33) >>> 0));
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -0.04, -1.04], max: [1.06, 0.8, 1.04] },
    camera: { azimuthDeg: 26, polarDeg: 48, distanceMul: 1.68 }, aggregate: false, hits,
  };
};

/* ------------------------------------------------------------------ */
/* CANOPY (id city) variants                                           */
/* ------------------------------------------------------------------ */

function cellPlantPos(d: CityData, c: CityCell): { x: number; z: number; scale: number; ratio: number; accent: number; key: string } {
  const panel = d.regions.panels[c.panel] ?? d.regions.panels[0];
  const [x, z] = panel.project(c.latKey * 0.01, c.lngKey * 0.01);
  const scale = Math.min(panel.hw, panel.hh) / 0.92;
  const maxC = Math.max(1, d.maxByPanel.get(c.panel) ?? 1);
  const ratio = Math.pow(c.count / maxC, 0.62);
  return { x, z, scale, ratio, accent: c.key === d.tallestKey ? 1 : 0, key: c.key };
}

/** 2 · GREENHOUSE — a glasshouse biome: bright ribbed domes shelter dense raised blooms. */
export const cityGreenhouse: BiomeBuilder = (trips, cutoff, seed) => {
  const d = cityCells(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  let maxY = 0.3;
  d.regions.panels.forEach((p, pi) => {
    const scale = Math.min(p.hw, p.hh);
    groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + pi, 0.18);
    groundLoop(lb, p.cx, p.cz, p.hw * 0.86, p.hh * 0.86, seed + pi + 9, 0.1);
    // Dome ribs: seven meridians, four latitude rings and a bright oculus.
    const H = 0.82 * scale;
    maxY = Math.max(maxY, H + 0.05);
    for (let m = 0; m < 7; m++) {
      const off = ((m - 3) / 3) * 0.9 * p.hw;
      const rad = Math.sqrt(Math.max(0.03, 1 - (off / p.hw) ** 2));
      let prev: Vec3 | null = null;
      for (let s = 0; s <= 16; s++) {
        const th = (s / 16) * Math.PI;
        const pt3: Vec3 = [p.cx + off * (0.65 + 0.35 * Math.sin(th)), 0.012 + Math.sin(th) * H * rad, p.cz + Math.cos(th) * p.hh * rad];
        if (prev) lb.add(prev[0], prev[1], prev[2], pt3[0], pt3[1], pt3[2], 0.24 + 0.1 * Math.sin(th), 0.06, DATUM);
        prev = pt3;
      }
    }
    for (let li = 1; li <= 4; li++) {
      const th = (li / 5) * Math.PI;
      const rr = Math.cos(th);
      const yy = 0.012 + Math.sin(th) * H;
      let prev: Vec3 | null = null;
      for (let s = 0; s <= 30; s++) {
        const a = (s / 30) * TAU;
        const pt3: Vec3 = [p.cx + Math.cos(a) * p.hw * rr, yy, p.cz + Math.sin(a) * p.hh * rr];
        if (prev) lb.add(prev[0], prev[1], prev[2], pt3[0], pt3[1], pt3[2], 0.16, 0.04, DATUM);
        prev = pt3;
      }
    }
    // Oculus ring at the crown and two diagonal glints on the glass.
    for (let s = 0; s <= 28; s++) {
      const a0 = (s / 28) * TAU, a1 = ((s + 1) / 28) * TAU;
      const yr = 0.012 + H * 0.985;
      lb.add(p.cx + Math.cos(a0) * p.hw * 0.26, yr, p.cz + Math.sin(a0) * p.hh * 0.26, p.cx + Math.cos(a1) * p.hw * 0.26, yr, p.cz + Math.sin(a1) * p.hh * 0.26, 0.3, 0.12, DATUM);
    }
    lb.add(p.cx - p.hw * 0.62, 0.02, p.cz + p.hh * 0.7, p.cx - p.hw * 0.25, H * 0.78, p.cz + p.hh * 0.36, 0.2, 0.08, DATUM);
    lb.add(p.cx + p.hw * 0.62, 0.02, p.cz - p.hh * 0.7, p.cx + p.hw * 0.25, H * 0.78, p.cz - p.hh * 0.36, 0.16, 0.06, DATUM);
  });
  const maxN = 110;
  const step = d.pickupCells.length > maxN ? Math.ceil(d.pickupCells.length / maxN) : 1;
  d.pickupCells.forEach((c, idx) => {
    const pos = cellPlantPos(d, c);
    if (idx % step !== 0 && !pos.accent) return;
    const height = (0.24 + 0.46 * pos.ratio) * (0.5 + 0.5 * pos.scale / 0.92);
    if (height > maxY) maxY = height;
    const top: Vec3 = [pos.x + 0.05 * Math.sin(c.latKey), height, pos.z + 0.05 * Math.cos(c.lngKey)];
    const stem = stemPoints([pos.x, 0.01, pos.z], top, height * 0.09, pos.scale * 0.06, c.latKey + seed, 7);
    polyline(lb, stem, 0.46 + 0.32 * pos.ratio, 0.3 + 0.24 * pos.ratio, pos.accent, DATUM);
    leavesAlong(lb, stem, 5, 0.065 * pos.scale, 0.44 + 0.28 * pos.ratio, pos.accent * 0.4, DATUM, idx + seed, 0.2, 0.84);
    bloom(lb, pb, top[0], top[1] + 0.015, top[2], [0, 1, 0.1], (0.085 + 0.075 * pos.ratio) * pos.scale, 6 + Math.round(pos.ratio * 3), 2, 0.56 + 0.3 * pos.ratio, pos.accent, DATUM, idx * 0.6, 0.28, true);
    if (idx % step === 0) {
      hits.push({ key: cKey(c.latKey, c.lngKey), t: DATUM, a: top, b: [pos.x, 0, pos.z], text: `${c.count} ride${c.count === 1 ? '' : 's'} from here` });
    }
  });
  for (const c of d.dropCells) {
    if (d.pickupKeys.has(c.key)) continue;
    const pos = cellPlantPos(d, c);
    // Hanging bell baskets suspended inside the dome.
    const hangY = 0.34 * pos.scale + 0.16;
    lb.add(pos.x, hangY + 0.18, pos.z, pos.x, hangY, pos.z, 0.26, 0.06, DATUM);
    bellFlower(lb, pb, [pos.x, hangY, pos.z], [0, -1, 0.05], (0.08 + 0.06 * pos.ratio) * pos.scale, (0.05 + 0.035 * pos.ratio) * pos.scale, 0.44 + 0.26 * pos.ratio, 0.24, DATUM, c.latKey);
  }
  drawTrails(lb, pb, trips, cutoff, d.regions, d.tMin, d.tSpanAll, seed, { arch: 0.16, cap: 1400, yBase: 0.02, yAmp: 0.18 });
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -0.05, -1.03], max: [1.06, maxY + 0.16, 1.03] },
    camera: { azimuthDeg: 32, polarDeg: 62, distanceMul: 1.88 }, aggregate: true, hits,
  };
};

/** 3 · MEADOW — a field of oversized daisies seen low: big petals, broad leaves, drifting pollen. */
export const cityMeadow: BiomeBuilder = (trips, cutoff, seed) => {
  const d = cityCells(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  let maxY = 0.25;
  d.regions.panels.forEach((p, pi) => {
    groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + pi, 0.16);
    // Soft field contours.
    growthRing(lb, p.cx, 0.004, p.cz, Math.min(p.hw, p.hh) * 0.82, 0.07, mulberry32((seed + pi * 31) >>> 0), 0.16, 0.05, DATUM, 36);
  });
  const rng = mulberry32((seed ^ 0x9a11) >>> 0);
  const maxN = 86;
  const step = d.pickupCells.length > maxN ? Math.ceil(d.pickupCells.length / maxN) : 1;
  const ordered = [...d.pickupCells].sort((a, b) => b.count - a.count);
  ordered.forEach((c, idx) => {
    const pos = cellPlantPos(d, c);
    if (idx % step !== 0 && !pos.accent) return;
    const h = (0.2 + 0.34 * pos.ratio) * (0.55 + 0.45 * pos.scale / 0.92) + 0.06;
    const R = (0.085 + 0.095 * pos.ratio) * pos.scale + 0.035;
    if (h + R > maxY) maxY = h + R;
    const leanX = Math.sin(idx * 1.8 + seed) * 0.1 * pos.scale;
    const leanZ = Math.cos(idx * 2.3 + seed) * 0.1 * pos.scale;
    const top: Vec3 = [pos.x + leanX, h, pos.z + leanZ];
    const stem = stemPoints([pos.x, 0.01, pos.z], top, 0.06, pos.scale * 0.05, seed + idx, 6);
    polyline(lb, stem, 0.4 + 0.28 * pos.ratio, 0.24 + 0.2 * pos.ratio, pos.accent, DATUM);
    // Two big ground leaves on each daisy.
    for (const side of [-1, 1]) {
      const at = stem[Math.min(stem.length - 2, Math.floor(stem.length * (side < 0 ? 0.25 : 0.45)))];
      const dir = vNorm([side * 0.9, 0.24, side * 0.35 + 0.1]);
      leafOn(lb, at, dir, vNorm([-dir[1], 0.4, 0.8]), R * 1.6, R * 0.75, 0.14, 0.32 + 0.18 * pos.ratio, pos.accent * 0.4, DATUM, 2, 5);
    }
    // The daisy head: a wide ring of long petals around a dense pollen boss.
    const tilt: Vec3 = [leanX * 0.7 + Math.sin(idx) * 0.12, 1, leanZ * 0.7 + Math.cos(idx) * 0.12];
    bloom(lb, pb, top[0], top[1] + 0.02, top[2], tilt, R, 12 + Math.round(pos.ratio * 5), 2, 0.58 + 0.34 * pos.ratio, pos.accent, DATUM, idx * 0.7, 0.3, true);
    bloom(lb, pb, top[0], top[1] + 0.035, top[2], [0, 1, 0], R * 0.44, 9, 2, 0.72 + 0.24 * pos.ratio, 0.55, DATUM, idx * 1.3 + 2, 0.2, true);
    for (let g = 0; g < 3; g++) {
      const a = idx * 1.7 + g * TAU / 3 + rng();
      grassBlade(lb, pos.x + Math.cos(a) * R * 0.5, pos.z + Math.sin(a) * R * 0.5, (0.12 + 0.12 * rng()) * pos.scale, (rng() - 0.5) * 0.16, a, 0.24 + 0.16 * pos.ratio, 0.1, DATUM, 0.016);
    }
    if (idx % step === 0) hits.push({ key: cKey(c.latKey, c.lngKey), t: DATUM, a: [top[0], top[1] + R, top[2]], b: [pos.x, 0, pos.z], text: `${c.count} ride${c.count === 1 ? '' : 's'} from here` });
  });
  // Small drop-off buds fill the gaps between the tall daisies.
  for (const c of d.dropCells) {
    if (d.pickupKeys.has(c.key)) continue;
    const pos = cellPlantPos(d, c);
    const R = (0.035 + 0.045 * pos.ratio) * pos.scale + 0.02;
    const y = 0.08 + 0.12 * pos.ratio;
    polyline(lb, stemPoints([pos.x, 0.01, pos.z], [pos.x, y, pos.z], 0.02, 0.015, c.latKey, 3), 0.3, 0.18, 0.1, DATUM);
    bloom(lb, pb, pos.x, y, pos.z, [0.05, 1, 0.1], R, 7, 1, 0.42 + 0.24 * pos.ratio, 0.2, DATUM, c.latKey, 0.25, false);
  }
  drawTrails(lb, pb, trips, cutoff, d.regions, d.tMin, d.tSpanAll, seed, { arch: 0.08, cap: 1200, yBase: 0.02, yAmp: 0.05, bloomTrail: true });
  sporeCloud(pb, 0, maxY * 0.7, 0, 1.0, maxY * 0.65, 0.98, 90, 0.34, 0.24, DATUM, mulberry32((seed ^ 0x9a12) >>> 0));
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -0.05, -1.03], max: [1.06, maxY + 0.14, 1.03] },
    camera: { azimuthDeg: 18, polarDeg: 66, distanceMul: 1.72 }, aggregate: true, hits,
  };
};

/** 4 · MUSHROOM — a bioluminescent grove of big caps with glowing halos and rising spores. */
export const cityMushroom: BiomeBuilder = (trips, cutoff, seed) => {
  const d = cityCells(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  let maxY = 0.25;
  d.regions.panels.forEach((p, pi) => groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + pi, 0.16));
  const maxN = 90;
  const step = d.pickupCells.length > maxN ? Math.ceil(d.pickupCells.length / maxN) : 1;
  const ordered = [...d.pickupCells].sort((a, b) => b.count - a.count);
  ordered.forEach((c, idx) => {
    const pos = cellPlantPos(d, c);
    if (idx % step !== 0 && !pos.accent) return;
    const h = (0.18 + 0.44 * pos.ratio) * (0.55 + 0.45 * pos.scale / 0.92);
    const r = (0.1 + 0.11 * pos.ratio) * pos.scale;
    if (h + r > maxY) maxY = h + r;
    mushroom(lb, pb, pos.x, pos.z, h, r, 0.56 + 0.36 * pos.ratio, pos.accent, DATUM, c.latKey * 0.2 + c.lngKey * 0.1);
    // Halo ring on the ground and a ring of tiny caps around the big one.
    growthRing(lb, pos.x, 0.008, pos.z, r * 1.7, 0.05, mulberry32((idx + 1) * 517 + seed), 0.24 + 0.14 * pos.ratio, pos.accent, DATUM, 28);
    for (let q = 0; q < 2; q++) {
      const a = idx * 1.1 + q * 2.7 + seed;
      mushroom(lb, pb, pos.x + Math.cos(a) * r * 1.5, pos.z + Math.sin(a) * r * 1.5, h * (0.28 + 0.2 * q), r * 0.44, 0.4 + 0.24 * pos.ratio, 0.18, DATUM, c.latKey + q * 3);
    }
    for (let g = 0; g < 3; g++) {
      const a = idx + g * 2.1;
      grassBlade(lb, pos.x + Math.cos(a) * r * 0.9, pos.z + Math.sin(a) * r * 0.9, 0.1 + 0.09 * pos.ratio, 0.06, a, 0.28, 0.12, DATUM, 0.016);
    }
    if (idx % step === 0) hits.push({ key: cKey(c.latKey, c.lngKey), t: DATUM, a: [pos.x, h + r * 0.3, pos.z], b: [pos.x, 0, pos.z], text: `${c.count} ride${c.count === 1 ? '' : 's'} from here` });
  });
  for (const c of d.dropCells) {
    if (d.pickupKeys.has(c.key)) continue;
    const pos = cellPlantPos(d, c);
    mushroom(lb, pb, pos.x, pos.z, (0.07 + 0.12 * pos.ratio) * pos.scale, (0.055 + 0.07 * pos.ratio) * pos.scale, 0.42 + 0.28 * pos.ratio, 0.22, DATUM, c.latKey * 0.3);
  }
  drawTrails(lb, pb, trips, cutoff, d.regions, d.tMin, d.tSpanAll, seed, { arch: 0.14, cap: 1200, yBase: 0.02, yAmp: 0.16, bloomTrail: true });
  sporeCloud(pb, 0, maxY * 0.55, 0, 0.96, maxY * 0.55, 0.96, 100, 0.42, 0.24, DATUM, mulberry32((seed ^ 0x4d) >>> 0));
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -0.05, -1.03], max: [1.06, maxY + 0.14, 1.03] },
    camera: { azimuthDeg: 26, polarDeg: 64, distanceMul: 1.74 }, aggregate: true, hits,
  };
};

/** 5 · LIANA — a canopy curtain: lianas hang from an overhead bough, each trailing bells and a bloom. */
export const cityLiana: BiomeBuilder = (trips, cutoff, seed) => {
  const d = cityCells(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0x11a4a) >>> 0);
  const topY = 0.8;
  // Overhead bough across every panel: two layered branches with leaves and aerial roots.
  d.regions.panels.forEach((p, pi) => {
    groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + pi, 0.12);
    for (let b = 0; b < 2; b++) {
      const y = topY - 0.04 + b * 0.07;
      const z = p.cz + (b === 0 ? -0.12 : 0.16) * p.hh;
      let prev: Vec3 | null = null;
      for (let s = 0; s <= 18; s++) {
        const f = s / 18;
        const x = p.cx - p.hw * 0.96 + 2 * p.hw * 0.96 * f;
        const yy = y + Math.sin(f * 4 + pi + b) * 0.03;
        const zz = z + Math.cos(f * 3.3 + b) * 0.05;
        if (prev) lb.add(prev[0], prev[1], prev[2], x, yy, zz, 0.34, 0.08, DATUM);
        if (s % 4 === 2) leafOn(lb, [x, yy, zz], vNorm([0.3, -0.75, b === 0 ? 0.5 : -0.5]), [1, 0, 0.2], 0.13, 0.045, 0.1, 0.34, 0.1, DATUM, 0, 4);
        prev = [x, yy, zz];
      }
    }
  });
  const maxN = 96;
  const step = d.pickupCells.length > maxN ? Math.ceil(d.pickupCells.length / maxN) : 1;
  const ordered = [...d.pickupCells].sort((a, b) => b.count - a.count);
  ordered.forEach((c, idx) => {
    if (idx % step !== 0 && idx !== 0) return;
    const pos = cellPlantPos(d, c);
    const len = 0.28 + 0.56 * pos.ratio + 0.08 * rng();
    const yTop = topY - 0.02 + rng() * 0.05;
    const x = pos.x * 0.98, z = pos.z * 0.96;
    const bottom: Vec3 = [x + (rng() - 0.5) * 0.08, Math.max(0.06, yTop - len), z + (rng() - 0.5) * 0.06];
    const stem = stemPoints([x, yTop, z], bottom, 0.025, 0.07, seed + idx, 9);
    const bright = 0.42 + 0.3 * pos.ratio;
    polyline(lb, stem, bright, bright * 0.7, pos.accent, DATUM);
    leavesAlong(lb, stem, 5, 0.065 * pos.scale + 0.02, 0.4 + 0.26 * pos.ratio, pos.accent * 0.4, DATUM, idx + seed, 0.12, 0.82);
    // A coiling tendril alongside the main stem.
    const coil: Vec3[] = [];
    for (let s = 0; s <= 18; s++) {
      const f = s / 18;
      const p0 = vLerp([x, yTop, z], bottom, f);
      const a = f * 8 + idx;
      coil.push([p0[0] + Math.cos(a) * 0.045, p0[1], p0[2] + Math.sin(a) * 0.045]);
    }
    polyline(lb, coil, 0.28 + 0.2 * pos.ratio, 0.18, 0.14, DATUM);
    const bells = Math.min(4, 1 + Math.floor(c.count / 2));
    for (let b = 0; b < bells; b++) {
      const f = 0.28 + (b / Math.max(1, bells)) * 0.56;
      const at = vLerp(stem[0], stem[stem.length - 1], f);
      const dir = vNorm([Math.cos(b * 2 + idx) * 0.35, -1, Math.sin(b * 2 + idx) * 0.35]);
      bellFlower(lb, pb, vAdd(at, vMul(dir, 0.012)), dir, 0.075 + 0.045 * pos.ratio, 0.04 + 0.03 * pos.ratio, 0.46 + 0.3 * pos.ratio, pos.accent || (b === 1 ? 0.32 : 0), DATUM, idx + b);
    }
    bloom(lb, pb, bottom[0], bottom[1] - 0.02, bottom[2], [0.08, -1, 0.06], 0.07 + 0.06 * pos.ratio, 6, 2, 0.5 + 0.3 * pos.ratio, pos.accent, DATUM, idx * 0.8, 0.48, true);
    hits.push({ key: cKey(c.latKey, c.lngKey), t: DATUM, a: [x, yTop, z], b: bottom, text: `${c.count} ride${c.count === 1 ? '' : 's'} from here` });
  });
  // Hairline curtain of empty lianas in the gaps between data strands.
  for (let k = 0; k < 18; k++) {
    const x = (rng() * 2 - 1) * 0.94;
    const z = (rng() * 2 - 1) * 0.8;
    const len = 0.2 + 0.55 * rng();
    const st = stemPoints([x, topY, z], [x + (rng() - 0.5) * 0.1, Math.max(0.08, topY - len), z], 0.02, 0.04, k, 6);
    polyline(lb, st, 0.18 + 0.1 * rng(), 0.14, 0.06, DATUM);
    bellFlower(lb, pb, st[st.length - 1], [0, -1, 0.1], 0.045, 0.026, 0.3, 0.14, DATUM, k);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -0.05, -1.03], max: [1.06, 0.92, 1.03] },
    camera: { azimuthDeg: 8, polarDeg: 74, distanceMul: 1.8 }, aggregate: true, hits,
  };
};

/** 6 · REEF — pickup places are branching fans of light, drop-offs anemone bells; trails are currents. */
export const cityReef: BiomeBuilder = (trips, cutoff, seed) => {
  const d = cityCells(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  let maxY = 0.25;
  d.regions.panels.forEach((p, pi) => groundLoop(lb, p.cx, p.cz, p.hw, p.hh, seed + pi, 0.15));
  const maxN = 100;
  const step = d.pickupCells.length > maxN ? Math.ceil(d.pickupCells.length / maxN) : 1;
  d.pickupCells.forEach((c, idx) => {
    const pos = cellPlantPos(d, c);
    if (idx % step !== 0 && !pos.accent) return;
    const h = (0.12 + 0.4 * pos.ratio) * (0.5 + 0.5 * pos.scale / 0.92) + 0.1;
    if (h > maxY) maxY = h;
    const rng = mulberry32((idx + 1) * 73856093 + seed);
    coralFan(lb, pb, pos.x, pos.z, h, pos.scale * (0.16 + 0.12 * pos.ratio), 0.42 + 0.32 * pos.ratio, pos.accent, DATUM, rng, 3);
    if (idx % step === 0) {
      hits.push({ key: cKey(c.latKey, c.lngKey), t: DATUM, a: [pos.x, h, pos.z], b: [pos.x, 0, pos.z], text: `${c.count} ride${c.count === 1 ? '' : 's'} from here` });
    }
  });
  for (const c of d.dropCells) {
    if (d.pickupKeys.has(c.key)) continue;
    const pos = cellPlantPos(d, c);
    const r = (0.05 + 0.05 * pos.ratio) * pos.scale;
    for (let k = 0; k < 9; k++) {
      const a = c.latKey + (k / 9) * TAU;
      const dir = vNorm([Math.cos(a) * 0.45, 1, Math.sin(a) * 0.45]);
      const tip = vAdd([pos.x, 0.01, pos.z], vMul(dir, r * 2.2));
      lb.add(pos.x, 0.01, pos.z, tip[0], tip[1], tip[2], 0.28 + 0.2 * pos.ratio, 0.2, DATUM);
      pb.add(tip[0], tip[1], tip[2], 0.42 + 0.2 * pos.ratio, 0.4, DATUM);
    }
  }
  drawTrails(lb, pb, trips, cutoff, d.regions, d.tMin, d.tSpanAll, seed, { arch: 0.18, cap: 1200, yBase: 0.03, yAmp: 0.18, bloomTrail: true });
  sporeCloud(pb, 0, maxY * 0.5, 0, 0.9, maxY * 0.45, 0.9, 55, 0.24, 0.3, DATUM, mulberry32((seed ^ 0x5e) >>> 0));
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -0.05, -1.03], max: [1.06, maxY + 0.15, 1.03] },
    camera: { azimuthDeg: 26, polarDeg: 58, distanceMul: 1.8 }, aggregate: true, hits,
  };
};

/* ------------------------------------------------------------------ */
/* HELIOTROPE (id compass) variants                                    */
/* ------------------------------------------------------------------ */

const DEG = Math.PI / 180;
interface CompassRide { trip: Trip; tripIndex: number; pos: number; len: number; dir: Vec3; rank: number; accent: number; hour: number; }
function compassRides(trips: readonly Trip[], cutoff: number): CompassRide[] {
  const included = trips.map((trip, tripIndex) => ({ trip, tripIndex })).filter((x) =>
    x.trip.t0 <= cutoff && x.trip.lat0 !== null && x.trip.lng0 !== null && x.trip.lat1 !== null && x.trip.lng1 !== null
    && x.trip.bearing !== null && x.trip.km !== null);
  const kms = included.map((x) => x.trip.km as number).sort((a, b) => a - b);
  let topPos = -1, topRank = -Infinity;
  included.forEach((x, pos) => {
    const r = x.trip.fareRank;
    if (r !== null && r > topRank) { topRank = r; topPos = pos; }
  });
  const lower = (v: number): number => {
    let lo = 0, hi = kms.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (kms[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  };
  const upper = (v: number): number => {
    let lo = 0, hi = kms.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (kms[mid] <= v) lo = mid + 1; else hi = mid; }
    return lo;
  };
  return included.map((x, pos) => {
    const trip = x.trip;
    const km = trip.km as number;
    const kmRank = (lower(km) + 0.5 * (upper(km) - lower(km))) / Math.max(1, kms.length);
    const b = (trip.bearing as number) * DEG;
    const hour = ((Number.isFinite(trip.hour) ? trip.hour : 0) % 24 + 24) % 24;
    const el = Math.sin(((hour - 6) / 24) * TAU) * 55 * DEG;
    const ce = Math.cos(el);
    const dir = vNorm([Math.sin(b) * ce, Math.sin(el), -Math.cos(b) * ce]);
    return {
      trip, tripIndex: x.tripIndex, pos, len: 0.26 + 0.78 * kmRank, dir,
      rank: trip.fareRank ?? 0, accent: pos === topPos ? 1 : 0, hour,
    };
  });
}

/** 2 · DANDELION — a true floating clock: every ride a filament on one luminous seed sphere. */
export const compassDandelion: BiomeBuilder = (trips, cutoff, seed) => {
  const rides = compassRides(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0xd00d) >>> 0);
  const cx = 0, cy = 0.08, cz = 0;
  const R = 0.68;
  // Stem and two leaves holding the clock high.
  const stem = stemPoints([0.02, -0.78, 0], [cx, cy - R * 0.85, cz], 0.06, 0.05, seed, 8);
  polyline(lb, stem, 0.48, 0.34, 0.18, DATUM);
  for (const side of [-1, 1]) {
    const at = stem[Math.floor((side < 0 ? 0.3 : 0.55) * (stem.length - 1))];
    leafOn(lb, at, vNorm([side * 0.9, 0.26, 0.2]), vNorm([-side * 0.25, 0.35, 1]), 0.32, 0.085, 0.12, 0.4, 0.2, DATUM, 2, 6);
  }
  growthRing(lb, 0, 0.01, 0, 0.12, 0.035, rng, 0.26, 0.08, DATUM, 24);
  // Core seed ball, then every ride as a long filament to the sphere surface.
  seedHead(lb, pb, cx, cy, cz, 0.13, 26, 0.56, 0.36, DATUM, rng, false);
  const stride = Math.max(1, Math.ceil(rides.length / 104));
  const picked = rides.filter((_, k) => k % stride === 0);
  const sphereN = Math.max(1, picked.length);
  picked.forEach((r, si) => {
    // Fibonacci-sphere directions keep the clock round regardless of the hours in the export.
    const yDir = 1 - 2 * ((si + 0.5) / sphereN);
    const rr = Math.sqrt(Math.max(0, 1 - yDir * yDir));
    const bearingRad = ((r.trip.bearing as number) * Math.PI) / 180;
    const th = si * 2.399963229728653 + bearingRad * 0.12 + seed * 0.1;
    const dir: Vec3 = [Math.cos(th) * rr, yDir * 0.96, Math.sin(th) * rr];
    const kmN = Math.max(0, Math.min(1, (r.len - 0.26) / 0.78));
    const len = R * (0.74 + 0.26 * kmN) + 0.03 * r.rank;
    const start: Vec3 = [cx + dir[0] * 0.07, cy + dir[1] * 0.07, cz + dir[2] * 0.07];
    const tip: Vec3 = [cx + dir[0] * len, cy + dir[1] * len, cz + dir[2] * len];
    lb.add(start[0], start[1], start[2], tip[0], tip[1], tip[2], 0.34 + 0.26 * r.rank, r.accent * 0.6, r.trip.t0);
    const [u, v] = basisFromDir(dir);
    const tuft = 0.06 + 0.05 * r.rank;
    for (let s = 0; s < 5; s++) {
      const a = (s / 5) * TAU + r.pos * 0.9;
      const end = vAdd(tip, vAdd(vMul(u, Math.cos(a) * tuft), vMul(v, Math.sin(a) * tuft)));
      lb.add(tip[0], tip[1], tip[2], end[0], end[1], end[2], 0.32 + 0.26 * r.rank, r.accent * 0.5, r.trip.t0);
      pb.add(end[0], end[1], end[2], 0.6 + 0.26 * r.rank, r.accent, r.trip.t0);
    }
    pb.add(tip[0], tip[1], tip[2], 0.8 + 0.16 * r.rank, r.accent, r.trip.t0);
    const bearing = ((r.trip.bearing as number) % 360 + 360) % 360;
    hits.push({ key: r.tripIndex, t: r.trip.t0, a: [cx, cy, cz], b: tip, tripIndex: r.tripIndex, text: `BEARING ${Math.round(bearing)}°` });
  });
  // A drifting ring of detached seeds around the sphere.
  for (let k = 0; k < 26; k++) {
    const a = rng() * TAU, el = (rng() * 2 - 1) * 0.85;
    const rr = Math.sqrt(Math.max(0, 1 - el * el));
    const rad = 0.86 + 0.22 * rng();
    const x = cx + Math.cos(a) * rr * rad, y = cy + el * rad, z = cz + Math.sin(a) * rr * rad;
    const s = 0.045 + 0.03 * rng();
    lb.add(x, y, z, x, y + s, z, 0.24, 0.14, DATUM);
    for (let q = 0; q < 4; q++) {
      const a2 = q * 1.57 + k;
      lb.add(x, y + s, z, x + Math.cos(a2) * s * 0.8, y + s * 1.3, z + Math.sin(a2) * s * 0.8, 0.18, 0.1, DATUM);
    }
    pb.add(x, y, z, 0.55, 0.24, DATUM);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.05, -0.82, -1.05], max: [1.05, 0.98, 1.05] },
    camera: { azimuthDeg: 24, polarDeg: 58, distanceMul: 1.8 }, aggregate: false, hits,
  };
};

/** 3 · TENDRIL — a climbing trellis: each ride curls upward as a helical tendril with a bell. */
export const compassTendril: BiomeBuilder = (trips, cutoff, seed) => {
  const rides = compassRides(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0x7e4d) >>> 0);
  // Central trellis pole with rings and a climbing spiral vine.
  lb.add(0, -0.7, 0, 0, 0.78, 0, 0.3, 0.06, DATUM);
  for (let k = 0; k < 7; k++) growthRing(lb, 0, -0.6 + k * 0.22, 0, 0.075 + 0.02 * (k % 2), 0.04, rng, 0.22, 0.06, DATUM, 22);
  let px = 0.1, py = -0.68, pz = 0;
  for (let s = 1; s <= 46; s++) {
    const f = s / 46;
    const a = f * 10.5 + seed;
    const rr = 0.1 + 0.03 * Math.sin(f * 5);
    const x = Math.cos(a) * rr, y = -0.68 + 1.44 * f, z = Math.sin(a) * rr;
    lb.add(px, py, pz, x, y, z, 0.34, 0.12, DATUM);
    if (s % 6 === 2) leafOn(lb, [x, y, z], vNorm([x * 2.2, 0.3, z * 2.2]), vNorm([-z, 0.2, x]), 0.12, 0.04, 0.1, 0.32, 0.1, DATUM, 0, 4);
    px = x; py = y; pz = z;
  }
  const stride = Math.max(1, Math.ceil(rides.length / 82));
  const picked = rides.filter((_, k) => k % stride === 0);
  picked.forEach((r, si) => {
    const bearing = ((r.trip.bearing as number) * Math.PI) / 180 + si * 0.83;
    const kmN = Math.max(0, Math.min(1, (r.len - 0.26) / 0.78));
    // Golden-ratio heights spread the tendrils up the whole trellis, not only at commute hours.
    const y0 = -0.58 + 1.06 * ((si * 0.61803398875 + seed * 0.01) % 1);
    const turns = 1.0 + 0.8 * kmN + 0.3 * rng();
    const reach = 0.24 + 0.48 * kmN + 0.08 * r.rank;
    const pts: Vec3[] = [];
    const steps = 16;
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const a = bearing + f * turns * TAU;
      const rr = 0.05 + reach * Math.pow(f, 0.82);
      const y = y0 + 0.26 * f + 0.1 * Math.sin(f * Math.PI) * (0.5 + kmN);
      pts.push([Math.cos(a) * rr, y, Math.sin(a) * rr]);
    }
    const accent = r.accent || (r.rank > 0.84 ? 0.7 : 0.25);
    polyline(lb, pts, 0.48 + 0.3 * r.rank, 0.3 + 0.2 * r.rank, accent, r.trip.t0);
    leavesAlong(lb, pts, 2, 0.075, 0.38 + 0.24 * r.rank, accent * 0.4, r.trip.t0, r.pos + seed, 0.32, 0.8);
    const tip = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    const dir = vNorm([tip[0] - prev[0], -0.5, tip[2] - prev[2]]);
    bellFlower(lb, pb, tip, dir, 0.12 + 0.07 * kmN + 0.03 * r.rank, 0.065 + 0.035 * kmN, 0.58 + 0.3 * r.rank, accent, r.trip.t0, r.pos);
    pb.add(tip[0], tip[1], tip[2], 0.82, accent, r.trip.t0);
    hits.push({ key: r.tripIndex, t: r.trip.t0, a: [0, y0, 0], b: tip, tripIndex: r.tripIndex, ray: false });
  });
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.04, -0.76, -1.04], max: [1.04, 0.98, 1.04] },
    camera: { azimuthDeg: 14, polarDeg: 64, distanceMul: 1.86 }, aggregate: false, hits,
  };
};

/** 4 · LOTUS — the whole export opens as one great water-lily on a still pond. */
export const compassLotus: BiomeBuilder = (trips, cutoff, seed) => {
  const rides = compassRides(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0x107) >>> 0);
  growthRing(lb, 0, 0.01, 0, 1.02, 0.03, rng, 0.15, 0, DATUM, 56);
  growthRing(lb, 0, 0.01, 0, 1.16, 0.035, rng, 0.08, 0, DATUM, 56);
  seedHead(lb, pb, 0, 0.06, 0, 0.15, 18, 0.5, 0.4, DATUM, rng, true);
  const stride = Math.max(1, Math.ceil(rides.length / 520));
  for (let k = 0; k < rides.length; k += stride) {
    const r = rides[k];
    const len = r.len;
    const az = Math.atan2(r.dir[0], -r.dir[2]);
    const hr = r.hour / 24;
    const lift = 0.16 + 0.5 * (0.5 - 0.5 * Math.cos(hr * TAU));
    const dir = vNorm([Math.sin(az) * Math.cos(lift), Math.sin(lift), -Math.cos(az) * Math.cos(lift)]);
    const [side] = basisFromDir(dir);
    const base: Vec3 = [Math.sin(az) * 0.14, 0.035, -Math.cos(az) * 0.14];
    const b = 0.5 + 0.36 * r.rank;
    leafOn(lb, base, dir, side, len * 1.05, len * (0.28 + 0.12 * r.rank), 0.32, b, r.accent || (r.rank > 0.86 ? 0.35 : 0), r.trip.t0, 1, 6);
    const tip = vAdd(base, vMul(dir, len * 1.05));
    pb.add(tip[0], tip[1], tip[2], 0.68 + 0.25 * r.rank, r.accent, r.trip.t0);
    const bearing = ((r.trip.bearing as number) % 360 + 360) % 360;
    hits.push({ key: r.tripIndex, t: r.trip.t0, a: base, b: tip, tripIndex: r.tripIndex, ray: true, text: `BEARING ${Math.round(bearing)}°` });
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.25, -0.08, -1.25], max: [1.25, 1.15, 1.25] },
    camera: { azimuthDeg: 22, polarDeg: 40, distanceMul: 1.84 }, aggregate: false, hits,
  };
};

/** 5 · FERNROSE — a three-dimensional rose of fronds: fronds leave a sphere in every direction,
 * each curling off the surface along its own tangent so the piece has volume on every axis. */
export const compassFernRose: BiomeBuilder = (trips, cutoff, seed) => {
  const rides = compassRides(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0xfe55) >>> 0);
  const cx = 0, cy = 0.06, cz = 0;
  // Great-circle hoops on tilted planes give a light armature through the bloom.
  const hoops: [Vec3, number][] = [
    [[0, 1, 0], 0.88], [[1, 0.28, 0.12], 0.8], [[0.15, 0.22, 1], 0.82], [[0.68, 0.52, -0.52], 0.74],
  ];
  for (const [normal, rad] of hoops) {
    const [u, v] = basisFromDir(vNorm(normal));
    let px = 0, py = 0, pz = 0;
    for (let s = 0; s <= 48; s++) {
      const a = (s / 48) * TAU;
      const x = cx + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * rad;
      const y = cy + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * rad;
      const z = cz + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * rad;
      if (s > 0) lb.add(px, py, pz, x, y, z, 0.34, 0.08, DATUM);
      px = x; py = y; pz = z;
    }
  }
  // Seed-heart.
  seedHead(lb, pb, cx, cy, cz, 0.1, 18, 0.6, 0.42, DATUM, rng, false);
  // Fronds on Fibonacci-sphere directions: base radius rises in three bands, while the frond
  // direction swirls around the local tangent and arches outward along the radial.
  const picked = rides.filter((_, k) => k % Math.max(1, Math.ceil(rides.length / 56)) === 0);
  const n = Math.max(1, picked.length);
  const golden = 2.399963229728653;
  picked.forEach((r, si) => {
    const kmN = Math.max(0, Math.min(1, (r.len - 0.26) / 0.78));
    const bearing = ((r.trip.bearing as number) * Math.PI) / 180;
    const yDir = 1 - 2 * ((si + 0.5) / n);
    const rr = Math.sqrt(Math.max(0, 1 - yDir * yDir));
    const th = si * golden + seed * 0.11 + bearing * 0.12;
    const radial = vNorm([Math.cos(th) * rr, yDir, Math.sin(th) * rr]);
    const [u, v] = basisFromDir(radial);
    const band = si % 3;
    const r0 = 0.1 + band * 0.15 + 0.05 * kmN;
    const base: Vec3 = [cx + radial[0] * r0, cy + radial[1] * r0, cz + radial[2] * r0];
    const swirl = si * 1.13 + band * 0.72 + kmN * 1.05 + seed * 0.08;
    const tangent = vNorm(vAdd(vMul(u, Math.cos(swirl)), vMul(v, Math.sin(swirl))));
    const dir = vNorm(vAdd(tangent, vMul(radial, 0.14)));
    const len = 0.34 + 0.23 * kmN + 0.07 * r.rank;
    const accent = r.accent || (r.rank > 0.84 ? 0.72 : 0.24);
    const bright = 0.72 + 0.26 * r.rank;
    frond(lb, pb, base, dir, radial, len, 0.22 + 0.1 * kmN, 6, bright, accent, r.trip.t0, r.pos + band * 2.1, 0.14);
    const tip: Vec3 = vAdd(base, vAdd(vMul(dir, len * 0.94), vMul(radial, len * 0.2)));
    pb.add(tip[0], tip[1], tip[2], 0.6 + 0.25 * r.rank, accent, r.trip.t0);
    if (si % 2 === 0) hits.push({ key: r.tripIndex, t: r.trip.t0, a: [cx, cy, cz], b: tip, tripIndex: r.tripIndex, ray: true });
  });
  // Spores lifting off in every direction.
  for (let k = 0; k < 60; k++) {
    const a = rng() * TAU, el = Math.acos(2 * rng() - 1) - Math.PI / 2;
    const rad = 0.55 + 0.5 * rng();
    pb.add(cx + Math.cos(el) * Math.cos(a) * rad, cy + Math.sin(el) * rad, cz + Math.cos(el) * Math.sin(a) * rad, 0.28 + 0.35 * rng(), 0.12, DATUM);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.06, -1.02, -1.06], max: [1.06, 1.18, 1.06] },
    camera: { azimuthDeg: 26, polarDeg: 56, distanceMul: 1.88 }, aggregate: false, hits,
  };
};

/** 6 · SEEDMOBILE — seeds hang on threads at their bearing and solar-hour height, like wind chimes. */
export const compassSeedmobile: BiomeBuilder = (trips, cutoff, seed) => {
  const rides = compassRides(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0x5eed) >>> 0);
  growthRing(lb, 0, 1.1, 0, 0.95, 0.03, rng, 0.16, 0, DATUM, 56);
  growthRing(lb, 0, -0.9, 0, 0.95, 0.03, rng, 0.1, 0, DATUM, 56);
  const stride = Math.max(1, Math.ceil(rides.length / 700));
  for (let k = 0; k < rides.length; k += stride) {
    const r = rides[k];
    const az = Math.atan2(r.dir[0], -r.dir[2]);
    const hr = r.hour / 24;
    const rr = 0.28 + 0.66 * ((r.pos % 11) / 11) * 0.6 + 0.28 * Math.abs(Math.sin(az));
    const ax = Math.sin(az) * rr, azp = -Math.cos(az) * rr;
    const yTop = 1.1;
    const yBot = 0.08 + 0.86 * Math.max(0, 0.5 - 0.5 * Math.cos(hr * TAU)) * (0.5 + 0.5 * r.len);
    lb.add(ax, yTop, azp, ax, yBot, azp, 0.22 + 0.2 * r.rank, r.accent * 0.4, r.trip.t0);
    const [u, v] = basisFromDir([0, -1, 0]);
    for (let t = 0; t < 3; t++) {
      const a = (t / 3) * TAU + r.pos;
      const s = 0.035 + 0.035 * r.rank;
      lb.add(ax, yBot, azp, ax + Math.cos(a) * s, yBot - s * 1.2, azp + Math.sin(a) * s, 0.34 + 0.28 * r.rank, r.accent * 0.6, r.trip.t0);
    }
    bloom(lb, pb, ax, yBot - 0.02, azp, [0.15 * Math.cos(az), -1, 0.15 * Math.sin(az)], 0.045 + 0.045 * r.rank, 4, 1, 0.5 + 0.34 * r.rank, r.accent, r.trip.t0, r.pos, 0.22, false);
    hits.push({ key: r.tripIndex, t: r.trip.t0, a: [ax, yTop, azp], b: [ax, yBot, azp], tripIndex: r.tripIndex, ray: true, text: `BEARING ${Math.round(((r.trip.bearing as number) % 360 + 360) % 360)}°` });
    void u; void v;
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.12, -0.15, -1.12], max: [1.12, 1.18, 1.12] },
    camera: { azimuthDeg: 24, polarDeg: 70, distanceMul: 1.9 }, aggregate: false, hits,
  };
};

/* ------------------------------------------------------------------ */
/* BLOOMCLOCK (id clock) variants                                      */
/* ------------------------------------------------------------------ */

function clockGrid(trips: readonly Trip[], cutoff: number): { vals: number[]; max: number; peak: number } {
  const vals = new Array<number>(168).fill(0);
  for (const t of trips) {
    if (t.t0 > cutoff) continue;
    if (t.weekday < 0 || t.weekday > 6 || t.hour < 0 || t.hour > 23) continue;
    vals[t.weekday * 24 + t.hour] += t.km ?? 0;
  }
  let max = 0, peak = -1;
  for (let i = 0; i < vals.length; i++) if (vals[i] > max) { max = vals[i]; peak = i; }
  return { vals, max, peak };
}
const WDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
function fmtHour(h: number): string { return `${String(h).padStart(2, '0')}:00`; }

/** 2 · PHYLLOTAXIS — 168 hours placed on nature's golden spiral, each a leaf sized by distance. */
export const clockPhyllotaxis: BiomeBuilder = (trips, cutoff, seed) => {
  const g = clockGrid(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const GOLD = 2.399963229728653;
  // Ground spiral guide through all 168 hour slots, with a small hour medallion at each.
  let px = 0, pz = 0, py = 0.012;
  for (let i = 0; i < 168; i++) {
    const a = i * GOLD + seed * 0.2;
    const r = 0.1 + 0.84 * Math.sqrt((i + 0.5) / 168);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (i > 0) lb.add(px, py, pz, x, py, z, 0.42, 0.1, DATUM);
    px = x; pz = z;
    pb.add(x, 0.012, z, 0.72, 0.14, DATUM);
    // A short tick out from every slot so the rosette reads even where no ride landed.
    lb.add(x, 0.012, z, x + Math.cos(a) * 0.1, 0.018, z + Math.sin(a) * 0.1, 0.54, 0.1, DATUM);
    const edir = vNorm([Math.cos(a) * 0.55, 0.8, Math.sin(a) * 0.55]);
    const [eside] = basisFromDir(edir);
    leafOn(lb, [x, 0.02, z], edir, eside, 0.11 + 0.04 * ((i * 7) % 5) / 5, 0.035, 0.14, 0.42, 0.1, DATUM, 0, 4);
  }
  pb.add(0, 0.02, 0, 0.85, 1, DATUM);
  if (g.max > 0) {
    for (let i = 0; i < 168; i++) {
      const val = g.vals[i];
      if (val <= 0) continue;
      const a = i * GOLD + seed * 0.2;
      const r = 0.1 + 0.84 * Math.sqrt((i + 0.5) / 168);
      const ratio = val / g.max;
      const size = 0.07 + 0.15 * Math.pow(ratio, 0.7);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = 0.06 + 0.48 * Math.pow(ratio, 0.75);
      const accent = i === g.peak ? 1 : 0;
      const dir = vNorm([Math.cos(a) * 0.5, 0.9, Math.sin(a) * 0.5]);
      const [side] = basisFromDir(dir);
      leafOn(lb, [x, y * 0.42, z], dir, side, size * 1.9 + y, size, 0.28, 0.98 + 0.3 * ratio, accent || (ratio > 0.86 ? 0.6 : 0), DATUM, 3, 6);
      polyline(lb, stemPoints([x, 0.01, z], [x, y, z], 0.02, 0.015, i, 4), 0.82 + 0.28 * ratio, 0.4, accent, DATUM);
      pb.add(x, y + 0.02, z, 0.78 + 0.2 * ratio, accent, DATUM);
      hits.push({ key: i, t: DATUM, a: [x, 0.01, z], b: [x, y, z], text: `${WDAYS[Math.floor(i / 24)]} ${fmtHour(i % 24)} UTC · ${val.toFixed(1)} KM` });
    }
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.12, -0.02, -1.12], max: [1.12, 0.85, 1.12] },
    camera: { azimuthDeg: 24, polarDeg: 42, distanceMul: 1.76 }, aggregate: true, hits,
  };
};

/** 3 · CIRCADIAN — 24 hour blossoms form a wreath around seven quiet weekday rings. */
export const clockCircadian: BiomeBuilder = (trips, cutoff, seed) => {
  const g = clockGrid(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const hourTotals = new Array<number>(24).fill(0);
  for (let i = 0; i < 168; i++) hourTotals[i % 24] += g.vals[i];
  let maxH = 1;
  for (const v of hourTotals) maxH = Math.max(maxH, v);
  for (let d = 0; d < 7; d++) growthRing(lb, 0, 0, 0, 0.22 + d * 0.082, 0.012, mulberry32(seed + d * 7), 0.36, 0.06, DATUM, 48);
  for (let h = 0; h < 24; h++) {
    const a = (h / 24) * TAU;
    const r0 = 0.16, r1 = 0.98;
    lb.add(Math.sin(a) * r0 * 0.45, 0.008, -Math.cos(a) * r0, Math.sin(a) * r1, 0.008, -Math.cos(a) * r1, h % 6 === 0 ? 0.24 : 0.1, 0.03, DATUM);
    if (h % 6 === 0) pb.add(Math.sin(a) * r1, 0.02, -Math.cos(a) * r1, 0.46, 0.12, DATUM);
  }
  pb.add(0, 0.02, 0, 0.8, 1, DATUM);
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const val = g.vals[d * 24 + h];
      const a = (h / 24) * TAU;
      const rr = 0.22 + d * 0.082;
      pb.add(Math.cos(a) * rr, 0.02, -Math.sin(a) * rr, val > 0 ? 0.34 + 0.4 * (val / Math.max(1, g.max)) : 0.14, d * 24 + h === g.peak ? 1 : 0, DATUM);
    }
  }
  for (let h = 0; h < 24; h++) {
    const total = hourTotals[h];
    const a = (h / 24) * TAU;
    const s = Math.sin(a), c = Math.cos(a);
    const ratio = total / maxH;
    const hgt = 0.1 + 0.5 * Math.sqrt(Math.max(0, ratio));
    const bx = s * 0.88, bz = -c * 0.88;
    const top: Vec3 = [bx, hgt, bz];
    const accent = total >= maxH - 1e-6 && total > 0 ? 1 : 0;
    if (total > 0) {
      polyline(lb, stemPoints([bx, 0.01, bz], top, 0.08, 0.03, h, 5), 0.36 + 0.28 * ratio, 0.24 + 0.22 * ratio, accent, DATUM);
      bloom(lb, pb, bx, hgt + 0.02, bz, vNorm([s * 0.22, 1, -c * 0.22]), 0.07 + 0.10 * Math.sqrt(Math.max(0, ratio)), 4 + Math.round(ratio * 3), 2, 0.48 + 0.34 * ratio, accent || (ratio > 0.85 ? 0.5 : 0), DATUM, h * 0.5, 0.26, true);
      pb.add(bx, hgt + 0.02, bz, 0.72 + 0.22 * ratio, accent, DATUM);
      hits.push({ key: h, t: DATUM, a: [bx, 0, bz], b: top, text: `${fmtHour(h)} UTC · ${total.toFixed(1)} KM` });
    } else {
      // Sleeping hour: a closed ghost bud keeps the 24-hour wreath complete.
      polyline(lb, stemPoints([bx, 0.01, bz], [bx, 0.24, bz], 0.04, 0.02, h, 4), 0.56, 0.24, 0.08, DATUM);
      bloom(lb, pb, bx, 0.26, bz, vNorm([s * 0.1, 1, -c * 0.1]), 0.085, 5, 1, 0.6, 0.12, DATUM, h * 0.5, 0.2, false);
      pb.add(bx, 0.27, bz, 0.7, 0.04, DATUM);
    }
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.2, -0.02, -1.2], max: [1.2, 0.86, 1.2] },
    camera: { azimuthDeg: 24, polarDeg: 46, distanceMul: 1.86 }, aggregate: true, hits,
  };
};

/** 4 · REEDBED — each occupied hour is a stand of reeds with a pollen head, height = km. */
export const clockReedbed: BiomeBuilder = (trips, cutoff, seed) => {
  const g = clockGrid(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  for (let d = 0; d < 7; d++) growthRing(lb, 0, 0, 0, 0.3 + d * 0.098, 0.008, mulberry32(seed + d * 11), 0.34, 0.06, DATUM, 52);
  pb.add(0, 0.015, 0, 0.7, 1, DATUM);
  for (let h = 0; h < 24; h++) {
    const a = (h / 24) * TAU;
    const outer = h % 6 === 0 ? 1.04 : 0.98;
    grassBlade(lb, Math.sin(a) * outer, -Math.cos(a) * outer, h % 6 === 0 ? 0.13 : 0.08, 0.03, a, 0.18, 0, DATUM, 0.012);
  }
  if (g.max > 0) {
    const rng = mulberry32((seed ^ 0x4eed) >>> 0);
    for (let d = 0; d < 7; d++) {
      for (let h = 0; h < 24; h++) {
        const val = g.vals[d * 24 + h];
        const ratio = val / g.max;
        const a = (h / 24) * TAU;
        const rr = 0.3 + d * 0.098;
        const bx = Math.sin(a) * rr, bz = -Math.cos(a) * rr;
        if (val <= 0) {
          for (let b = 0; b < 2; b++) grassBlade(lb, bx + (b - 0.5) * 0.02, bz + (b - 0.5) * 0.02, 0.07 + 0.05 * rng(), 0.03, a, 0.34, 0.05, DATUM, 0.012);
          pb.add(bx, 0.04, bz, 0.42, 0.04, DATUM);
          continue;
        }
        const hgt = 0.1 + 0.56 * Math.pow(ratio, 0.7);
        const accent = d * 24 + h === g.peak ? 1 : 0;
        for (let b = 0; b < 3; b++) {
          const off = (b - 1) * 0.018;
          const lean = 0.06 * (b - 1) + 0.03;
          const tipX = bx + Math.cos(a) * off + Math.cos(a + 1.2) * lean;
          const tipZ = bz + Math.sin(a) * off + Math.sin(a + 1.2) * lean;
          const pts: Vec3[] = [];
          for (let s = 0; s <= 4; s++) {
            const f = s / 4;
            pts.push([bx + (tipX - bx) * f * f, hgt * f * (0.72 + 0.14 * b), bz + (tipZ - bz) * f * f]);
          }
          polyline(lb, pts, (0.34 + 0.32 * ratio) * (b === 1 ? 1 : 0.6), 0.2, accent, DATUM);
          if (b === 1) {
            seedHead(lb, pb, tipX, hgt * 0.86, tipZ, 0.055 + 0.04 * ratio, 9, 0.46 + 0.32 * ratio, accent, DATUM, rng, true);
            pb.add(tipX, hgt * 0.92, tipZ, 0.6 + 0.25 * ratio, accent, DATUM);
          }
        }
        hits.push({ key: d * 24 + h, t: DATUM, a: [bx, 0, bz], b: [bx, hgt, bz], text: `${WDAYS[d]} ${fmtHour(h)} UTC · ${val.toFixed(1)} KM` });
      }
    }
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.12, -0.02, -1.12], max: [1.12, 0.78, 1.12] },
    camera: { azimuthDeg: 24, polarDeg: 56, distanceMul: 1.86 }, aggregate: true, hits,
  };
};

/** 5 · TIDEPOOL — occupied hours float as water-lily pads and blossoms on a shallow disc. */
export const clockTidepool: BiomeBuilder = (trips, cutoff, seed) => {
  const g = clockGrid(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  for (let d = 0; d < 7; d++) growthRing(lb, 0, 0, 0, 0.3 + d * 0.098, 0.01, mulberry32(seed + d * 5), 0.42, 0.06, DATUM, 52);
  for (let h = 0; h < 24; h++) {
    const a = (h / 24) * TAU;
    lb.add(Math.sin(a) * 0.12, 0.008, -Math.cos(a) * 0.12, Math.sin(a) * 0.99, 0.008, -Math.cos(a) * 0.99, h % 6 === 0 ? 0.28 : 0.12, 0.03, DATUM);
  }
  pb.add(0, 0.015, 0, 0.7, 1, DATUM);
  if (g.max > 0) {
    for (let d = 0; d < 7; d++) {
      for (let h = 0; h < 24; h++) {
        const val = g.vals[d * 24 + h];
        const ratio = val / g.max;
        const a = (h / 24) * TAU;
        const rr = 0.3 + d * 0.098;
        const bx = Math.sin(a) * rr, bz = -Math.cos(a) * rr;
        if (val <= 0) {
          // A small empty pad and four-petal bud mark the quiet hour and complete the tide clock.
          growthRing(lb, bx, 0.016, bz, 0.034, 0.02, mulberry32(d * 24 + h + seed), 0.5, 0.08, DATUM, 16);
          for (let q = 0; q < 4; q++) {
            const aa = (q / 4) * TAU + d + h;
            lb.add(bx, 0.018, bz, bx + Math.cos(aa) * 0.035, 0.024, bz + Math.sin(aa) * 0.035, 0.42, 0.05, DATUM);
          }
          pb.add(bx, 0.02, bz, 0.44, 0.04, DATUM);
          continue;
        }
        const padR = (0.055 + 0.055 * Math.sqrt(ratio)) * (0.75 + 0.25 * rr / 0.89);
        // Pads float at stepped heights on slender stems, turning the pond into a tiered garden.
        const py = 0.03 + 0.28 * Math.pow(ratio, 0.72) + 0.1 * (d / 6);
        const accent = d * 24 + h === g.peak ? 1 : 0;
        lb.add(bx, 0.01, bz, bx, py, bz, 0.28 + 0.22 * ratio, 0.12, DATUM);
        growthRing(lb, bx, py - 0.01, bz, padR * 1.7, 0.03, mulberry32(d * 24 + h + seed), 0.3 + 0.16 * ratio, accent * 0.4, DATUM, 24);
        lilyPad(lb, bx, py, bz, padR, 0.28 + 0.26 * ratio, accent || (ratio > 0.8 ? 0.4 : 0.1), DATUM, mulberry32(d * 24 + h + seed));
        if (ratio > 0.15) {
          bloom(lb, pb, bx, py + 0.02, bz, [0.08 * Math.sin(a), 1, 0.08 * Math.cos(a)], padR * 0.62, 3 + Math.round(ratio * 3), 1 + (ratio > 0.5 ? 1 : 0), 0.48 + 0.34 * ratio, accent || (ratio > 0.8 ? 0.5 : 0), DATUM, d + h * 0.4, 0.28, ratio > 0.35);
        }
        pb.add(bx, py + 0.02, bz, 0.62 + 0.26 * ratio, accent, DATUM);
        hits.push({ key: d * 24 + h, t: DATUM, a: [bx, 0.01, bz], b: [bx, py + 0.04, bz], text: `${WDAYS[d]} ${fmtHour(h)} UTC · ${val.toFixed(1)} KM` });
      }
    }
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.12, -0.02, -1.12], max: [1.12, 0.58, 1.12] },
    camera: { azimuthDeg: 22, polarDeg: 42, distanceMul: 1.82 }, aggregate: true, hits,
  };
};

/** 6 · CLOCKVINE — 168 hours climb a single flowering helix, seven coils for seven weekdays. */
export const clockVine: BiomeBuilder = (trips, cutoff, seed) => {
  const g = clockGrid(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const coils = 7;
  const R = 0.52;
  const pointAt = (i: number): Vec3 => {
    const ang = (i / 168) * TAU * coils + seed * 0.2;
    return [Math.cos(ang) * R, 0.06 + 0.8 * (i / 167), Math.sin(ang) * R];
  };
  // Vine scaffold.
  let prev = pointAt(0);
  lb.add(prev[0], 0, prev[2], prev[0], prev[1], prev[2], 0.24, 0, DATUM);
  for (let i = 1; i < 168; i++) {
    const p = pointAt(i);
    lb.add(prev[0], prev[1], prev[2], p[0], p[1], p[2], 0.32, 0.06, DATUM);
    prev = p;
  }
  // A second counter-winding tendril doubles the helix's screen width.
  let prev2 = pointAt(0);
  for (let i = 1; i < 168; i++) {
    const p0 = pointAt(i);
    const a = (i / 168) * TAU * coils + seed * 0.2 + Math.PI * 0.82;
    const p2: Vec3 = [Math.cos(a) * R, p0[1], Math.sin(a) * R];
    lb.add(prev2[0], prev2[1], prev2[2], p2[0], p2[1], p2[2], 0.18, 0.04, DATUM);
    prev2 = p2;
  }
  const stride = Math.max(1, Math.ceil(168 / 168));
  for (let i = 0; i < 168; i += stride) {
    const val = g.vals[i];
    const p = pointAt(i);
    if (val <= 0) {
      // Ghost leaf at every empty hour so the full seven-coil helix stays legible.
      const a0 = (i / 168) * TAU * coils + seed * 0.2;
      const out0 = vNorm([Math.cos(a0), 0.35, Math.sin(a0)]);
      const [side0] = basisFromDir(out0);
      leafOn(lb, p, out0, side0, 0.09, 0.035, 0.12, 0.34, 0.08, DATUM, 0, 4);
      pb.add(p[0], p[1], p[2], 0.46, 0.04, DATUM);
      continue;
    }
    const ratio = val / Math.max(1e-6, g.max);
    const accent = i === g.peak ? 1 : 0;
    const a = (i / 168) * TAU * coils + seed * 0.2;
    const outward = vNorm([Math.cos(a), 0.35, Math.sin(a)]);
    const [side] = basisFromDir(outward);
    const size = 0.075 + 0.1 * Math.pow(ratio, 0.7);
    leafOn(lb, p, outward, side, size * 1.7, size * 0.72, 0.18, 0.62 + 0.34 * ratio, accent || (ratio > 0.86 ? 0.5 : 0), DATUM, 1, 4);
    if (ratio > 0.25) {
      bloom(lb, pb, p[0] + Math.cos(a) * 0.05, p[1] + 0.03, p[2] + Math.sin(a) * 0.05, vNorm([Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4]), 0.055 + 0.075 * Math.pow(ratio, 0.7), 4, 1, 0.62 + 0.32 * ratio, accent, DATUM, i * 0.6, 0.24, ratio > 0.5);
    }
    pb.add(p[0], p[1], p[2], 0.78 + 0.22 * ratio, accent, DATUM);
    hits.push({ key: i, t: DATUM, a: p, b: [p[0] + outward[0] * size * 1.4, p[1] + size, p[2] + outward[2] * size * 1.4], text: `${WDAYS[Math.floor(i / 24)]} ${fmtHour(i % 24)} UTC · ${val.toFixed(1)} KM` });
  }
  growthRing(lb, 0, 0.01, 0, 0.62, 0.03, mulberry32(seed + 2), 0.3, 0.06, DATUM, 48);
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.82, -0.04, -0.82], max: [0.82, 1.0, 0.82] },
    camera: { azimuthDeg: 24, polarDeg: 66, distanceMul: 1.8 }, aggregate: true, hits,
  };
};

/* ------------------------------------------------------------------ */
/* RINGS (id odo) variants                                             */
/* ------------------------------------------------------------------ */

interface OdoSeries {
  included: { trip: Trip; tripIndex: number; cum: number; frac: number; km: number }[];
  kmTotal: number;
  longestIdx: number;
  tMin: number;
  tMax: number;
}
function odoSeries(trips: readonly Trip[], cutoff: number): OdoSeries {
  const { tMin, tMax } = timeSpan(trips);
  let kmTotal = 0, longestIdx = -1, longestKm = -1;
  for (let i = 0; i < trips.length; i++) {
    const km = trips[i].km ?? 0;
    kmTotal += km;
    if (trips[i].km !== null && km > longestKm) { longestKm = km; longestIdx = i; }
  }
  const inc = trips.map((trip, tripIndex) => ({ trip, tripIndex }))
    .filter((x) => x.trip.t0 <= cutoff && x.trip.km !== null)
    .sort((a, b) => a.trip.t0 - b.trip.t0 || a.tripIndex - b.tripIndex);
  let cum = 0;
  const included = inc.map((x, idx) => {
    const km = x.trip.km as number;
    cum += km;
    const frac = kmTotal > 0 ? Math.min(1, cum / kmTotal) : (inc.length > 0 ? idx + 1 : 0) / Math.max(1, inc.length);
    return { ...x, cum, frac, km };
  });
  return { included, kmTotal, longestIdx, tMin, tMax };
}

/** 2 · VINEGROWTH — cumulative distance climbs one flowering helix; each ride adds leaves and bells. */
export const odoVine: BiomeBuilder = (trips, cutoff, seed) => {
  const s = odoSeries(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const pointAt = (frac: number): Vec3 => {
    const a = frac * TAU * 2.3 + seed * 0.15;
    const r = 0.26 + 0.18 * Math.sin(frac * Math.PI);
    return [Math.cos(a) * r, 0.06 + 0.82 * frac, Math.sin(a) * r];
  };
  // Ground mound and support stake.
  function ground(): void {
    growthRing(lb, 0, 0.01, 0, 0.42, 0.04, mulberry32(seed + 1), 0.16, 0, DATUM, 40);
    for (let k = 0; k < 5; k++) {
      const a = k * 1.3 + seed;
      grassBlade(lb, Math.cos(a) * 0.25, Math.sin(a) * 0.25, 0.12, 0.06, a, 0.18, 0, DATUM, 0.014);
    }
  }
  ground();
  const maxFrac = s.included.length ? s.included[s.included.length - 1].frac : 0;
  if (s.included.length > 0) {
    lb.add(0, 0.02, 0, 0, 0.06 + 0.84 * maxFrac, 0, 0.12, 0, DATUM);
    let prev = pointAt(0);
    const curveN = 46;
    for (let i = 1; i <= curveN; i++) {
      const p = pointAt(maxFrac * (i / curveN));
      lb.add(prev[0], prev[1], prev[2], p[0], p[1], p[2], 0.26, 0, DATUM);
      prev = p;
    }
  }
  const stride = Math.max(1, Math.ceil(s.included.length / 140));
  s.included.forEach((x, idx) => {
    const accent = x.tripIndex === s.longestIdx ? 1 : 0;
    if (idx % stride !== 0 && !accent) return;
    const rank = x.trip.fareRank ?? 0;
    const p = pointAt(x.frac);
    const a = x.frac * TAU * 2.3 + seed * 0.15;
    const outward = vNorm([Math.cos(a), 0.2, Math.sin(a)]);
    const [side] = basisFromDir(outward);
    const size = 0.06 + 0.05 * rank + 0.03 * Math.sqrt(Math.max(0, x.km / Math.max(1, s.kmTotal) * 8));
    leafOn(lb, p, outward, side, size * 1.8, size * 0.75, 0.16, 0.46 + 0.34 * rank, accent, x.trip.t0, 1, 4);
    if (idx % Math.max(1, stride * 2) === 0 || accent) {
      bellFlower(lb, pb, vAdd(p, vMul(outward, 0.05)), vNorm([outward[0], -0.6, outward[2]]), 0.055 + 0.04 * rank, 0.03 + 0.02 * rank, 0.5 + 0.32 * rank, accent, x.trip.t0, idx);
    }
    pb.add(p[0], p[1], p[2], 0.64 + 0.28 * rank, accent, x.trip.t0);
    const p0 = pointAt(idx === 0 ? 0 : s.included[Math.max(0, idx - 1)].frac);
    hits.push({ key: x.tripIndex, t: x.trip.t0, a: p0, b: p, tripIndex: x.tripIndex });
  });
  // Revealed top bloom.
  if (s.included.length) {
    const last = s.included[s.included.length - 1];
    const p = pointAt(last.frac);
    pb.add(p[0], p[1] + 0.02, p[2], 0.9, 0.6, DATUM);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.56, -0.06, -0.56], max: [0.56, 0.98, 0.56] },
    camera: { azimuthDeg: 20, polarDeg: 62, distanceMul: 1.78 }, aggregate: false, hits,
  };
};

/** 3 · FIDDLEHEAD — a single fern spiral unfurls outward with cumulative distance. */
export const odoFiddlehead: BiomeBuilder = (trips, cutoff, seed) => {
  const s = odoSeries(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const spiralAt = (frac: number): Vec3 => {
    const r = 0.09 + 0.84 * Math.pow(Math.max(0, frac), 0.82);
    const ang = frac * TAU * 2.35 + seed * 0.1;
    return [Math.cos(ang) * r, 0.03 + 0.12 * frac, Math.sin(ang) * r];
  };
  pb.add(0, 0.02, 0, 0.85, 1, DATUM);
  sporeCloud(pb, 0, 0.12, 0, 1.0, 0.12, 1.0, 50, 0.22, 0.16, DATUM, mulberry32((seed ^ 0xf1dd) >>> 0));
  const maxFrac = s.included.length ? s.included[s.included.length - 1].frac : 0;
  if (maxFrac > 0) {
    const N = 70;
    let prev = spiralAt(0);
    for (let i = 1; i <= N; i++) {
      const p = spiralAt(maxFrac * (i / N));
      lb.add(prev[0], prev[1], prev[2], p[0], p[1], p[2], 0.25, 0, DATUM);
      prev = p;
    }
  }
  const stride = Math.max(1, Math.ceil(s.included.length / 150));
  s.included.forEach((x, idx) => {
    const accent = x.tripIndex === s.longestIdx ? 1 : 0;
    if (idx % stride !== 0 && !accent) return;
    const rank = x.trip.fareRank ?? 0;
    const p = spiralAt(x.frac);
    const f2 = Math.min(1, x.frac + 0.03);
    const tangent = vNorm(vSubVec(spiralAt(f2), p));
    const [side] = basisFromDir(tangent);
    const len = 0.07 + 0.075 * rank;
    for (const sign of [-1, 1]) {
      const ldir = vNorm(vAdd(vMul(side, sign * 0.85), vMul(tangent, 0.4)));
      leafOn(lb, p, ldir, vNorm(vCrossVec(tangent, ldir)), len * 1.4, len * 0.42, 0.1, 0.42 + 0.36 * rank, accent, x.trip.t0, 1, 4);
    }
    pb.add(p[0], p[1], p[2], 0.62 + 0.28 * rank, accent, x.trip.t0);
    hits.push({ key: x.tripIndex, t: x.trip.t0, a: spiralAt(idx === 0 ? 0 : s.included[Math.max(0, idx - 1)].frac), b: p, tripIndex: x.tripIndex });
  });
  if (s.included.length) {
    const p = spiralAt(maxFrac);
    bloom(lb, pb, p[0], p[1] + 0.04, p[2], [0, 1, 0.2], 0.075, 5, 2, 0.78, 0.8, DATUM, seed, 0.24, true);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.12, -0.06, -1.12], max: [1.12, 0.32, 1.12] },
    camera: { azimuthDeg: 22, polarDeg: 44, distanceMul: 1.7 }, aggregate: false, hits,
  };
};

function vSubVec(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vCrossVec(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

/** 4 · SEEDPODS — each ride hangs a glowing seed pod on a rising stalk, stacked by distance. */
export const odoSeedpods: BiomeBuilder = (trips, cutoff, seed) => {
  const s = odoSeries(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const maxFrac = s.included.length ? s.included[s.included.length - 1].frac : 0;
  const stalkTop = 0.08 + 0.8 * maxFrac;
  // Stalk and soil mound.
  growthRing(lb, 0, 0.01, 0, 0.24, 0.05, mulberry32(seed + 3), 0.16, 0, DATUM, 32);
  polyline(lb, stemPoints([0, 0.02, 0], [0.03 * Math.sin(seed), stalkTop, 0.02 * Math.cos(seed)], 0.04, 0.03, seed, 7), 0.3, 0.18, 0, DATUM);
  const stride = Math.max(1, Math.ceil(s.included.length / 110));
  s.included.forEach((x, idx) => {
    const accent = x.tripIndex === s.longestIdx ? 1 : 0;
    if (idx % stride !== 0 && !accent) return;
    const rank = x.trip.fareRank ?? 0;
    const y = 0.06 + 0.82 * x.frac;
    const a = idx * 2.399963229728653;
    const r = 0.09 + 0.06 * rank;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    // Pod = two cupped halves meeting like a lantern.
    const size = 0.07 + 0.055 * rank + 0.04 * Math.sqrt(Math.max(0, x.km / Math.max(1, s.kmTotal) * 10));
    const up: Vec3 = [Math.cos(a) * 0.3, -0.65, Math.sin(a) * 0.3];
    const inward = vNorm([-Math.cos(a), 0.16, -Math.sin(a)]);
    const [side] = basisFromDir(inward);
    leafOn(lb, [cx, y, cz], inward, side, size * 1.9, size * 0.72, 0.28, 0.42 + 0.36 * rank, accent, x.trip.t0, 2, 5);
    lb.add(0.02 * Math.cos(a), y + 0.03, 0.02 * Math.sin(a), cx, y, cz, 0.24 + 0.2 * rank, 0, x.trip.t0);
    pb.add(cx, y, cz, 0.62 + 0.28 * rank, accent, x.trip.t0);
    void up;
    hits.push({ key: x.tripIndex, t: x.trip.t0, a: [0, y - 0.03, 0], b: [cx, y, cz], tripIndex: x.tripIndex });
  });
  if (s.included.length) {
    const last = s.included[s.included.length - 1];
    const y = 0.06 + 0.82 * last.frac;
    bloom(lb, pb, 0, y + 0.06, 0, [0, 1, 0], 0.1, 6, 2, 0.86, 0.75, DATUM, seed, 0.25, true);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.52, -0.04, -0.52], max: [0.52, 1.02, 0.52] },
    camera: { azimuthDeg: 22, polarDeg: 58, distanceMul: 1.75 }, aggregate: false, hits,
  };
};

/** 5 · RIVERBEND — cumulative distance meanders as a double-banked river with reeds and blooms. */
export const odoRiver: BiomeBuilder = (trips, cutoff, seed) => {
  const s = odoSeries(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const span = Math.max(1, s.tMax - s.tMin);
  const bankPoint = (frac: number, x: number, off: number): Vec3 => {
    const z = Math.sin(frac * Math.PI * 2.2 + seed * 0.2) * 0.22 + Math.sin(frac * Math.PI * 5.1) * 0.045;
    return [x, 0.02, z + off];
  };
  // Full revealed stretch of river banks and center flow.
  const maxTimeFrac = s.included.length ? Math.min(1, (s.included[s.included.length - 1].trip.t0 - s.tMin) / span) : 0;
  const N = 60;
  for (let off of [-0.055, 0.055]) {
    let prev = bankPoint(0.5, -0.98, off);
    for (let i = 1; i <= Math.round(N * maxTimeFrac); i++) {
      const f = i / N;
      const x = -0.98 + 1.96 * f;
      const p = bankPoint(0.5, x, off);
      lb.add(prev[0], prev[1], prev[2], p[0], p[1], p[2], off === -0.055 ? 0.15 : 0.11, 0, DATUM);
      prev = p;
    }
  }
  const stride = Math.max(1, Math.ceil(s.included.length / 160));
  s.included.forEach((x, idx) => {
    const accent = x.tripIndex === s.longestIdx ? 1 : 0;
    if (idx % stride !== 0 && !accent) return;
    const rank = x.trip.fareRank ?? 0;
    const f = Math.max(0, Math.min(1, (x.trip.t0 - s.tMin) / span));
    const px = -0.94 + 1.88 * f;
    const base = bankPoint(0.5, px, 0);
    const zBank = base[2];
    const side = idx % 2 === 0 ? 1 : -1;
    // Reeds on alternating banks.
    for (let g = 0; g < 2; g++) {
      const rx = px + (g === 0 ? -0.03 : 0.03);
      grassBlade(lb, rx, zBank + side * 0.075, 0.1 + 0.16 * rank + 0.06 * (g === 0 ? 1 : 0), 0.06 * side, g === 0 ? 0.8 : 2.2, 0.34 + 0.26 * rank, accent * 0.4, x.trip.t0, 0.016);
    }
    bloom(lb, pb, px, 0.11 + 0.2 * rank, zBank + side * 0.03, [0, 1, 0.2], 0.04 + 0.06 * rank + 0.02 * Math.min(1, x.frac), 4, 1 + (rank > 0.5 ? 1 : 0), 0.46 + 0.36 * rank, accent || (rank > 0.86 ? 0.35 : 0), x.trip.t0, idx * 0.6, 0.26, true);
    pb.add(px, 0.03, zBank, 0.6 + 0.28 * rank, accent, x.trip.t0);
    hits.push({ key: x.tripIndex, t: x.trip.t0, a: [px, 0.02, zBank], b: [px, 0.12 + 0.2 * rank, zBank], tripIndex: x.tripIndex });
  });
  sporeCloud(pb, 0, 0.16, 0, 1.0, 0.12, 0.35, 36, 0.22, 0.16, DATUM, mulberry32((seed ^ 0x41) >>> 0));
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.05, -0.04, -0.42], max: [1.05, 0.42, 0.42] },
    camera: { azimuthDeg: 10, polarDeg: 66, distanceMul: 1.78 }, aggregate: false, hits,
  };
};

/** 6 · ROOTSPIRAL — distance coils upward as a spring of roots, blossoming at milestones. */
export const odoRootspiral: BiomeBuilder = (trips, cutoff, seed) => {
  const s = odoSeries(trips, cutoff);
  const lb = new LineBuilder(), pb = new PointBuilder(), hits: Hit[] = [];
  const pointAt = (frac: number): Vec3 => {
    const a = frac * TAU * 3.1 + seed * 0.1;
    const r = 0.12 + 0.62 * Math.sqrt(Math.max(0, frac));
    return [Math.cos(a) * r, 0.05 + 0.8 * frac, Math.sin(a) * r];
  };
  growthRing(lb, 0, 0.01, 0, 0.16, 0.06, mulberry32(seed + 8), 0.2, 0, DATUM, 28);
  const maxFrac = s.included.length ? s.included[s.included.length - 1].frac : 0;
  if (maxFrac > 0) {
    const N = 70;
    let prev = pointAt(0);
    for (let i = 1; i <= N; i++) {
      const p = pointAt(maxFrac * (i / N));
      lb.add(prev[0], prev[1], prev[2], p[0], p[1], p[2], 0.25, 0, DATUM);
      prev = p;
    }
    // Tangled fine roots between coils.
    for (let k = 0; k < 9; k++) {
      const a = k * 0.7 + seed;
      const r0 = 0.08, r1 = 0.35 + 0.18 * Math.sin(k * 2.1);
      lb.add(Math.cos(a) * r0, 0.02, Math.sin(a) * r0, Math.cos(a + 0.5) * r1, 0.015, Math.sin(a + 0.5) * r1, 0.14, 0, DATUM);
      lb.add(Math.cos(a + 0.5) * r1, 0.015, Math.sin(a + 0.5) * r1, Math.cos(a + 0.9) * r1 * 1.25, 0.015, Math.sin(a + 0.9) * r1 * 1.25, 0.1, 0, DATUM);
    }
  }
  const stride = Math.max(1, Math.ceil(s.included.length / 150));
  s.included.forEach((x, idx) => {
    const accent = x.tripIndex === s.longestIdx ? 1 : 0;
    if (idx % stride !== 0 && !accent) return;
    const rank = x.trip.fareRank ?? 0;
    const p = pointAt(x.frac);
    const a = x.frac * TAU * 3.1 + seed * 0.1;
    const outward = vNorm([Math.cos(a), 0.15, Math.sin(a)]);
    const [side] = basisFromDir(outward);
    const size = 0.055 + 0.06 * rank;
    leafOn(lb, p, outward, side, size * 1.7, size * 0.7, 0.14, 0.44 + 0.34 * rank, accent, x.trip.t0, 1, 4);
    if (idx % Math.max(1, stride * 2) === 0 || accent) {
      bloom(lb, pb, p[0] + outward[0] * 0.05, p[1] + 0.025, p[2] + outward[2] * 0.05, vNorm([outward[0] * 0.4, 1, outward[2] * 0.4]), 0.045 + 0.045 * rank, 4 + (rank > 0.7 ? 1 : 0), 1, 0.5 + 0.32 * rank, accent || (rank > 0.86 ? 0.35 : 0), x.trip.t0, idx * 0.5, 0.25, true);
    }
    pb.add(p[0], p[1], p[2], 0.62 + 0.28 * rank, accent, x.trip.t0);
    hits.push({ key: x.tripIndex, t: x.trip.t0, a: pointAt(idx === 0 ? 0 : s.included[Math.max(0, idx - 1)].frac), b: p, tripIndex: x.tripIndex });
  });
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.92, -0.04, -0.92], max: [0.92, 1.02, 0.92] },
    camera: { azimuthDeg: 20, polarDeg: 54, distanceMul: 1.82 }, aggregate: false, hits,
  };
};
