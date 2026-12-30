/**
 * Art-type registry: every category owns several whole art forms (5–6 each) built from the same
 * Trip data. Each art type returns the standard PresetScene (points/lines/hits/bounds/camera), so
 * the renderer, readout, export and audio stay data-agnostic. Type 0 of each category is the
 * canonical atlas/skyline/rose/dial/trace/card from ./presets/*; the rest are full procedural
 * re-presentations authored here. Pure geometry: no DOM, no Three.js.
 */
import type { Trip } from '../data/types';
import type { Hit, PresetId, PresetScene, Vec3 } from './types';
import { ART_META, artMetaCount, type ArtMeta } from './artRegistry';
import { LineBuilder, PointBuilder, regionMap, timeSpan, type RegionMap, type RegionPanel } from './presets/shared';
import { roads } from './presets/roads';
import { city } from './presets/city';
import { compass } from './presets/compass';
import { clock } from './presets/clock';
import { odo } from './presets/odo';
import { receipt } from './presets/receipt';
import { mulberry32 } from '../util/seeded';
import { GlyphBuilder } from './glyphs';
import { basisFromDir, bloom, growthRing, leafOn, polyline, seedHead, stemPoints, vAdd, vMul, vNorm } from './flora';
import {
  rootVine, rootMycelium, rootFern, rootSeedfall, rootLily,
  cityGreenhouse, cityMeadow, cityMushroom, cityLiana, cityReef,
  compassDandelion, compassTendril, compassLotus, compassFernRose, compassSeedmobile,
  clockPhyllotaxis, clockCircadian, clockReedbed, clockTidepool, clockVine,
  odoVine, odoFiddlehead, odoSeedpods, odoRiver, odoRootspiral,
} from './biome';
import { cityInBloom, grassway, roadBouquet } from './travel';
import { decorateScene } from './ambience';
import { motionFor } from './motion';
import { relaxSceneCrowding, tileGroundScene } from './clusterLayout';
import { luminousField } from './families/signal';

export interface ArtType extends ArtMeta {
  build(trips: Trip[], cutoff: number, seed: number): PresetScene;
}

const DATUM = -8.64e15;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

function spatial(t: Trip): boolean {
  return t.lat0 !== null && t.lng0 !== null && t.lat1 !== null && t.lng1 !== null;
}
function density(n: number): number {
  return Math.min(1, 1.55 / Math.sqrt(Math.max(1, n / 22)));
}
function drawPanels(lb: LineBuilder, panels: readonly RegionPanel[], gridN = 4): void {
  for (const p of panels) {
    const x0 = p.cx - p.hw, x1 = p.cx + p.hw, z0 = p.cz - p.hh, z1 = p.cz + p.hh;
    lb.add(x0, 0, z0, x1, 0, z0, 0.24, 0, DATUM);
    lb.add(x1, 0, z0, x1, 0, z1, 0.24, 0, DATUM);
    lb.add(x1, 0, z1, x0, 0, z1, 0.24, 0, DATUM);
    lb.add(x0, 0, z1, x0, 0, z0, 0.24, 0, DATUM);
    for (let i = 1; i < gridN; i++) {
      const f = i / gridN;
      const x = x0 + (x1 - x0) * f;
      const z = z0 + (z1 - z0) * f;
      lb.add(x, 0, z0, x, 0, z1, 0.06, 0, DATUM);
      lb.add(x0, 0, z, x1, 0, z, 0.06, 0, DATUM);
    }
  }
}
function projectTrips(trips: readonly Trip[]): {
  regions: RegionMap;
  pt: (i: number, which: 0 | 1) => [number, number] | null;
} {
  const regions = regionMap(trips);
  const project = (lat: number | null, lng: number | null, panel: RegionPanel): [number, number] | null =>
    lat === null || lng === null ? null : panel.project(lat, lng);
  return {
    regions,
    pt: (i, which) => {
      const t = trips[i];
      const panel = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
      return which === 0 ? project(t.lat0, t.lng0, panel) : project(t.lat1, t.lng1, panel);
    },
  };
}
type Builder = (trips: Trip[], cutoff: number, seed: number) => PresetScene;

/* ------------------------------------------------------------------ */
/* CITY art types                                                     */
/* ------------------------------------------------------------------ */

interface Cell { x: number; z: number; count: number; km: number; rank: number; i: number; }

function cityCells(trips: readonly Trip[], pt: (i: number, w: 0 | 1) => [number, number] | null, cutoff: number, drop: boolean): Cell[] {
  const m = new Map<string, Cell>();
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (t.t0 > cutoff) continue;
    const p0 = pt(i, 0); const p1 = pt(i, 1);
    const p = drop ? p1 : (p0 ?? p1);
    if (!p) continue;
    const k = `${Math.round(p[0] * 120)}|${Math.round(p[1] * 120)}`;
    const c = m.get(k);
    if (c) { c.count++; c.km += t.km ?? 0; c.rank = Math.max(c.rank, t.fareRank ?? 0); }
    else m.set(k, { x: p[0], z: p[1], count: 1, km: t.km ?? 0, rank: t.fareRank ?? 0, i });
  }
  return [...m.values()];
}

/* ------------------------------------------------------------------ */
/* COMPASS art types                                                  */
/* ------------------------------------------------------------------ */

function cValid(t: Trip, cutoff: number): boolean {
  return t.t0 <= cutoff && spatial(t) && t.bearing !== null && t.km !== null;
}
function kmRanker(trips: readonly Trip[], cutoff: number): (km: number) => number {
  const kms: number[] = [];
  for (const t of trips) if (cValid(t, cutoff)) kms.push(t.km as number);
  kms.sort((a, b) => a - b);
  const n = Math.max(1, kms.length);
  return (km: number) => {
    let lo = 0, hi = kms.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (kms[mid] < km) lo = mid + 1; else hi = mid; }
    let up = lo, hi2 = kms.length;
    while (up < hi2) { const mid = (up + hi2) >>> 1; if (kms[mid] <= km) up = mid + 1; else hi2 = mid; }
    return (lo + (up - lo) * 0.5) / n;
  };
}
function elOf(t: Trip): number {
  const hour = ((Number.isFinite(t.hour) ? t.hour : 0) % 24 + 24) % 24;
  return Math.sin(((hour - 6) / 24) * TAU);
}
function rayDir(t: Trip): Vec3 {
  const b = (t.bearing ?? 0) * DEG;
  const el = elOf(t);
  const dy = el * 0.78;
  const h = Math.sqrt(Math.max(0.05, 1 - dy * dy));
  return [Math.sin(b) * h, dy, -Math.cos(b) * h];
}
function scaffoldRing(lb: LineBuilder, r: number, y: number, b: number, t: number, segs = 48): void {
  let px = 0, pz = 0;
  for (let s = 0; s <= segs; s++) {
    const a = (s / segs) * TAU;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (s > 0) lb.add(px, y, pz, x, y, z, b, 0, t);
    px = x; pz = z;
  }
}
/* ------------------------------------------------------------------ */
/* CLOCK art types                                                    */
/* ------------------------------------------------------------------ */

interface ClockGrid {
  vals: Float64Array; // 168 slots: weekday*24 + hour
  counts: Int32Array;
  max: number;
  datum: number;
  topCell: number;
  topTrip: Int32Array;
  any: boolean;
}
function clockGrid(trips: readonly Trip[], cutoff: number): ClockGrid {
  const vals = new Float64Array(168);
  const counts = new Int32Array(168);
  const topTrip = new Int32Array(168).fill(-1);
  let datum = -8.64e15;
  let any = false;
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (t.t0 > cutoff) continue;
    const wd = ((Number.isFinite(t.weekday) ? t.weekday : 0) % 7 + 7) % 7;
    const hr = ((Number.isFinite(t.hour) ? t.hour : 0) % 24 + 24) % 24;
    const cell = wd * 24 + hr;
    vals[cell] += Math.max(0, t.km ?? 0);
    counts[cell]++;
    topTrip[cell] = i;
    if (t.t0 < datum) datum = t.t0;
    any = true;
  }
  let max = 0; let topCell = 0;
  for (let c = 0; c < 168; c++) if (vals[c] > max) { max = vals[c]; topCell = c; }
  if (!any) datum = DATUM;
  return { vals, counts, max: Math.max(max, 1e-9), datum, topCell, topTrip, any };
}

/* ------------------------------------------------------------------ */
/* ODO art types                                                      */
/* ------------------------------------------------------------------ */

interface OdoPoint { t: number; km: number; cum: number; rank: number; tripIndex: number; x: number; y: number; }
function odoSeries(trips: readonly Trip[], cutoff: number): { pts: OdoPoint[]; total: number; datum: number; longest: number } {
  const inc = trips
    .map((t, tripIndex) => ({ t, tripIndex }))
    .filter((x) => x.t.t0 <= cutoff && (x.t.km ?? 0) > 0)
    .sort((a, b) => a.t.t0 - b.t.t0 || a.tripIndex - b.tripIndex);
  let cum = 0; let longest = -1; let bestKm = -1;
  let tMin = Infinity, tMax = -Infinity;
  for (const x of inc) { tMin = Math.min(tMin, x.t.t0); tMax = Math.max(tMax, x.t.t0); }
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  const span = Math.max(1, tMax - tMin);
  const pts: OdoPoint[] = [];
  for (const x of inc) {
    const km = x.t.km as number;
    let rank = x.t.fareRank ?? 0.3;
    cum += km;
    if (km > bestKm) { bestKm = km; longest = x.tripIndex; }
    rank = Math.max(0, Math.min(1, rank));
    pts.push({ t: x.t.t0, km, cum, rank, tripIndex: x.tripIndex, x: -0.95 + 1.9 * ((x.t.t0 - tMin) / span), y: 0 });
  }
  for (const p of pts) p.y = cum > 0 ? p.cum / cum : 0;
  return { pts, total: cum, datum, longest };
}
/* ------------------------------------------------------------------ */
/* Typographic art types (3D billboard glyphs; alternates swap on beats) */
/* ------------------------------------------------------------------ */

function hourText(t: Trip): string {
  const h = ((Number.isFinite(t.hour) ? t.hour : 0) % 24 + 24) % 24;
  return String(Math.floor(h)).padStart(2, '0') + String(Math.floor((Number.isFinite(t.minutes ?? 0) ? t.minutes ?? 0 : 0) % 60)).padStart(2, '0');
}
function numStr(v: number): string {
  return v >= 100 ? String(Math.round(v)) : v.toFixed(1);
}

/**
 * ROADS 7 · FIELDNOTES — a great dandelion clock of type: every filament is a ride, its tiny km
 * numeral sitting at the seed tip (the hour swaps in on beats). No fat numerals, no map panels.
 */
const telemetry: Builder = (trips, cutoff, seed) => {
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const inc = trips.map((t, i) => ({ t, i })).filter((x) => x.t.t0 <= cutoff);
  const tMin = inc.length ? Math.min(...inc.map((x) => x.t.t0)) : DATUM;
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  let maxKm = 1;
  for (const x of inc) maxKm = Math.max(maxKm, x.t.km ?? 0);
  const cx = 0, cy = 0.34, cz = 0;
  const stride = Math.max(1, Math.ceil(inc.length / 92));
  const chosen = inc.filter((_, k) => k % stride === 0);
  const rng = mulberry32((seed ^ 0xf1e1d) >>> 0);

  // Stem rising from a knot of roots; two leaves carry the first dates.
  const stem = stemPoints([0, -0.66, 0], [0.02, -0.08, 0], 0.1, 0.055, seed, 9);
  polyline(lb, stem, 0.48, 0.34, 0.2, datum);
  for (const side of [-1, 1]) {
    const f = side < 0 ? 0.42 : 0.68;
    const at = stem[Math.floor(f * (stem.length - 1))];
    const dir = vNorm([side * 0.9, 0.28, 0.22]);
    const sideV = vNorm([-side * 0.28, 0.35, 1]);
    leafOn(lb, at, dir, sideV, 0.34, 0.085, 0.14, 0.44, 0.2, datum, 3, 6);
    const mx = at[0] + dir[0] * 0.18, my = at[1] + dir[1] * 0.18, mz = at[2] + dir[2] * 0.18;
    gb.string(side < 0 ? 'KM' : 'HR', side < 0 ? String(Math.round(maxKm)) : '24', mx, my + 0.02, mz, dir[0], dir[1], dir[2], 0.034, 0.028, 0.46, 0.16, datum);
  }
  growthRing(lb, 0, 0.01, 0, 0.11, 0.04, rng, 0.3, 0.1, datum, 24);
  for (let k = 0; k < 6; k++) {
    const a = k * 1.1 + seed;
    lb.add(0, 0.01, 0, Math.cos(a) * 0.2, 0.006, Math.sin(a) * 0.2, 0.22, 0.06, datum);
  }

  // Globe of filaments: Fibonacci-sphere spacing keeps every numeral visible.
  const golden = 2.399963229728653;
  const n = Math.max(1, chosen.length);
  chosen.forEach(({ t, i }, k) => {
    const rank = t.fareRank ?? 0.3;
    const kmN = Math.max(0, Math.min(1, (t.km ?? 0) / maxKm));
    const yDir = 1 - 2 * ((k + 0.5) / n);
    const rr = Math.sqrt(Math.max(0, 1 - yDir * yDir));
    const bearing = t.bearing !== null ? (t.bearing * Math.PI) / 180 : 0;
    const th = k * golden + seed * 0.13 + bearing * 0.16;
    const dir: Vec3 = [Math.cos(th) * rr, yDir * 0.94, Math.sin(th) * rr];
    const len = 0.25 + 0.28 * kmN + 0.08 * rank;
    const start: Vec3 = [cx + dir[0] * 0.035, cy + dir[1] * 0.035, cz + dir[2] * 0.035];
    const tip: Vec3 = [cx + dir[0] * len, cy + dir[1] * len, cz + dir[2] * len];
    const accent = rank > 0.86 ? 1 : 0.14;
    lb.add(start[0], start[1], start[2], tip[0], tip[1], tip[2], 0.36 + 0.26 * rank, accent * 0.6, t.t0);
    // Fine pappus arms at the tip.
    const [u, v] = basisFromDir(dir);
    for (let s = 0; s < 4; s++) {
      const a2 = (s / 4) * TAU + k * 0.7;
      const ex = tip[0] + (u[0] * Math.cos(a2) + v[0] * Math.sin(a2)) * 0.045;
      const ey = tip[1] + (u[1] * Math.cos(a2) + v[1] * Math.sin(a2)) * 0.045;
      const ez = tip[2] + (u[2] * Math.cos(a2) + v[2] * Math.sin(a2)) * 0.045;
      lb.add(tip[0], tip[1], tip[2], ex, ey, ez, 0.2 + 0.12 * rank, accent * 0.4, t.t0);
    }
    const size = 0.03 + 0.016 * rank;
    const primary = numStr(Math.max(0, t.km ?? 0));
    const alt = hourText(t);
    const out = len + 0.055;
    // Numeral sits just beyond the tip, facing out along the filament.
    gb.string(primary, alt, cx + dir[0] * out, cy + dir[1] * out, cz + dir[2] * out, 1, 0, 0, size * 0.92, size, 0.72 + 0.26 * rank, accent, t.t0);
    pb.add(tip[0], tip[1], tip[2], 0.84 + 0.16 * rank, accent, t.t0);
    hits.push({ key: i, t: t.t0, a: [cx, cy, cz], b: tip, tripIndex: i });
  });
  // Seed core.
  seedHead(lb, pb, cx, cy, cz, 0.105, 20, 0.58, 0.34, datum, mulberry32((seed ^ 0xfe1d) >>> 0), false);
  // Free hour numerals drifting off the globe like loose pappus.
  for (let k = 0; k < 26; k++) {
    const a = rng() * TAU;
    const yy = rng() * 2 - 1;
    const rr = Math.sqrt(Math.max(0, 1 - yy * yy));
    const rad = 0.62 + 0.26 * rng();
    const x = cx + Math.cos(a) * rr * rad, y = cy + yy * rad * 0.9, z = cz + Math.sin(a) * rr * rad;
    const h = String(Math.floor(rng() * 24)).padStart(2, '0');
    gb.string(h, '', x, y, z, 1, 0, 0, 0.026, 0.034, 0.34 + 0.2 * rng(), 0.1 * rng(), datum);
    pb.add(x, y, z, 0.28, 0.1, datum);
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.02, -0.72, -1.02], max: [1.02, 1.06, 1.02] },
    camera: { azimuthDeg: 24, polarDeg: 55, distanceMul: 1.7 }, aggregate: false, hits,
  };
};

/**
 * ROADS 8 · SPECIMEN — a three-dimensional protea of type. Petals radiate over the whole
 * sphere in every direction, each a cupped leaf carrying its fare and hour along the midrib;
 * a spiral of hours and a seed head sit at the core, leaves and roots turn around the stem.
 */
const priceTags: Builder = (trips, cutoff, seed) => {
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const inc = trips.map((t, i) => ({ t, i })).filter((x) => x.t.t0 <= cutoff);
  const tMin = inc.length ? Math.min(...inc.map((x) => x.t.t0)) : DATUM;
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  const cx = 0, cy = 0.16, cz = 0;
  const rng = mulberry32((seed ^ 0x5bec) >>> 0);
  let maxKm = 1;
  for (const x of inc) maxKm = Math.max(maxKm, x.t.km ?? 0);

  // Stem, roots and four leaves spiralling around it in three dimensions.
  const stem = stemPoints([0.02, -0.82, 0.03], [cx, cy - 0.18, cz], 0.09, 0.06, seed, 10);
  polyline(lb, stem, 0.54, 0.38, 0.22, datum);
  growthRing(lb, 0, -0.82, 0.01, 0.16, 0.05, rng, 0.34, 0.1, datum, 28);
  for (let q = 0; q < 7; q++) {
    const a = (q / 7) * TAU + seed * 0.1;
    lb.add(Math.cos(a) * 0.12, -0.8, Math.sin(a) * 0.12, Math.cos(a + 0.4) * 0.4, -0.84, Math.sin(a + 0.4) * 0.4, 0.32, 0.1, datum);
    lb.add(Math.cos(a + 0.4) * 0.4, -0.84, Math.sin(a + 0.4) * 0.4, Math.cos(a + 1.1) * 0.46, -0.8, Math.sin(a + 1.1) * 0.46, 0.22, 0.06, datum);
  }
  for (let q = 0; q < 4; q++) {
    const a = q * 1.62 + 0.55 + seed * 0.04;
    const f = 0.24 + q * 0.19;
    const at = stem[Math.min(stem.length - 1, Math.floor(f * (stem.length - 1)))];
    const dir = vNorm([Math.cos(a), 0.28 + 0.08 * Math.sin(q * 2), Math.sin(a)]);
    const sideV = vNorm([-Math.sin(a) * 0.3, 0.32, Math.cos(a) * 0.3 + 0.1]);
    const len = 0.34 + 0.07 * Math.sin(q * 1.7 + seed);
    leafOn(lb, at, dir, sideV, len, len * 0.31, 0.2, 0.7, 0.34, datum, 4, 8);
    const src = inc[(q * 17 + seed) % Math.max(1, inc.length)];
    const label = src && src.t.fare !== null ? numStr(src.t.fare) : numStr(maxKm);
    gb.string(label, src ? hourText(src.t) : 'KM', at[0] + dir[0] * len * 0.62, at[1] + dir[1] * len * 0.62 + 0.03, at[2] + dir[2] * len * 0.62, dir[0], dir[1], dir[2], 0.032, 0.03, 0.54, 0.18, datum);
  }

  // Petal sphere: Fibonacci directions cover the full 4pi solid angle.
  const stride = Math.max(1, Math.ceil(inc.length / 62));
  const picked = inc.filter((_, k) => k % stride === 0);
  const n = Math.max(1, picked.length);
  const golden = 2.399963229728653;
  picked.forEach(({ t, i }, k) => {
    const rank = t.fareRank ?? 0.35;
    const kmN = Math.max(0, Math.min(1, (t.km ?? 0) / maxKm));
    const yDir = 1 - 2 * ((k + 0.5) / n);
    const rr = Math.sqrt(Math.max(0, 1 - yDir * yDir));
    const bearing = t.bearing !== null ? (t.bearing * Math.PI) / 180 : 0;
    const th = k * golden + seed * 0.11 + bearing * 0.13;
    const dir: Vec3 = vNorm([Math.cos(th) * rr, yDir, Math.sin(th) * rr]);
    const [u, v] = basisFromDir(dir);
    const accent = rank > 0.86 ? 0.95 : 0.24;
    const len = 0.36 + 0.22 * kmN + 0.1 * rank + 0.03 * rng();
    const width = len * (0.4 + 0.06 * rank);
    const base: Vec3 = [cx + dir[0] * 0.09, cy + dir[1] * 0.09, cz + dir[2] * 0.09];
    leafOn(lb, base, dir, u, len, width, 0.2, 0.74 + 0.26 * rank, accent, t.t0, 5, 9);
    const tip: Vec3 = [base[0] + dir[0] * len, base[1] + dir[1] * len, base[2] + dir[2] * len];
    // A small two-pronged tuft beyond each petal tip breaks the silhouette.
    for (const s of [-1, 1]) {
      const ex = tip[0] + (u[0] * s * 0.6 + v[0] * 0.35) * 0.07;
      const ey = tip[1] + (u[1] * s * 0.6 + v[1] * 0.35) * 0.07;
      const ez = tip[2] + (u[2] * s * 0.6 + v[2] * 0.35) * 0.07;
      lb.add(tip[0], tip[1], tip[2], ex, ey, ez, 0.42 + 0.2 * rank, accent, t.t0);
    }
    pb.add(tip[0], tip[1], tip[2], 0.8 + 0.18 * rank, accent, t.t0);
    // Fare numerals sit along the petal midrib on the petal's own surface.
    const primary = t.fare !== null ? numStr(t.fare) : numStr(t.km ?? 0);
    const alt = hourText(t);
    const f = 0.52 + 0.08 * rng();
    const size = 0.05 + 0.02 * rank;
    gb.string(primary, alt, base[0] + dir[0] * len * f + u[0] * 0.05, base[1] + dir[1] * len * f + u[1] * 0.05 + 0.018, base[2] + dir[2] * len * f + u[2] * 0.05, dir[0], dir[1], dir[2], size * 0.92, size, 0.92 + 0.08 * rank, accent, t.t0);
    if (k < 30) hits.push({ key: i, t: t.t0, a: [cx, cy, cz], b: tip, tripIndex: i });
  });

  // Core: seed head and a sphere of fine hour fluff.
  seedHead(lb, pb, cx, cy, cz, 0.16, 28, 0.72, 0.42, datum, rng, false);
  const coreN = 46;
  for (let k = 0; k < coreN; k++) {
    const yDir = 1 - 2 * ((k + 0.5) / coreN);
    const rr = Math.sqrt(Math.max(0, 1 - yDir * yDir));
    const th = k * golden + seed * 0.07;
    const dir: Vec3 = [Math.cos(th) * rr, yDir, Math.sin(th) * rr];
    const r0 = 0.16, r1 = 0.26 + 0.05 * rng();
    lb.add(cx + dir[0] * r0, cy + dir[1] * r0, cz + dir[2] * r0, cx + dir[0] * r1, cy + dir[1] * r1, cz + dir[2] * r1, 0.56, 0.28, datum);
    pb.add(cx + dir[0] * r1, cy + dir[1] * r1, cz + dir[2] * r1, 0.86, 0.36, datum);
  }

  // Loose hour numerals and fare fragments orbit the bloom on every axis.
  for (let k = 0; k < 34; k++) {
    const a = rng() * TAU, el = Math.acos(2 * rng() - 1) - Math.PI / 2;
    const rad = 0.78 + 0.28 * rng();
    const x = cx + Math.cos(el) * Math.cos(a) * rad, y = cy + Math.sin(el) * rad + 0.02, z = cz + Math.cos(el) * Math.sin(a) * rad;
    const src = inc.length ? inc[Math.floor(rng() * inc.length)].t : null;
    gb.string(src ? hourText(src).slice(0, 2) : '00', src && src.fare !== null ? numStr(src.fare) : 'KM', x, y, z, Math.cos(el) * Math.cos(a + 1.3), -Math.sin(el), Math.cos(el) * Math.sin(a + 1.3), 0.038 + 0.012 * rng(), 0.038 + 0.012 * rng(), 0.56 + 0.3 * rng(), 0.16, datum);
    pb.add(x, y, z, 0.62 + 0.24 * rng(), 0.12, datum);
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.05, -0.92, -1.05], max: [1.05, 1.2, 1.05] },
    camera: { azimuthDeg: 26, polarDeg: 60, distanceMul: 1.86 }, aggregate: false, hits,
  };
};

/**
 * CITY 7 · POLLEN — every pickup place becomes a typographic allium: a spherical head of fine
 * filaments, each ending in a single tiny digit from that place's counts.
 */
const cityCounts: Builder = (trips, cutoff, seed) => {
  const { regions, pt } = projectTrips(trips);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  drawPanels(lb, regions.panels, 4);
  const ups = cityCells(trips, pt, cutoff, false).sort((a, b) => b.count - a.count).slice(0, 42);
  const downs = cityCells(trips, pt, cutoff, true);
  const maxC = Math.max(1, ups[0]?.count ?? 1);
  const rng = mulberry32((seed ^ 0xc17a) >>> 0);
  let maxY = 0.3;
  ups.forEach((c, ci) => {
    const norm = Math.sqrt(c.count / maxC);
    const accent = ci === 0 ? 1 : 0.2;
    const headR = 0.09 + 0.14 * norm;
    const h = 0.22 + 0.44 * norm;
    if (h + headR > maxY) maxY = h + headR;
    const leanX = Math.sin(ci * 1.9 + seed) * 0.08, leanZ = Math.cos(ci * 2.3 + seed) * 0.08;
    const hx = c.x + leanX, hz = c.z + leanZ;
    polyline(lb, stemPoints([c.x, 0.01, c.z], [hx, h, hz], 0.07, 0.06, seed + ci, 6), 0.46 + 0.28 * norm, 0.28 + 0.22 * norm, accent, DATUM);
    for (const side of [-1, 1]) {
      const at: Vec3 = [c.x + side * 0.03, 0.09, c.z];
      leafOn(lb, at, vNorm([side * 0.9, 0.35, 0.15]), vNorm([-side * 0.2, 0.35, 1]), 0.18 + 0.1 * norm, 0.05 + 0.025 * norm, 0.1, 0.3 + 0.18 * norm, 0.14, DATUM, 1, 5);
    }
    // The allium head: filaments on the upper hemisphere, each tipped with a digit.
    const spokes = Math.max(14, Math.min(34, c.count + 10));
    const digits = String(Math.max(0, Math.round(c.count)));
    const kmText = numStr(c.km);
    for (let s = 0; s < spokes; s++) {
      const yDir = 0.08 + 0.92 * ((s + 0.5) / spokes);
      const rr = Math.sqrt(Math.max(0.01, 1 - yDir * yDir));
      const a = s * 2.399963229728653 + ci * 0.9 + seed * 0.13;
      const dir: Vec3 = [Math.cos(a) * rr, yDir, Math.sin(a) * rr];
      const len = headR * (0.82 + 0.22 * rng());
      const sx = hx + dir[0] * 0.03, sy = h + dir[1] * 0.03, sz = hz + dir[2] * 0.03;
      const tx = hx + dir[0] * len, ty = h + dir[1] * len, tz = hz + dir[2] * len;
      lb.add(sx, sy, sz, tx, ty, tz, 0.24 + 0.24 * norm, accent * 0.4, DATUM);
      const ch = digits[s % digits.length];
      const alt = kmText[s % kmText.length];
      gb.add(ch, alt, tx + dir[0] * 0.035, ty + dir[1] * 0.035, tz + dir[2] * 0.035, 0.036 + 0.018 * norm, 0.68 + 0.26 * norm, accent, DATUM);
      pb.add(tx, ty, tz, 0.72 + 0.22 * norm, accent, DATUM);
    }
    // A small count label at the heart of the head.
    gb.string(digits, kmText, hx, h + 0.025, hz, 1, 0, 0, 0.036 + 0.012 * norm, 0.046 + 0.022 * norm, 0.86 + 0.14 * norm, accent, DATUM);
    pb.add(hx, h, hz, 0.9, accent, DATUM);
    hits.push({ key: c.i, t: DATUM, a: [hx, h, hz], b: [c.x, 0, c.z], tripIndex: c.i });
  });
  // Small seed stars for drop-off cells that are not pickups.
  for (const d of downs.slice(0, 110)) {
    if (ups.some((u) => Math.abs(u.x - d.x) < 0.01 && Math.abs(u.z - d.z) < 0.01)) continue;
    const s = 0.026 + 0.02 * d.rank;
    for (let k = 0; k < 4; k++) {
      const a = k * (TAU / 4) + d.i * 0.7;
      lb.add(d.x, 0.015, d.z, d.x + Math.cos(a) * s, 0.015 + s * 0.7, d.z + Math.sin(a) * s, 0.22, 0.1, DATUM);
    }
    pb.add(d.x, 0.025, d.z, 0.42, 0.16, DATUM);
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.05, -0.04, -1.02], max: [1.05, maxY + 0.1, 1.02] },
    camera: { azimuthDeg: 28, polarDeg: 58, distanceMul: 1.82 }, aggregate: false, hits,
  };
};

/** CITY 8 · TIME RAIN — each trip hangs its HHMM time (fare on beat) as a vertical glyph column. */
const cityTimeRain: Builder = (trips, cutoff, _seed) => {
  const { regions, pt } = projectTrips(trips);
  const { tMin, tMax } = timeSpan(trips);
  const span = Math.max(1, tMax - tMin);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const dn = density(trips.length);
  drawPanels(lb, regions.panels, 4);
  const inc: number[] = [];
  for (let i = 0; i < trips.length; i++) if (trips[i].t0 <= cutoff && spatial(trips[i])) inc.push(i);
  const stride = Math.max(1, Math.ceil(inc.length / 340));
  let maxY = 0.25;
  for (let k = 0; k < inc.length; k += stride) {
    const i = inc[k]; const t = trips[i];
    const p0 = pt(i, 0)!; const p1 = pt(i, 1)!;
    const u = (t.t0 - tMin) / span;
    const rank = t.fareRank ?? 0.3;
    const accent = i === 0 ? 1 : 0;
    const x = (p0[0] * 0.35 + p1[0] * 0.65);
    const z = (p0[1] * 0.35 + p1[1] * 0.65);
    const topY = 0.14 + 0.5 * u + 0.16 * rank;
    if (topY > maxY) maxY = topY;
    const primary = hourText(t);
    const alt = numStr(t.fare ?? t.km ?? 0);
    const size = 0.05 + 0.024 * rank;
    gb.column(primary, alt, x, topY, z, size * 1.02, size, (0.5 + 0.45 * rank) * dn + 0.2, accent, t.t0);
    lb.add(x, 0.02, z, x, topY, z, 0.18 + 0.22 * rank, accent, t.t0);
    pb.add(x, topY, z, 0.75 + 0.3 * rank, accent, t.t0);
    hits.push({ key: i, t: t.t0, a: [x, topY, z], b: [p0[0], 0.02, p0[1]], tripIndex: i });
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.05, -0.05, -1.02], max: [1.05, maxY + 0.14, 1.02] },
    camera: { azimuthDeg: 26, polarDeg: 56, distanceMul: 1.85 }, aggregate: false, hits,
  };
};

/**
 * COMPASS 7 · BEARINGS — a navigational compass floor: monumental cardinal letters on the
 * horizon, a dense ring of degree ticks and tiny bearing numerals riding every ray tip.
 */
const compassBearings: Builder = (trips, cutoff, seed) => {
  const { tMin } = timeSpan(trips);
  const rankOf = kmRanker(trips, cutoff);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  // Three concentric floor rings and a raised horizon.
  scaffoldRing(lb, 1.0, 0, 0.24, datum, 72);
  scaffoldRing(lb, 0.8, 0.02, 0.14, datum, 64);
  scaffoldRing(lb, 0.42, 0.02, 0.12, datum, 48);
  scaffoldRing(lb, 1.04, 0.14, 0.08, datum, 72);
  // Elevated compass bezel, inner halo and spindle give the instrument real height.
  scaffoldRing(lb, 0.84, 0.46, 0.26, datum, 64);
  scaffoldRing(lb, 0.84, 0.5, 0.12, datum, 64);
  scaffoldRing(lb, 0.32, 0.68, 0.2, datum, 36);
  lb.add(0, -0.06, 0, 0, 0.88, 0, 0.28, 0.1, datum);
  for (let d = 0; d < 360; d += 30) {
    const a = d * DEG;
    const x0 = Math.sin(a) * 0.98, z0 = -Math.cos(a) * 0.98;
    const x1 = Math.sin(a) * 0.85, z1 = -Math.cos(a) * 0.85;
    lb.add(x0, 0.01, z0, x1, 0.46, z1, d % 90 === 0 ? 0.42 : 0.24, d % 90 === 0 ? 0.3 : 0.06, datum);
    pb.add(x1, 0.46, z1, 0.7, 0.24, datum);
    if (d % 90 !== 0) {
      gb.string(String(d).padStart(3, '0'), 'KM', x1 * 1.05, 0.5, z1 * 1.05, Math.cos(a), 0, Math.sin(a), 0.032, 0.03, 0.46, 0.12, datum);
    }
  }
  seedHead(lb, pb, 0, 0.9, 0, 0.075, 16, 0.68, 0.42, datum, mulberry32((seed ^ 0xbea) >>> 0), false);
  for (let d = 0; d < 360; d += 5) {
    const a = d * DEG;
    const major = d % 30 === 0, mid = d % 15 === 0;
    const r0 = major ? 0.92 : mid ? 0.96 : 0.985;
    lb.add(Math.sin(a) * r0, 0.01, -Math.cos(a) * r0, Math.sin(a) * 1.01, 0.01, -Math.cos(a) * 1.01, major ? 0.36 : 0.18, major ? 0.4 : 0, datum);
  }
  // Monumental cardinal letters standing on the ring.
  const card: [string, number][] = [['N', 0], ['E', 90], ['S', 180], ['W', 270]];
  for (const [ch, deg] of card) {
    const a = deg * DEG;
    const x = Math.sin(a) * 0.98, z = -Math.cos(a) * 0.98;
    gb.add(ch, String(deg / 90 + 1), x, 0.24, z, 0.25, 1, 1, datum);
    lb.add(Math.sin(a) * 0.86, 0, -Math.cos(a) * 0.86, Math.sin(a) * 0.9, 0.3, -Math.cos(a) * 0.9, 0.44, 0.6, datum);
  }
  for (let d = 30; d < 360; d += 30) {
    if (d % 90 === 0) continue;
    const a = d * DEG;
    const x = Math.sin(a) * 1.08, z = -Math.cos(a) * 1.08;
    gb.string(String(d).padStart(3, '0'), 'KM', x, 0.015, z, Math.cos(a), 0, Math.sin(a), 0.04, 0.036, 0.52, 0.1, datum);
  }
  let maxR = 1.26;
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (!cValid(t, cutoff)) continue;
    const rank = t.fareRank ?? 0.3;
    const kmRank = rankOf(t.km as number);
    const accent = rank > 0.92 ? 1 : 0.16;
    const dir = rayDir(t);
    const len = 0.3 + 0.64 * kmRank;
    const tip: Vec3 = [dir[0] * len, dir[1] * len + 0.02, dir[2] * len];
    lb.add(0, 0.01, 0, tip[0], tip[1], tip[2], 0.26 + 0.34 * rank, accent, t.t0);
    // Vertical drop line from each ray tip to the floor reads the ray height from any angle.
    lb.add(tip[0], tip[1], tip[2], tip[0] * 0.98, 0.012, tip[2] * 0.98, 0.14 + 0.12 * rank, accent * 0.4, t.t0);
    pb.add(tip[0], tip[1], tip[2], 0.92 + 0.3 * rank, accent, t.t0);
    // Tiny bearing number sits mid-ray, with the km alternative on beats.
    const bearing = Math.round(t.bearing as number) % 360;
    const primary = String(bearing).padStart(3, '0');
    const alt = String(Math.min(999, Math.round(t.km as number))).padStart(3, '0');
    const f = 0.72 + 0.08 * kmRank;
    const size = 0.032 + 0.016 * kmRank;
    gb.string(primary, alt, dir[0] * len * f, dir[1] * len * f + 0.02, dir[2] * len * f, 1, 0, 0, size * 0.9, size, 0.56 + 0.38 * rank, accent, t.t0);
    // A small arrowhead at the ray tip.
    const [u, v] = basisFromDir(vNorm(dir));
    const tx = tip[0], ty = tip[1], tz = tip[2];
    for (const s of [-1, 1]) {
      const ex = tx - dir[0] * 0.06 + (u[0] * s * 0.5 + v[0] * 0.4) * 0.05;
      const ey = ty - dir[1] * 0.06 + (u[1] * s * 0.5 + v[1] * 0.4) * 0.05;
      const ez = tz - dir[2] * 0.06 + (u[2] * s * 0.5 + v[2] * 0.4) * 0.05;
      lb.add(tx, ty, tz, ex, ey, ez, 0.42, accent, t.t0);
    }
    maxR = Math.max(maxR, len + 0.1);
    hits.push({ key: i, t: t.t0, a: [0, 0, 0], b: tip, tripIndex: i, ray: true });
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-maxR, -0.2, -maxR], max: [maxR, Math.max(1.08, maxR), maxR] },
    camera: { azimuthDeg: 24, polarDeg: 48, distanceMul: 1.9 }, aggregate: false, hits,
  };
};

/**
 * COMPASS 8 · POLARIS — an armillary sphere of type: hour numerals orbit tilted rings, each
 * ride writes its tiny km numeral on the meridian where its bearing meets its hour height.
 */
const compassPolaris: Builder = (trips, cutoff, seed) => {
  const { tMin } = timeSpan(trips);
  const rankOf = kmRanker(trips, cutoff);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0x901a) >>> 0);
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  const R = 0.8;
  // Tilted armillary rings: equator, two meridians and a slanted ecliptic.
  const ringPlane = (normal: Vec3, r: number, bright: number, yOff = 0): void => {
    const [u, v] = basisFromDir(vNorm(normal));
    let px = 0, py = 0, pz = 0;
    for (let s = 0; s <= 56; s++) {
      const a = (s / 56) * TAU;
      const x = (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * r;
      const y = (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * r + yOff;
      const z = (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * r;
      if (s > 0) lb.add(px, py, pz, x, y, z, bright, 0.08, datum);
      px = x; py = y; pz = z;
    }
  };
  ringPlane([0, 1, 0], R, 0.26);
  ringPlane([1, 0, 0], R, 0.2);
  ringPlane([0, 0, 1], R, 0.2);
  ringPlane([0.55, 0.8, 0.2], R * 0.9, 0.16);
  ringPlane([0, 1, 0], R * 0.56, 0.12);
  ringPlane([1, 0, 0], R * 0.56, 0.1);
  // Vertical axis.
  lb.add(0, -0.92, 0, 0, 0.96, 0, 0.3, 0.12, datum);
  // Hour numerals around the equator ring.
  for (let h = 0; h < 24; h++) {
    const a = (h / 24) * TAU;
    const x = Math.sin(a) * (R + 0.075), z = Math.cos(a) * (R + 0.075);
    const major = h % 6 === 0;
    gb.string(String(h).padStart(2, '0'), '', x, 0.02, z, Math.cos(a), 0, -Math.sin(a), 0.033, major ? 0.045 : 0.034, major ? 0.7 : 0.42, major ? 0.24 : 0, datum);
    lb.add(Math.sin(a) * (R - 0.02), 0, Math.cos(a) * (R - 0.02), Math.sin(a) * (R + 0.05), 0, Math.cos(a) * (R + 0.05), major ? 0.3 : 0.14, 0, datum);
  }
  // Each ride: a point inside the sphere from bearing/hour/km, connected out to the shell.
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (!cValid(t, cutoff)) continue;
    const rank = t.fareRank ?? 0.3;
    const kmRank = rankOf(t.km as number);
    const accent = rank > 0.92 ? 1 : 0.16;
    const b = (t.bearing as number) * DEG;
    const hour = ((Number.isFinite(t.hour) ? t.hour : 0) % 24 + 24) % 24;
    const ph = Math.sin(((hour - 6) / 24) * TAU) * 0.72;
    const cp = Math.sqrt(Math.max(0.05, 1 - ph * ph));
    const dir: Vec3 = [Math.sin(b) * cp, ph, Math.cos(b) * cp];
    const inner = 0.12 + 0.4 * kmRank;
    const p0: Vec3 = [dir[0] * inner, dir[1] * inner + 0.02, dir[2] * inner];
    const p1: Vec3 = [dir[0] * R, dir[1] * R, dir[2] * R];
    lb.add(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.22 + 0.24 * rank, accent, t.t0);
    pb.add(p1[0], p1[1], p1[2], 0.8 + 0.22 * rank, accent, t.t0);
    const primary = numStr(Math.max(0, t.km as number));
    const alt = String(Math.round(hour)).padStart(2, '0');
    const size = 0.028 + 0.018 * kmRank;
    // Tangent along the local latitude ring keeps the numerals readable on the sphere.
    const tx = Math.cos(b), tz = -Math.sin(b);
    gb.string(primary, alt, p0[0] * 1.5, p0[1] * 1.5 + 0.02, p0[2] * 1.5, tx, 0, tz, size * 0.92, size, 0.58 + 0.32 * rank, accent, t.t0);
    // Meridian arc from the point outward to the shell.
    const tip: Vec3 = vAdd(p0, vMul(dir, R - inner));
    if (i % 3 === 0) {
      const steps = 5;
      for (let s = 1; s <= steps; s++) {
        const f = s / steps;
        const x = p0[0] + (p1[0] - p0[0]) * f, y = p0[1] + (p1[1] - p0[1]) * f, z = p0[2] + (p1[2] - p0[2]) * f;
        pb.add(x, y, z, 0.36 + 0.25 * f, accent * 0.5, t.t0);
      }
    }
    hits.push({ key: i, t: t.t0, a: [0, 0, 0], b: tip, tripIndex: i, ray: true });
  }
  // Central star.
  seedHead(lb, pb, 0, 0.02, 0, 0.075, 16, 0.72, 0.42, datum, rng, false);
  pb.add(0, 0.02, 0, 1, 1, datum);
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.02, -1.0, -1.02], max: [1.02, 1.02, 1.02] },
    camera: { azimuthDeg: 28, polarDeg: 56, distanceMul: 1.86 }, aggregate: false, hits,
  };
};

/**
 * CLOCK 7 · PHENOLOGY — a 7×24 flowering calendar bed: every occupied hour becomes a small
 * typographic bloom (petals around a tiny km numeral); empty cells keep the grid legible.
 */
const clockLedger: Builder = (trips, cutoff, seed) => {
  const g = clockGrid(trips, cutoff);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0x9e0) >>> 0);
  const gx = (h: number): number => -0.84 + (h / 23) * 1.7;
  const gz = (d: number): number => -0.58 + (d / 6) * 1.16;
  // Raised tray frame with row and column rules.
  for (let d = 0; d < 7; d++) lb.add(-0.94, 0.012, gz(d), 0.94, 0.012, gz(d), d === 0 || d === 6 ? 0.8 : 0.48, 0.1, g.datum);
  for (let h = 0; h < 24; h++) lb.add(gx(h), 0.012, -0.66, gx(h), 0.012, 0.64, h % 6 === 0 ? 0.68 : 0.36, 0.08, g.datum);
  lb.add(-0.96, 0.74, -0.66, 0.96, 0.74, -0.66, 0.22, 0.04, g.datum);
  lb.add(-0.96, 0.74, 0.64, 0.96, 0.74, 0.64, 0.22, 0.04, g.datum);
  lb.add(-0.96, 0.74, -0.66, -0.96, 0.012, -0.66, 0.18, 0.04, g.datum);
  const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  for (let d = 0; d < 7; d++) {
    gb.string(days[d], '', -1.04, 0.045, gz(d), 1, 0, 0, 0.046, 0.044, 0.86, 0.2, g.datum);
    for (let h = 0; h < 24; h++) {
      const cell = d * 24 + h;
      const val = g.vals[cell];
      const x = gx(h), z = gz(d);
      if (val <= 0) {
        // Empty hour: a small bud mark keeps the 7 by 24 calendar bed readable.
        pb.add(x, 0.02, z, 0.85, 0.14, g.datum);
        for (let s = 0; s < 5; s++) {
          const a = (s / 5) * TAU + cell;
          lb.add(x, 0.018, z, x + Math.cos(a) * 0.06, 0.036, z + Math.sin(a) * 0.06, 0.68, 0.08, g.datum);
          lb.add(x + Math.cos(a) * 0.06, 0.036, z + Math.sin(a) * 0.06, x + Math.cos(a) * 0.085, 0.04, z + Math.sin(a) * 0.085, 0.46, 0.06, g.datum);
        }
        continue;
      }
      const norm = Math.sqrt(val / g.max);
      const y = 0.09 + 0.5 * norm;
      const accent = cell === g.topCell ? 1 : 0.22;
      // Flower head: a ring of slender petals in the horizontal plane around a digit cluster.
      const petals = 6 + Math.round(norm * 3);
      const pr = 0.045 + 0.055 * norm;
      for (let s = 0; s < petals; s++) {
        const a = (s / petals) * TAU + cell * 0.7 + seed;
        const tipx = x + Math.cos(a) * pr, tipz = z + Math.sin(a) * pr;
        const midx = x + Math.cos(a) * pr * 0.5, midz = z + Math.sin(a) * pr * 0.5;
        lb.add(x, y - 0.02, z, midx, y + 0.01, midz, 0.32 + 0.26 * norm, accent * 0.5, g.datum);
        lb.add(midx, y + 0.01, midz, tipx, y + 0.025, tipz, 0.42 + 0.26 * norm, accent, g.datum);
        pb.add(tipx, y + 0.025, tipz, 0.56 + 0.24 * norm, accent, g.datum);
      }
      // Stem and two leaves lift the bloom off the tray.
      lb.add(x, 0.015, z, x, y - 0.02, z, 0.24 + 0.22 * norm, 0.12, g.datum);
      gb.string(numStr(val), String(g.counts[cell]), x, y + 0.04, z, 1, 0, 0, 0.034 + 0.02 * norm, 0.04 + 0.028 * norm, 0.78 + 0.22 * norm, accent, g.datum);
      pb.add(x, y + 0.04, z, 0.8 + 0.2 * norm, accent, g.datum);
      const ti = g.topTrip[cell];
      if (ti >= 0) hits.push({ key: cell, t: g.datum, a: [x, y + 0.04, z], tripIndex: ti });
    }
  }
  for (let h = 0; h < 24; h += 2) gb.string(String(h).padStart(2, '0'), '', gx(h), 0.02, 0.76, 1, 0, 0, 0.042, 0.04, 0.72, 0.12, g.datum);
  // A few loose petals between the rows.
  for (let k = 0; k < 26; k++) {
    const x = (rng() * 2 - 1) * 0.9, z = (rng() * 2 - 1) * 0.62, y = 0.12 + 0.3 * rng();
    const a = rng() * TAU, l = 0.025 + 0.02 * rng();
    lb.add(x, y, z, x + Math.cos(a) * l, y + 0.008, z + Math.sin(a) * l, 0.24, 0.1, g.datum);
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.12, -0.04, -0.7], max: [1.0, 0.86, 0.8] },
    camera: { azimuthDeg: 18, polarDeg: 46, distanceMul: 1.9 }, aggregate: true, hits,
  };
};

/**
 * CLOCK 8 · CHRONOBLOOM — a double-helix clock tower: 24 hour numerals climb a spiral stair,
 * weekday values wind between the two rails as small typographic buds.
 */
const clockWork: Builder = (trips, cutoff, seed) => {
  const g = clockGrid(trips, cutoff);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const turns = 2;
  const yAt = (h: number): number => -0.58 + 1.2 * (h / 24);
  const angAt = (h: number, phase = 0): number => (h / 24) * TAU * turns + phase + 0.35;
  const radAt = (h: number): number => 0.54 + 0.04 * Math.sin((h / 24) * Math.PI * 2);
  // Central mast and two helical rails.
  lb.add(0, -0.7, 0, 0, 0.82, 0, 0.28, 0.08, g.datum);
  for (const phase of [0, Math.PI]) {
    let px = 0, py = 0, pz = 0;
    for (let s = 0; s <= 72; s++) {
      const h = (s / 72) * 24;
      const a = angAt(h, phase), r = radAt(h) + 0.06;
      const x = Math.cos(a) * r, y = yAt(h), z = Math.sin(a) * r;
      if (s > 0) lb.add(px, py, pz, x, y, z, 0.34 + 0.08 * phase / Math.PI, 0.1, g.datum);
      px = x; py = y; pz = z;
    }
  }
  // 24 hour numerals standing on the stair, with spokes back to the mast.
  for (let h = 0; h < 24; h++) {
    const a = angAt(h), r = radAt(h);
    const x = Math.cos(a) * r, y = yAt(h), z = Math.sin(a) * r;
    lb.add(0, y, 0, x, y, z, 0.28, 0.08, g.datum);
    pb.add(x, y, z, 0.7, 0.16, g.datum);
    const tx = -Math.sin(a), tz = Math.cos(a);
    gb.string(String(h).padStart(2, '0'), '', x * 1.12, y + 0.025, z * 1.12, tx, 0, tz, 0.064, 0.062 + (h % 6 === 0 ? 0.022 : 0), h % 6 === 0 ? 0.92 : 0.68, h % 6 === 0 ? 0.34 : 0.06, g.datum);
  }
  // Weekday data nests between the rails: smaller numerals, tighter to the mast.
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const cell = d * 24 + h;
      const val = g.vals[cell];
      if (val <= 0) continue;
      const norm = Math.sqrt(val / g.max);
      const a = angAt(h, 0.4 + d * 0.15);
      const r = 0.16 + d * 0.062 + 0.06 * norm;
      const y = yAt(h) + (d - 3) * 0.014;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const accent = cell === g.topCell ? 1 : 0.2;
      const tx = -Math.sin(a), tz = Math.cos(a);
      gb.string(numStr(val), String(g.counts[cell]), x, y, z, tx, 0, tz, 0.034 + 0.014 * norm, 0.036 + 0.022 * norm, 0.68 + 0.32 * norm, accent, g.datum);
      // Four tiny bud petals around the value.
      for (let s = 0; s < 4; s++) {
        const aa = (s / 4) * TAU + d;
        lb.add(x, y, z, x + Math.cos(aa) * 0.04, y + 0.022, z + Math.sin(aa) * 0.04, 0.34 + 0.2 * norm, accent * 0.5, g.datum);
      }
      lb.add(x, y - 0.05, z, x * 0.45, y - 0.05, z * 0.45, 0.18 + 0.12 * norm, 0.08, g.datum);
      pb.add(x, y, z, 0.76 + 0.18 * norm, accent, g.datum);
      const ti = g.topTrip[cell];
      if (ti >= 0) hits.push({ key: cell, t: g.datum, a: [x, y, z], tripIndex: ti });
    }
  }
  pb.add(0, 0.84, 0, 0.95, 0.42, g.datum);
  seedHead(lb, pb, 0, 0.85, 0, 0.085, 16, 0.62, 0.38, g.datum, mulberry32((seed ^ 0xc10c) >>> 0), false);
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-0.8, -0.76, -0.8], max: [0.8, 0.96, 0.8] },
    camera: { azimuthDeg: 26, polarDeg: 62, distanceMul: 1.86 }, aggregate: true, hits,
  };
};

/**
 * ODO 7 · RINGCOUNT — cumulative distance winds up a wide 3D spiral stair; every step writes
 * its running total in small numerals, the next ride's km swapped in on beats.
 */
const odometerType: Builder = (trips, cutoff, seed) => {
  const s = odoSeries(trips, cutoff);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  // Ground rings and central mast anchor the spiral.
  for (let r = 0; r < 2; r++) growthRing(lb, 0, 0.01, 0, 0.22 + r * 0.66, 0.04, mulberry32((seed + 7 + r) >>> 0), r === 0 ? 0.3 : 0.16, 0.06, s.datum, 48);
  lb.add(0, -0.54, 0, 0, 0.84, 0, 0.2, 0.06, s.datum);
  const n = s.pts.length;
  const samples = Math.max(1, Math.min(72, n));
  const spiral: Vec3[] = [];
  for (let k = 0; k < samples; k++) {
    const idx = n > 1 ? Math.round((k / (samples - 1)) * (n - 1)) : 0;
    const p = s.pts[Math.min(n - 1, idx)];
    if (!p) continue;
    const f = samples > 1 ? k / (samples - 1) : 0;
    const a = f * TAU * 2.15 + 0.5;
    const rad = 0.2 + 0.7 * f;
    const y = -0.5 + 1.0 * f;
    const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    const accent = p.tripIndex === s.longest ? 1 : p.rank > 0.86 ? 0.5 : 0.14;
    spiral.push([x, y, z]);
    const prev = spiral[spiral.length - 2];
    if (prev) lb.add(prev[0], prev[1], prev[2], x, y, z, 0.38, accent, p.t);
    // Spoke to the mast and a small vertical tick.
    lb.add(0, y, 0, x * 0.92, y, z * 0.92, 0.16 + 0.12 * f, accent * 0.4, p.t);
    lb.add(x, y, z, x, y + 0.07 + 0.05 * f, z, 0.24 + 0.14 * f, accent, p.t);
    const tx = -Math.sin(a), tz = Math.cos(a);
    const size = 0.034 + 0.022 * f;
    const total = String(Math.max(0, Math.round(p.cum)));
    const ride = numStr(Math.max(0, p.km));
    gb.string(total, ride, x, y + 0.085 + 0.04 * f, z, tx, 0, tz, size * 0.88, size, 0.56 + 0.38 * f, accent, p.t);
    pb.add(x, y + 0.085 + 0.04 * f, z, 0.78 + 0.2 * f, accent, p.t);
    hits.push({ key: p.tripIndex, t: p.t, a: [0, y, 0], b: [x, y, z], tripIndex: p.tripIndex });
  }
  // The current total blooms at the top of the stair.
  const top = spiral[spiral.length - 1] ?? [0, 0.5, 0];
  bloom(lb, pb, top[0], top[1] + 0.16, top[2], [0.15, 1, 0.1], 0.11, 7, 2, 0.72, 0.5, s.datum, seed, 0.22, true);
  gb.string(String(Math.max(0, Math.round(s.total))), 'KM', top[0], top[1] + 0.31, top[2], 1, 0, 0, 0.045, 0.06, 0.85, 0.4, s.datum);
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.0, -0.62, -1.0], max: [1.0, 1.02, 1.0] },
    camera: { azimuthDeg: 24, polarDeg: 52, distanceMul: 1.88 }, aggregate: false, hits,
  };
};

/**
 * ODO 8 · HERBARIUM — a three-dimensional hanging specimen rotunda: tags hang from two circular
 * wire rings at different radii and heights, all the way around the axis. Each tag stacks its
 * hour over its fare and km, inside a pointed outline, with a tiny pressed flower underneath.
 */
const odoScroll: Builder = (trips, cutoff, seed) => {
  const s = odoSeries(trips, cutoff);
  const gb = new GlyphBuilder();
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const rng = mulberry32((seed ^ 0x4e2b) >>> 0);
  // Circular wire rings and central mast.
  const ringGeo: [number, number][] = [[0.82, 0.62], [0.52, 0.72], [0.26, 0.78]];
  for (const [R, y] of ringGeo) {
    let px = 0, pz = 0;
    for (let q = 0; q <= 56; q++) {
      const a = (q / 56) * TAU;
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      if (q > 0) lb.add(px, y, pz, x, y, z, 0.68, 0.14, s.datum);
      px = x; pz = z;
    }
    for (let q = 0; q < 8; q++) {
      const a = (q / 8) * TAU;
      if (R === 0.82) lb.add(0, y, 0, Math.cos(a) * R, y, Math.sin(a) * R, 0.24, 0.06, s.datum);
    }
  }
  lb.add(0, -0.52, 0, 0, 0.86, 0, 0.3, 0.08, s.datum);
  // Central dried stalk with a seed head crowning the rotunda.
  const mast = stemPoints([0, -0.56, 0], [0.02, 0.7, 0], 0.05, 0.03, seed, 8);
  polyline(lb, mast, 0.38, 0.24, 0.12, s.datum);
  seedHead(lb, pb, 0.02, 0.78, 0, 0.09, 18, 0.6, 0.4, s.datum, mulberry32((seed ^ 0x4e2c) >>> 0), false);
  for (let q = 0; q < 5; q++) {
    const a = q * 1.5 + seed * 0.1;
    const at = mast[Math.min(mast.length - 1, 2 + q)];
    leafOn(lb, at, vNorm([Math.cos(a), 0.35, Math.sin(a)]), vNorm([-Math.sin(a) * 0.3, 0.3, Math.cos(a) * 0.3 + 0.1]), 0.16, 0.05, 0.1, 0.34, 0.12, s.datum, 1, 5);
  }
  const inc = trips.map((t, i) => ({ t, i })).filter((x) => x.t.t0 <= cutoff && (x.t.km ?? 0) > 0).sort((a, b) => a.t.t0 - b.t.t0);
  const stride = Math.max(1, Math.ceil(inc.length / 48));
  const chosen = inc.filter((_, k) => k % stride === 0);
  const n = Math.max(1, chosen.length);
  chosen.forEach(({ t, i }, k) => {
    const ring = k % 2;
    const R = ring === 0 ? 0.78 : 0.48;
    const theta = (k / n) * TAU + seed * 0.2 + ring * 0.2;
    const x = Math.cos(theta) * R, z = Math.sin(theta) * R;
    const tx = -Math.sin(theta), tz = Math.cos(theta);
    const topY = ring === 0 ? 0.62 : 0.72;
    const rank = t.fareRank ?? 0.3;
    const accent = rank > 0.86 ? 0.9 : 0.16;
    const tagTop = topY - 0.04 - 0.05 * rng() - 0.04 * rank;
    const size = 0.036 + 0.012 * rank;
    const primary = hourText(t);
    const alt = t.fare !== null ? numStr(t.fare) : numStr(t.km ?? 0);
    const fareText = t.fare !== null ? numStr(t.fare) : numStr(t.km ?? 0);
    const distText = t.km !== null ? numStr(t.km) : '--';
    // Thread from the wire ring to the top of the tag.
    lb.add(x, topY, z, x, tagTop, z, 0.52 + 0.14 * rank, accent * 0.5, t.t0);
    pb.add(x, tagTop, z, 0.7, accent * 0.5, t.t0);
    // Hour block, then fare/km block, hanging down the tag.
    gb.column(primary, alt, x, tagTop - 0.035, z, size * 0.88, size, 0.92 + 0.08 * rank, accent, t.t0);
    const fareY = tagTop - 0.035 - size * 0.88 * 4.1;
    gb.column(fareText, distText, x, fareY, z, size * 0.7, size * 0.72, 0.78 + 0.2 * rank, accent * 0.9, t.t0);
    // Pointed tag outline in the local tangent-vertical plane.
    const yTopBox = tagTop + 0.03, yBotBox = fareY - size * 0.72 * 2.5;
    const hw = 0.04 + 0.012 * rank;
    lb.add(x + tx * -hw, yTopBox, z + tz * -hw, x + tx * -hw, yBotBox, z + tz * -hw, 0.56, 0.12, t.t0);
    lb.add(x + tx * hw, yTopBox, z + tz * hw, x + tx * hw, yBotBox, z + tz * hw, 0.56, 0.12, t.t0);
    lb.add(x + tx * -hw, yTopBox, z + tz * -hw, x + tx * hw, yTopBox, z + tz * hw, 0.56, 0.12, t.t0);
    lb.add(x + tx * -hw * 0.7, yBotBox, z + tz * -hw * 0.7, x, yBotBox - 0.03, z, 0.3, 0.08, t.t0);
    lb.add(x + tx * hw * 0.7, yBotBox, z + tz * hw * 0.7, x, yBotBox - 0.03, z, 0.3, 0.08, t.t0);
    // A tiny pressed five-petal flower below the tag.
    const fy = yBotBox - 0.075;
    for (let q = 0; q < 5; q++) {
      const a = (q / 5) * TAU + k * 0.4;
      const ex = x + tx * Math.cos(a) * 0.034, ey = fy + Math.sin(a) * 0.034;
      lb.add(x, fy, z, ex, ey, z + tz * Math.cos(a) * 0.034, 0.62 + 0.2 * rank, accent, t.t0);
    }
    pb.add(x, fy, z, 0.78 + 0.2 * rank, accent, t.t0);
    // Small radial tie from the ring above.
    lb.add(Math.cos(theta) * (R - 0.04), topY, Math.sin(theta) * (R - 0.04), x, topY, z, 0.2, 0.04, t.t0);
    hits.push({ key: i, t: t.t0, a: [x, topY, z], b: [x, fy, z], tripIndex: i });
  });
  // Fine empty threads and single petals hanging around the rings fill any gaps in depth.
  for (let k = 0; k < 24; k++) {
    const ring = k % 3;
    const R = ring === 0 ? 0.68 : ring === 1 ? 0.38 : 0.9;
    const topY = ring === 2 ? 0.56 : 0.66;
    const a = (k / 24) * TAU * 1.0 + seed * 0.07;
    const x = Math.cos(a) * R, z = Math.sin(a) * R;
    const len = 0.16 + 0.26 * rng();
    lb.add(x, topY, z, x, topY - len, z, 0.2, 0.05, s.datum);
    pb.add(x, topY - len, z, 0.4, 0.1, s.datum);
    const fy = topY - len - 0.04;
    const tx = -Math.sin(a), tz = Math.cos(a);
    for (let q = 0; q < 4; q++) {
      const aa = (q / 4) * TAU + k;
      lb.add(x, fy, z, x + tx * Math.cos(aa) * 0.026, fy + Math.sin(aa) * 0.026, z + tz * Math.cos(aa) * 0.026, 0.22, 0.06, s.datum);
    }
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-0.96, -0.56, -0.96], max: [0.96, 0.9, 0.96] },
    camera: { azimuthDeg: 24, polarDeg: 56, distanceMul: 1.92 }, aggregate: false, hits,
  };
};


/**
 * PARTICLE OCEAN (Phase 1G): one TRIPFIELD bloom() flower per ride, laid out with art-direction
 * rules so any dataset (including a single corridor) fills the 3D volume:
 *  - x/z start from pickup geography, blended with a golden-angle disc when the geography is
 *    collapsed to a line (corridor data), so it never stacks into a column;
 *  - minimum-distance relaxation (>= 0.17 world units) pushes flower centres apart;
 *  - height from km + hour; petal count/layers from hour + fare; size from km; accent from fare;
 *  - point glyphs and sparse symbols cluster around every flower AND dust fills the full box
 *    (including edges/corners) so nothing sits on an empty edge.
 */
function particleOcean(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const pb = new PointBuilder();
  const lb = new LineBuilder();
  const gb = new GlyphBuilder();
  const rng = mulberry32((Math.trunc(seed) >>> 0) ^ 0x9e3779b9);
  const pool = poolOf(trips, cutoff);
  const hits: Hit[] = [];
  const DATUM = -8.64e15;
  const chars = ['*', '+', 'X', '0', '1', ':', '='];
  const TAU = Math.PI * 2;
  const clampN = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  const norm = (v: number, lo: number, hi: number): number => (hi > lo ? (v - lo) / (hi - lo) : 0.5);
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const t of pool) {
    if (t.lat0 === null || t.lng0 === null) continue;
    minLat = Math.min(minLat, t.lat0); maxLat = Math.max(maxLat, t.lat0);
    minLng = Math.min(minLng, t.lng0); maxLng = Math.max(maxLng, t.lng0);
  }
  const lngSpan = Number.isFinite(minLng) ? maxLng - minLng : 0;
  const latSpan = Number.isFinite(minLat) ? maxLat - minLat : 0;
  const hasGeo = (lngSpan > 1e-6) || (latSpan > 1e-6);
  // corridor data (one axis collapsed) gets a stronger structured golden-angle fill
  const aspect = lngSpan > 1e-9 && latSpan > 1e-9 ? Math.min(lngSpan, latSpan) / Math.max(lngSpan, latSpan) : 0;
  const structBlend = aspect < 0.25 ? 0.72 : 0.34;
  const MAXF = 160;
  const count = pool.length > 0 ? Math.min(MAXF, pool.length) : 0;
  const pos: V3[] = [];
  for (let i = 0; i < count; i++) {
    const ti = pool.length > MAXF ? Math.floor((i + 0.5) * pool.length / MAXF) : i;
    const trip = pool[Math.min(pool.length - 1, ti)];
    const km = trip.km !== null ? trip.km : 6;
    const kmN = clampN(km / 20, 0, 1);
    // golden-angle disc fill (staggered radius so points spread through the whole plane)
    const ga = Math.PI * (3 - Math.sqrt(5));
    const rr = 0.16 + Math.sqrt((i + 0.5) / Math.max(1, count)) * 0.70;
    const th = i * ga + rng() * 0.25;
    const sx = Math.cos(th) * rr, sz = Math.sin(th) * rr;
    let x: number, z: number;
    if (hasGeo && trip.lat0 !== null && trip.lng0 !== null) {
      const gx = (norm(trip.lng0, minLng, maxLng) - 0.5) * 1.5 + (rng() - 0.5) * 0.08;
      const gz = (0.5 - norm(trip.lat0, minLat, maxLat)) * 1.5 + (rng() - 0.5) * 0.08;
      x = gx * (1 - structBlend) + sx * structBlend;
      z = gz * (1 - structBlend) + sz * structBlend;
    } else { x = sx; z = sz; }
    const y = -0.55 + kmN * 0.95 + (trip.hour / 24 - 0.5) * 0.18;
    pos.push([clampN(x, -0.86, 0.86), clampN(y, -0.78, 0.7), clampN(z, -0.86, 0.86)]);
  }
  // minimum-distance relaxation in 3D so flowers never bunch into a column/clump
  const MIN_D = 0.17;
  for (let it = 0; it < 16; it++) {
    for (let a = 0; a < pos.length; a++) {
      for (let b = a + 1; b < pos.length; b++) {
        const A = pos[a], B = pos[b];
        let dx = B[0] - A[0], dy = (B[1] - A[1]) * 0.8, dz = B[2] - A[2];
        let d = Math.hypot(dx, dy, dz);
        if (d < 1e-5) { dx = (rng() - 0.5) * 0.01; dz = (rng() - 0.5) * 0.01; d = Math.hypot(dx, dz); }
        if (d < MIN_D) {
          const push = (MIN_D - d) * 0.5 / d;
          A[0] -= dx * push; A[1] -= dy * push * 0.8; A[2] -= dz * push;
          B[0] += dx * push; B[1] += dy * push * 0.8; B[2] += dz * push;
        }
      }
    }
    for (const p of pos) {
      p[0] = clampN(p[0], -0.86, 0.86); p[1] = clampN(p[1], -0.78, 0.7); p[2] = clampN(p[2], -0.86, 0.86);
    }
  }
  // flowers: original TRIPFIELD bloom() language, one per ride
  for (let i = 0; i < count; i++) {
    const ti = pool.length > MAXF ? Math.floor((i + 0.5) * pool.length / MAXF) : i;
    const trip = pool[Math.min(pool.length - 1, ti)];
    const t = trip.t0;
    const km = trip.km !== null ? trip.km : 6;
    const kmN = clampN(km / 20, 0, 1);
    const [x, y, z] = pos[i];
    const size = 0.055 + 0.07 * kmN;
    const petals = clampN(5 + (trip.hour % 4) + (trip.fareRank !== null && trip.fareRank > 0.68 ? 1 : 0), 5, 9);
    const layers = km > 16 ? 3 : 2;
    const accent = trip.fareRank !== null ? 0.2 + 0.65 * clampN(trip.fareRank, 0, 1) : 0.3 + rng() * 0.4;
    const normal: V3 = [x * 0.4 + (rng() - 0.5) * 0.5, 0.85 + rng() * 0.2, z * 0.4 + (rng() - 0.5) * 0.5];
    const nl = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    normal[0] /= nl; normal[1] /= nl; normal[2] /= nl;
    bloom(lb, pb, x, y, z, normal, size, petals, layers, 0.82 + rng() * 0.16, accent, t, rng() * TAU, 0.22 + rng() * 0.16, true);
    lb.add(x, y - size * 0.35, z, x, y, z, 0.42, accent * 0.8, t);
    hits.push({ key: i, t, a: [x, y, z], tripIndex: trips.indexOf(trip), text: trip.city ?? undefined });
    // local cloud of mixed particles around each flower, sized to fill the gap to its neighbour
    for (let j = 0; j < 5; j++) {
      const a = rng() * TAU, ph = Math.acos(2 * rng() - 1), rr2 = 0.08 + rng() * 0.16;
      pb.add(clampN(x + Math.sin(ph) * Math.cos(a) * rr2, -0.92, 0.92), clampN(y + Math.cos(ph) * rr2, -0.86, 0.86),
        clampN(z + Math.sin(ph) * Math.sin(a) * rr2, -0.92, 0.92), 0.32 + rng() * 0.5, rng(), t);
    }
  }
  // sparse symbols anchored to flowers
  const glyphCount = Math.max(24, count);
  for (let i = 0; i < glyphCount; i++) {
    const base = pos.length > 0 ? pos[i % pos.length] : [0, 0, 0] as V3;
    const ch = chars[Math.floor(rng() * chars.length)];
    const alt = chars[(chars.indexOf(ch) + 1 + Math.floor(rng() * 3)) % chars.length];
    const tt = pool.length > 0 ? pool[i % pool.length].t0 : DATUM;
    gb.add(ch, alt, clampN(base[0] + (rng() - 0.5) * 0.14, -0.9, 0.9), clampN(base[1] + 0.04 + (rng() - 0.5) * 0.12, -0.84, 0.84),
      clampN(base[2] + (rng() - 0.5) * 0.14, -0.9, 0.9), 0.038 + rng() * 0.03, 0.6 + rng() * 0.3, 0.5 + rng() * 0.35, tt);
  }
  // full-volume dust: jittered 3D grid so corners and edges are populated evenly
  const cells = 6;
  for (let gx = 0; gx < cells; gx++) for (let gy = 0; gy < 4; gy++) for (let gz = 0; gz < cells; gz++) {
    if (rng() < 0.25) continue;
    const x = -0.92 + ((gx + 0.15 + rng() * 0.7) / cells) * 1.84;
    const y = -0.86 + ((gy + 0.15 + rng() * 0.7) / 4) * 1.72;
    const z = -0.92 + ((gz + 0.15 + rng() * 0.7) / cells) * 1.84;
    const trip = pool.length > 0 ? pool[Math.floor(rng() * pool.length)] : undefined;
    pb.add(x, y, z, 0.14 + rng() * 0.38, rng(), trip ? trip.t0 : DATUM);
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-0.96, -0.88, -0.96], max: [0.96, 0.88, 0.96] },
    camera: { azimuthDeg: 12, polarDeg: 68, distanceMul: 1.95 }, aggregate: false, hits,
  };
}

/* ------------------------------------------------------------------ */
/* Phase 1F — new native-3D art types (geometric flora / sci-fi)       */
/* ------------------------------------------------------------------ */

type V3 = [number, number, number];

function poolOf(trips: Trip[], cutoff: number): Trip[] {
  const src = trips.filter((t) => t.t0 <= cutoff);
  return src.length > 0 ? src : trips;
}
function makeRng(seed: number, salt: number): () => number {
  return mulberry32(((Math.trunc(seed) >>> 0) ^ salt) >>> 0);
}

/**
 * CHANDELIER (ROOTS, roads): a suspended 3D mobile — three tilted rings hung from a central apex,
 * with TRIPFIELD bloom() flowers dangling on stems beneath the rings. One bloom per ride; hang
 * length and petal count from distance/hour/fare; orbitable native geometry with a clear
 * silhouette and negative space inside. Replaces TRELLIS.
 */
function bloomChandelier(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const pb = new PointBuilder(); const lb = new LineBuilder();
  const rng = makeRng(seed, 0x3ad192c7);
  const pool = poolOf(trips, cutoff);
  const hits: Hit[] = [];
  const t0 = pool.length > 0 ? pool[0].t0 : 0;
  const TAU = Math.PI * 2;
  const tiers = [
    { y: 0.56, r: 0.60, tilt: 0.05 },
    { y: 0.28, r: 0.44, tilt: -0.05 },
    { y: 0.02, r: 0.28, tilt: 0.04 },
  ];
  const apex: V3 = [0, 0.86, 0];
  // suspension cables from apex to each ring's front/back leaves + centre hub
  for (let ti = 0; ti < tiers.length; ti++) {
    const tr = tiers[ti];
    for (const a of [0.5, 2.6, 4.7]) {
      const px = Math.cos(a + ti * 0.4) * tr.r, pz = Math.sin(a + ti * 0.4) * tr.r;
      lb.add(apex[0], apex[1], apex[2], px, tr.y + Math.sin(a * 2) * tr.tilt, pz, 0.32, 0.12, t0);
    }
    // hub cable
    lb.add(0, apex[1], 0, 0, tr.y, 0, 0.42, 0.2, t0);
    // double ring line (tilted)
    for (const rr of [tr.r, tr.r + 0.007]) {
      const segs = 56;
      for (let i = 1; i <= segs; i++) {
        const a0 = ((i - 1) / segs) * TAU, a1 = (i / segs) * TAU;
        lb.add(Math.cos(a0) * rr, tr.y + Math.sin(a0 * 2) * tr.tilt, Math.sin(a0) * rr,
          Math.cos(a1) * rr, tr.y + Math.sin(a1 * 2) * tr.tilt, Math.sin(a1) * rr, 0.66, 0.18, t0);
      }
    }
    // small hub ring
    if (ti === 0) {
      for (let i = 1; i <= 16; i++) {
        const a0 = ((i - 1) / 16) * TAU, a1 = (i / 16) * TAU;
        lb.add(Math.cos(a0) * 0.05, tr.y, Math.sin(a0) * 0.05, Math.cos(a1) * 0.05, tr.y, Math.sin(a1) * 0.05, 0.7, 0.25, t0);
      }
    }
  }
  // one bloom per ride, hung under the rings (even angular slots, jittered; min spacing kept)
  const n = pool.length > 0 ? Math.min(48, Math.max(6, pool.length)) : 0;
  const slots: { tier: number; angle: number }[] = [];
  for (let i = 0; i < n; i++) {
    const tier = i % tiers.length;
    const per = Math.ceil(n / tiers.length);
    const k = Math.floor(i / tiers.length);
    slots.push({ tier, angle: (k / per) * TAU + tier * 0.7 + (rng() - 0.5) * (TAU / per) * 0.35 });
  }
  for (let i = 0; i < n; i++) {
    const trip = pool[pool.length > 48 ? Math.floor((i + 0.5) * pool.length / 48) % pool.length : i % pool.length];
    const t = trip.t0;
    const km = trip.km !== null ? trip.km : 6;
    const kmN = Math.min(1, km / 20);
    const tr = tiers[slots[i].tier];
    const a = slots[i].angle;
    const rx = Math.cos(a) * tr.r, rz = Math.sin(a) * tr.r;
    const ry = tr.y + Math.sin(a * 2) * tr.tilt;
    const hang = 0.14 + rng() * 0.14 + kmN * 0.12;
    const fx = rx * 0.92, fy = ry - hang, fz = rz * 0.92;
    const size = 0.06 + 0.07 * kmN;
    const petals = Math.max(5, Math.min(9, 5 + (trip.hour % 4) + (trip.fareRank !== null && trip.fareRank > 0.68 ? 1 : 0)));
    const layers = km > 15 ? 3 : 2;
    const accent = trip.fareRank !== null ? 0.2 + 0.65 * Math.max(0, Math.min(1, trip.fareRank)) : 0.3 + rng() * 0.4;
    // hanging stem + a small leaf pair
    lb.add(rx, ry, rz, fx, fy, fz, 0.5, accent * 0.8, t);
    lb.add(rx, ry - hang * 0.35, rz, fx + Math.cos(a + 1.2) * 0.07, fy + 0.10, fz + Math.sin(a + 1.2) * 0.07, 0.35, accent * 0.7, t);
    lb.add(rx, ry - hang * 0.55, rz, fx + Math.cos(a - 1.2) * 0.06, fy + 0.14, fz + Math.sin(a - 1.2) * 0.06, 0.3, accent * 0.6, t);
    // the bloom faces down/outward (hanging chandelier flower)
    const nx = rx * 0.5, ny = -0.85, nz = rz * 0.5;
    const nl = Math.hypot(nx, ny, nz) || 1;
    bloom(lb, pb, fx, fy, fz, [nx / nl, ny / nl, nz / nl], size, petals, layers, 0.86 + rng() * 0.12, accent, t, rng() * TAU, 0.26, true);
    // crystal drop below the bloom
    pb.add(fx, fy - size * 0.5, fz, 0.7, accent, t);
    if (i < 20) hits.push({ key: i, t, a: [fx, fy, fz], tripIndex: trips.indexOf(trip), text: trip.city ?? undefined });
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.78, -0.56, -0.78], max: [0.78, 0.90, 0.78] },
    camera: { azimuthDeg: 22, polarDeg: 62, distanceMul: 1.9 }, aggregate: false, hits,
  };
}

/**
 * GLASSHOUSE (CANOPY, city): a ribbed wireframe dome over a bed of geometric flowers placed by
 * the trips. Orbitable architecture — the canopy of ribs reads clearly in 3D with flowers inside.
 */
function glasshouseDome(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const pb = new PointBuilder(); const lb = new LineBuilder();
  const rng = makeRng(seed, 0x9f1e3c4d);
  const pool = poolOf(trips, cutoff);
  const hits: Hit[] = [];
  const t0 = pool.length > 0 ? pool[0].t0 : 0;
  const R = 0.8, baseY = -0.56, height = 1.34;
  // meridians
  const ribs = 12;
  for (let r = 0; r < ribs; r++) {
    const az = (r / ribs) * Math.PI * 2;
    let prev: V3 | null = null;
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * (Math.PI / 2);
      const rad = Math.cos(a) * R;
      const p: V3 = [Math.sin(az) * rad, baseY + Math.sin(a) * height, Math.cos(az) * rad];
      if (prev) lb.add(prev[0], prev[1], prev[2], p[0], p[1], p[2], 0.78, 0.15, t0);
      prev = p;
    }
  }
  // latitude rings
  for (const frac of [0.18, 0.42, 0.68, 0.9]) {
    const a = frac * (Math.PI / 2);
    const rad = Math.cos(a) * R, y = baseY + Math.sin(a) * height;
    const segs = 40;
    for (let i = 1; i <= segs; i++) {
      const a0 = ((i - 1) / segs) * Math.PI * 2, a1 = (i / segs) * Math.PI * 2;
      lb.add(Math.sin(a0) * rad, y, Math.cos(a0) * rad, Math.sin(a1) * rad, y, Math.cos(a1) * rad, 0.55, 0.2, t0);
    }
  }
  // base ring double line
  for (const rr of [R, R * 0.965]) {
    const segs = 48;
    for (let i = 1; i <= segs; i++) {
      const a0 = ((i - 1) / segs) * Math.PI * 2, a1 = (i / segs) * Math.PI * 2;
      lb.add(Math.sin(a0) * rr, baseY, Math.cos(a0) * rr, Math.sin(a1) * rr, baseY, Math.cos(a1) * rr, 0.65, 0.12, t0);
    }
  }
  // soil grid rings (geometry for the bed)
  for (const rr of [0.22, 0.42, 0.6]) {
    const segs = 30;
    for (let i = 1; i <= segs; i++) {
      const a0 = ((i - 1) / segs) * Math.PI * 2, a1 = (i / segs) * Math.PI * 2;
      lb.add(Math.sin(a0) * rr, baseY + 0.01, Math.cos(a0) * rr, Math.sin(a1) * rr, baseY + 0.01, Math.cos(a1) * rr, 0.24, 0.1, t0);
    }
  }
  // flowers inside: golden-angle spiral on the bed, stem + rosette, size by km
  const n = Math.min(34, Math.max(14, pool.length * 3));
  const GA = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const trip = pool.length > 0 ? pool[i % pool.length] : undefined;
    const t = trip ? trip.t0 : t0;
    const km = trip && trip.km !== null ? trip.km : 6;
    const rad = 0.08 + Math.sqrt((i + 0.5) / n) * 0.62;
    const th = i * GA + rng() * 0.2;
    const x = Math.sin(th) * rad, z = Math.cos(th) * rad;
    const hs = 0.18 + 0.42 * Math.min(1, km / 18) + rng() * 0.12;
    const topY = baseY + hs;
    const size = 0.06 + 0.06 * Math.min(1, km / 20);
    const petals = 5 + Math.floor(rng() * 5);
    const spin = rng() * Math.PI;
    // stem
    lb.add(x, baseY, z, x, topY, z, 0.6, 0.25, t);
    // two leaves along stem
    for (let l = 0; l < 2; l++) {
      const ly = baseY + hs * (0.35 + l * 0.3);
      const la = th + l * 2.1 + 0.6;
      const ll = 0.09 + rng() * 0.06;
      lb.add(x, ly, z, x + Math.cos(la) * ll, ly + 0.05, z + Math.sin(la) * ll, 0.45, 0.35, t);
    }
    // original TRIPFIELD bloom() flower language (layered leaf petals + pollen centre)
    const nx = (x * 0.3) + 0.05, ny = 0.92, nz = (z * 0.3) + 0.05;
    const nl = Math.hypot(nx, ny, nz) || 1;
    bloom(lb, pb, x, topY, z, [nx / nl, ny / nl, nz / nl], size * 1.1, petals, 2, 0.9, 0.4 + rng() * 0.5, t, spin, 0.26, true);
    pb.add(x, topY + 0.01, z, 0.8, 0.5, t);
    if (i < 18) hits.push({ key: i, t, a: [x, topY, z], tripIndex: trip ? trips.indexOf(trip) : undefined, text: trip?.city ?? undefined });
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.86, -0.62, -0.86], max: [0.86, 0.86, 0.86] },
    camera: { azimuthDeg: 30, polarDeg: 58, distanceMul: 1.95 }, aggregate: false, hits,
  };
}

/**
 * SIGNAL GARDEN (HELIOTROPE, compass): a spherical array of flower-shaped receivers on a
 * hemisphere of lattice rings, each rosette facing outward — a botanical radio telescope.
 */
function signalGarden(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const pb = new PointBuilder(); const lb = new LineBuilder();
  const rng = makeRng(seed, 0x2c7b1e55);
  const pool = poolOf(trips, cutoff);
  const hits: Hit[] = [];
  const t0 = pool.length > 0 ? pool[0].t0 : 0;
  const R = 0.78, cy = -0.18;
  // structural latitude rings + meridians (a light frame)
  for (const latF of [-0.5, -0.15, 0.25, 0.6]) {
    const y = latF; const rad = Math.sqrt(Math.max(0.01, R * R - y * y));
    const segs = 44;
    for (let i = 1; i <= segs; i++) {
      const a0 = ((i - 1) / segs) * Math.PI * 2, a1 = (i / segs) * Math.PI * 2;
      lb.add(Math.cos(a0) * rad, cy + y, Math.sin(a0) * rad, Math.cos(a1) * rad, cy + y, Math.sin(a1) * rad, 0.3, 0.15, t0);
    }
  }
  // receiver rosettes on a Fibonacci sphere (upper 2/3), each facing outward
  const n = Math.min(42, Math.max(20, pool.length * 4));
  const GA = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const trip = pool.length > 0 ? pool[i % pool.length] : undefined;
    const t = trip ? trip.t0 : t0;
    const km = trip && trip.km !== null ? trip.km : 6;
    const yy = 1 - (i / (n - 1)) * 1.55;               // 1..-0.55
    const rad = Math.sqrt(Math.max(0, 1 - yy * yy));
    const th = i * GA;
    const nx = Math.cos(th) * rad, ny = yy, nz = Math.sin(th) * rad;
    const p: V3 = [nx * R, cy + ny * R, nz * R * 0.82];
    // tangent basis (e1, e2) perpendicular to outward normal
    const up: V3 = Math.abs(ny) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let e1: V3 = [up[1] * nz - up[2] * ny, up[2] * nx - up[0] * nz, up[0] * ny - up[1] * nx];
    const l1 = Math.hypot(e1[0], e1[1], e1[2]) || 1; e1 = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
    const e2: V3 = [ny * e1[2] - nz * e1[1], nz * e1[0] - nx * e1[2], nx * e1[1] - ny * e1[0]];
    const size = 0.07 + 0.055 * Math.min(1, km / 18);
    const petals = 4 + Math.floor(rng() * 6);
    const accent = 0.3 + rng() * 0.55;
    // original TRIPFIELD bloom() flower facing outward from the array
    bloom(lb, pb, p[0], p[1], p[2], [nx, ny, nz], size * 1.15, petals, 2, 0.85, accent, t, rng() * TAU, 0.18, true);
    // outer ring + pulse dot + a short needle out from the array
    const ringR = size * 1.28, seg = 14;
    for (let j = 1; j <= seg; j++) {
      const a0 = ((j - 1) / seg) * Math.PI * 2, a1 = (j / seg) * Math.PI * 2;
      lb.add(p[0] + (e1[0] * Math.cos(a0) + e2[0] * Math.sin(a0)) * ringR,
        p[1] + (e1[1] * Math.cos(a0) + e2[1] * Math.sin(a0)) * ringR,
        p[2] + (e1[2] * Math.cos(a0) + e2[2] * Math.sin(a0)) * ringR,
        p[0] + (e1[0] * Math.cos(a1) + e2[0] * Math.sin(a1)) * ringR,
        p[1] + (e1[1] * Math.cos(a1) + e2[1] * Math.sin(a1)) * ringR,
        p[2] + (e1[2] * Math.cos(a1) + e2[2] * Math.sin(a1)) * ringR, 0.55, accent * 0.8, t);
    }
    lb.add(p[0], p[1], p[2], p[0] + nx * 0.10, p[1] + ny * 0.10, p[2] + nz * 0.10, 0.5, accent, t);
    pb.add(p[0] + nx * 0.055, p[1] + ny * 0.055, p[2] + nz * 0.055, 0.85, accent, t);
    // signal pollen dots
    pb.add(p[0] + (rng() - 0.5) * 0.16, p[1] + (rng() - 0.5) * 0.16, p[2] + (rng() - 0.5) * 0.16, 0.35, rng(), t);
    if (i < 22) hits.push({ key: i, t, a: p, tripIndex: trip ? trips.indexOf(trip) : undefined, text: trip?.city ?? undefined });
  }
  // central seed core + mast
  const core: V3 = [0, cy, 0];
  for (let i = 1; i <= 10; i++) {
    const a0 = ((i - 1) / 10) * Math.PI * 2, a1 = (i / 10) * Math.PI * 2;
    lb.add(Math.cos(a0) * 0.14, cy, Math.sin(a0) * 0.14, Math.cos(a1) * 0.14, cy, Math.sin(a1) * 0.14, 0.8, 0.25, t0);
  }
  lb.add(core[0], cy - 0.78, 0, core[0], cy - 0.06, 0, 0.5, 0.2, t0);
  pb.add(core[0], cy + 0.02, 0, 0.95, 0.5, t0);
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.86, -0.98, -0.86], max: [0.86, 0.72, 0.86] },
    camera: { azimuthDeg: 26, polarDeg: 50, distanceMul: 1.95 }, aggregate: false, hits,
  };
}

/**
 * SEED ORBIT (RINGS, odo): a central geometric bloom with tilted orbital shells of seed pods and
 * shell rings — 3D orrery of seeds and symbols. Orbitable native geometry.
 */
function seedOrbit(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const pb = new PointBuilder(); const lb = new LineBuilder();
  const rng = makeRng(seed, 0x77aa3b11);
  const pool = poolOf(trips, cutoff);
  const hits: Hit[] = [];
  const t0 = pool.length > 0 ? pool[0].t0 : 0;
  const shells = 3;
  // central bloom: original bloom() language on three orthogonal axes
  const petalN = 12;
  bloom(lb, pb, 0, 0, 0, [0, 1, 0], 0.25, petalN, 2, 0.85, 0.35, t0, 0.2, 0.22, true);
  bloom(lb, pb, 0, 0, 0, [1, 0, 0.15], 0.2, petalN - 2, 2, 0.7, 0.3, t0, 0.9, 0.2, true);
  bloom(lb, pb, 0, 0, 0, [0.1, 0.2, 1], 0.2, petalN - 2, 2, 0.7, 0.3, t0, 1.7, 0.2, true);
  pb.add(0, 0, 0, 0.95, 0.5, t0);
  // orbital shells: tilted rings + seed pods + dust
  const podTotal = Math.min(34, Math.max(12, pool.length * 3));
  let made = 0;
  for (let s = 0; s < shells; s++) {
    const rad = 0.36 + s * 0.20;
    const tiltX = (s - 1) * 0.42 + (rng() - 0.5) * 0.16;
    const tiltZ = (s - 1) * 0.3 + (rng() - 0.5) * 0.16;
    // rotation matrix basis vectors for the ring plane
    // build simple plane basis from normal n = ax; use e1 = normalize(cross(n, up)), e2 = cross(n, e1)
    const n: V3 = [Math.sin(tiltX) * Math.cos(tiltZ), Math.cos(tiltX), Math.sin(tiltX) * Math.sin(tiltZ)];
    const up: V3 = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    let e1: V3 = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
    const l1 = Math.hypot(e1[0], e1[1], e1[2]) || 1; e1 = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
    const e2: V3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
    // ring line (double)
    for (const rr of [rad, rad + 0.008]) {
      const segs = 56;
      for (let i = 1; i <= segs; i++) {
        const a0 = ((i - 1) / segs) * Math.PI * 2, a1 = (i / segs) * Math.PI * 2;
        lb.add((e1[0] * Math.cos(a0) + e2[0] * Math.sin(a0)) * rr, (e1[1] * Math.cos(a0) + e2[1] * Math.sin(a0)) * rr, (e1[2] * Math.cos(a0) + e2[2] * Math.sin(a0)) * rr,
          (e1[0] * Math.cos(a1) + e2[0] * Math.sin(a1)) * rr, (e1[1] * Math.cos(a1) + e2[1] * Math.sin(a1)) * rr, (e1[2] * Math.cos(a1) + e2[2] * Math.sin(a1)) * rr,
          0.55, 0.15 + s * 0.08, t0);
      }
    }
    // pods on this shell
    const pods = Math.max(2, Math.round(podTotal / shells));
    for (let j = 0; j < pods && made < podTotal; j++, made++) {
      const trip = pool.length > 0 ? pool[made % pool.length] : undefined;
      const t = trip ? trip.t0 : t0;
      const km = trip && trip.km !== null ? trip.km : 6;
      const a = (j / pods) * Math.PI * 2 + rng() * 0.25;
      const p: V3 = [(e1[0] * Math.cos(a) + e2[0] * Math.sin(a)) * rad, (e1[1] * Math.cos(a) + e2[1] * Math.sin(a)) * rad, (e1[2] * Math.cos(a) + e2[2] * Math.sin(a)) * rad];
      const size = 0.045 + 0.04 * Math.min(1, km / 18);
      const petals = 4 + Math.floor(rng() * 4);
      // pod rosette facing outward from shell centre
      const out: V3 = p; const ol = Math.hypot(out[0], out[1], out[2]) || 1;
      const pn: V3 = [out[0] / ol, out[1] / ol, out[2] / ol];
      const accent = 0.3 + rng() * 0.55;
      // seed pod = small original bloom() facing outward along the shell
      bloom(lb, pb, p[0], p[1], p[2], pn, size * 1.1, petals, 2, 0.8, accent, t, rng() * TAU, 0.2, true);
      // tether back toward the core
      lb.add(0, 0, 0, p[0], p[1], p[2], 0.16, accent * 0.6, t);
      pb.add(p[0], p[1], p[2], 0.85, accent, t);
      // seeds trailing the pod
      for (let k = 0; k < 2; k++) pb.add(p[0] + (rng() - 0.5) * 0.1, p[1] + (rng() - 0.5) * 0.1, p[2] + (rng() - 0.5) * 0.1, 0.4, rng(), t);
      if (made < 20) hits.push({ key: made, t, a: p, tripIndex: trip ? trips.indexOf(trip) : undefined, text: trip?.city ?? undefined });
    }
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-0.92, -0.72, -0.92], max: [0.92, 0.72, 0.92] },
    camera: { azimuthDeg: 24, polarDeg: 44, distanceMul: 1.9 }, aggregate: false, hits,
  };
}

/* ------------------------------------------------------------------ */
/* Registry (metadata lives in artRegistry.ts; builders attach lazily) */
/* ------------------------------------------------------------------ */

const BUILDERS: Record<string, Builder> = {
  rootwork: roads.build as Builder,
  vine: rootVine,
  mycelium: rootMycelium,
  fern: rootFern,
  seedfall: rootSeedfall,
  lily: rootLily,
  fieldnotes: telemetry,
  specimen: priceTags,
  grassway: grassway,
  roadbouquet: roadBouquet,
  canopy: city.build as Builder,
  greenhouse: cityGreenhouse,
  meadow: cityMeadow,
  mushroom: cityMushroom,
  liana: cityLiana,
  reef: cityReef,
  pollen: cityCounts,
  bloomdates: cityTimeRain,
  cityinbloom: cityInBloom,
  heliotrope: compass.build as Builder,
  dandelion: compassDandelion,
  tendril: compassTendril,
  lotus: compassLotus,
  fernrose: compassFernRose,
  seedmobile: compassSeedmobile,
  bearings: compassBearings,
  polaris: compassPolaris,
  bloomclock: clock.build as Builder,
  phyllotaxis: clockPhyllotaxis,
  circadian: clockCircadian,
  reedbed: clockReedbed,
  tidepool: clockTidepool,
  clockvine: clockVine,
  phenology: clockLedger,
  chronobloom: clockWork,
  rings: odo.build as Builder,
  vinegrowth: odoVine,
  fiddlehead: odoFiddlehead,
  seedpods: odoSeedpods,
  riverbend: odoRiver,
  rootspiral: odoRootspiral,
  ringcount: odometerType,
  herbarium: odoScroll,
  fieldlog: receipt.build as Builder,
  /* Phase-1 register families (docs/2026-12-29-phase1-registers-design.md §3.1) */
  luminousField: luminousField.build,
  weatherDelta: particleOcean,
  bloomChandelier,
  glasshouseDome,
  signalGarden,
  seedOrbit,
};

function attach(list: readonly ArtMeta[]): ArtType[] {
  return list.map((meta) => ({ ...meta, build: BUILDERS[meta.id] }));
}

export const ART_TYPES: Record<PresetId, ArtType[]> = {
  roads: attach(ART_META.roads),
  city: attach(ART_META.city),
  compass: attach(ART_META.compass),
  clock: attach(ART_META.clock),
  odo: attach(ART_META.odo),
  receipt: attach(ART_META.receipt),
};

export function artTypeCount(preset: PresetId): number {
  return artMetaCount(preset);
}
export function artTypeAt(preset: PresetId, index: number): ArtType {
  const list = ART_TYPES[preset];
  return list[((Math.trunc(index) % list.length) + list.length) % list.length];
}
/** Designed move pairs per world (two of zoomThrough / displacementReveal / chromaticPunch). */
const WORLD_FX_PAIR: Record<string, [number, number]> = {
  ikedaTunnel: [1, 3], asciiVoid: [2, 3], vectorStorm: [1, 2], mycelialBloom: [2, 3],
  deepField: [2, 1], terraIncognita: [2, 3], particleOcean: [1, 3], auroraFront: [1, 3],
};
/** Deterministic distinct pair from the three authored moves for legacy forms. */
export function fxPairFor(id: string, seed: number): [number, number] {
  let h = (Math.trunc(seed) >>> 0) ^ 0x9e3779b9;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  const a = 1 + (h % 3);
  const b = 1 + ((a + (h >>> 4)) % 3);
  return [a, b === a ? (a % 3) + 1 : b];
}

export function buildArtScene(preset: PresetId, artIndex: number, trips: Trip[], cutoff: number, seed: number): PresetScene {
  const art = artTypeAt(preset, artIndex);
  const scene = art.build(trips, cutoff, seed);
  // Phase-1 register families carry their register/material from the registry metadata so the
  // engine's post pass knows what to do; legacy forms stay register/material-free (no post).
  if (!scene.register && art.register) scene.register = art.register;
  if (!scene.material && art.material) scene.material = art.material;
  const built = decorateScene(preset, art.id, scene, seed);
  // Phase 1J: every mark-based art type gets whole-object de-clumping + crowd dimming. ROOTWORK and
  // GRASSWAY already spread their hub anchors at the source, so skip the generic pass for them.
  if (art.id === 'pollen' || art.id === 'bloomdates' || art.id === 'glasshouseDome') tileGroundScene(built, 9);
  relaxSceneCrowding(built, art.id === 'rootwork' || art.id === 'grassway');
  if (!built.fx) built.fx = built.world ? (WORLD_FX_PAIR[built.world.id] ?? fxPairFor(art.id, seed)) : fxPairFor(art.id, seed);
  if (!built.motion) built.motion = motionFor(art.id, preset);
  return built;
}
