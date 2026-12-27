import type { LineBucket, PointBucket } from '../types';
import type { Trip } from '../../data/types';

/** Collects JS numbers and freezes them into the Float32 bucket the engine expects. */
export class PointBuilder {
  private pos: number[] = [];
  private bright: number[] = [];
  private accent: number[] = [];
  private times: number[] = [];

  add(x: number, y: number, z: number, b: number, a: number, t: number): void {
    this.pos.push(x, y, z);
    this.bright.push(b);
    this.accent.push(a);
    this.times.push(t);
  }

  build(): PointBucket {
    return {
      positions: new Float32Array(this.pos),
      bright: new Float32Array(this.bright),
      accent: new Float32Array(this.accent),
      times: new Float32Array(this.times),
    };
  }
}

export class LineBuilder {
  private ends: number[] = [];
  private bright: number[] = [];
  private accent: number[] = [];
  private times: number[] = [];

  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, b: number, a: number, t: number): void {
    this.ends.push(ax, ay, az, bx, by, bz);
    this.bright.push(b);
    this.accent.push(a);
    this.times.push(t);
  }

  build(): LineBucket {
    return {
      ends: new Float32Array(this.ends),
      bright: new Float32Array(this.bright),
      accent: new Float32Array(this.accent),
      times: new Float32Array(this.times),
    };
  }
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Inclusive [0, 1] span helper for time -> x mappings. */
export function timeSpan(trips: readonly { t0: number }[]): { tMin: number; tMax: number } {
  let tMin = Infinity;
  let tMax = -Infinity;
  for (const t of trips) {
    if (t.t0 < tMin) tMin = t.t0;
    if (t.t0 > tMax) tMax = t.t0;
  }
  return Number.isFinite(tMin) ? { tMin, tMax } : { tMin: 0, tMax: 0 };
}


export interface RegionPanel {
  index: number;
  /** Panel centre + half extents in the shared [-1, 1] world square. */
  cx: number; cz: number; hw: number; hh: number;
  count: number;
  /** (lat, lng) -> world [x, z] inside this panel's cell. */
  project: (lat: number, lng: number) => [number, number];
}

export interface RegionMap {
  panels: RegionPanel[];
  /** Panel index for each trip index (first panel when a trip has no coordinates). */
  panelOf: number[];
}

/**
 * Fitted atlases, keyed by the trips array itself. Trip arrays are immutable once derived and
 * regionMap is a pure function of the array, so every builder that shares the same array (the
 * canonical preset and the biome variants, repeated builds) reuses one fit instead of re-clustering
 * and re-sorting the endpoints for every scene. The returned RegionMap is shared: treat it as
 * read-only (no caller mutates it).
 */
const REGION_MAPS = new WeakMap<readonly Trip[], RegionMap>();

export function regionMap(trips: readonly Trip[]): RegionMap {
  const cached = REGION_MAPS.get(trips);
  if (cached !== undefined) return cached;
  const map = computeRegionMap(trips);
  REGION_MAPS.set(trips, map);
  return map;
}

/**
 * Regional atlas projection. Trips are grouped by pickup proximity (~1.2°), up to four regions;
 * each region is fitted to its own local hull and placed in a panel of the shared world square.
 * A single-city export fills one field; a UK + Malaysia export becomes two dense fields instead
 * of two pinpricks at opposite ends of a world map.
 */
function computeRegionMap(trips: readonly Trip[]): RegionMap {
  const n = trips.length;
  const panelOf = new Array<number>(n).fill(0);
  interface Cl { latSum: number; lngSum: number; count: number; members: number[]; pts: [number, number][] }
  const clusters: Cl[] = [];
  const MAX_REGIONS = 4;
  const RADIUS = 1.2;
  const dist2 = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
    const dl = lng1 - lng2;
    const cos = Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
    const dy = lat1 - lat2;
    return dy * dy + (dl * cos) * (dl * cos);
  };
  for (let i = 0; i < n; i++) {
    const t = trips[i];
    const lat = t.lat0 ?? t.lat1;
    const lng = t.lng0 ?? t.lng1;
    if (lat === null || lng === null) { panelOf[i] = 0; continue; }
    let best = -1;
    let bestD = Infinity;
    for (let c = 0; c < clusters.length; c++) {
      const cl = clusters[c];
      const d = dist2(lat, lng, cl.latSum / cl.count, cl.lngSum / cl.count);
      if (d < bestD) { bestD = d; best = c; }
    }
    let target: number;
    if (best < 0) {
      clusters.push({ latSum: lat, lngSum: lng, count: 1, members: [i], pts: [[lat, lng]] });
      target = clusters.length - 1;
    } else if (bestD > RADIUS * RADIUS && clusters.length < MAX_REGIONS) {
      clusters.push({ latSum: lat, lngSum: lng, count: 1, members: [i], pts: [[lat, lng]] });
      target = clusters.length - 1;
    } else {
      target = best;
      const cl = clusters[best];
      cl.latSum += lat; cl.lngSum += lng; cl.count++; cl.members.push(i); cl.pts.push([lat, lng]);
    }
    panelOf[i] = target;
  }
  if (clusters.length === 0) {
    clusters.push({ latSum: 0, lngSum: 0, count: 0, members: [], pts: [] });
  }
  // Fold tiny outlier regions into their nearest larger region so the atlas panels earn their space
  // (a two-ride business trip shouldn't claim a quarter of the canvas).
  const minRegion = Math.max(3, n * 0.02);
  let pruned = true;
  while (pruned && clusters.length > 1) {
    pruned = false;
    let small = -1;
    let smallCount = Infinity;
    for (let c = 0; c < clusters.length; c++) {
      if (clusters[c].count < minRegion && clusters[c].count < smallCount) { small = c; smallCount = clusters[c].count; }
    }
    if (small < 0) break;
    const src = clusters[small];
    const sLat = src.latSum / Math.max(1, src.count);
    const sLng = src.lngSum / Math.max(1, src.count);
    let dst = -1;
    let dstD = Infinity;
    for (let c = 0; c < clusters.length; c++) {
      if (c === small) continue;
      const cl = clusters[c];
      const d = dist2(sLat, sLng, cl.latSum / cl.count, cl.lngSum / cl.count);
      if (d < dstD) { dstD = d; dst = c; }
    }
    if (dst < 0) break;
    const tgt = clusters[dst];
    for (const i of src.members) { tgt.members.push(i); panelOf[i] = dst; }
    tgt.latSum += src.latSum; tgt.lngSum += src.lngSum; tgt.count += src.count;
    clusters.splice(small, 1);
    pruned = true;
  }
  // Re-index panelOf after merges.
  for (let c = 0; c < clusters.length; c++) for (const i of clusters[c].members) panelOf[i] = c;
  // Include drop-off points in each region's local hull so a ride's full geometry fits its panel.
  // Clusters were seeded from pickup coordinates; endpoints are added here for the robust fit.
  for (let c = 0; c < clusters.length; c++) {
    const cl = clusters[c];
    cl.pts = [];
    for (const i of cl.members) {
      const t = trips[i];
      if (t.lat0 !== null && t.lng0 !== null) cl.pts.push([t.lat0, t.lng0]);
      if (t.lat1 !== null && t.lng1 !== null) cl.pts.push([t.lat1, t.lng1]);
    }
  }
  const clampUnit = (v: number): number => Math.max(-1.08, Math.min(1.08, v));
  const robustProjector = (pts: [number, number][]): ((lat: number, lng: number) => [number, number]) => {
    if (pts.length === 0) return () => [0, 0];
    const lats = pts.map((q) => q[0]).sort((a, b) => a - b);
    const lngs = pts.map((q) => q[1]).sort((a, b) => a - b);
    const lo = Math.floor((lats.length - 1) * 0.02);
    const hi = Math.ceil((lats.length - 1) * 0.98);
    let minLat = lats[lo], maxLat = lats[hi], minLng = lngs[lo], maxLng = lngs[hi];
    if (maxLat - minLat < 1e-4) { minLat -= 0.002; maxLat += 0.002; }
    if (maxLng - minLng < 1e-4) { minLng -= 0.002; maxLng += 0.002; }
    const midLat = (minLat + maxLat) / 2;
    const midLng = (minLng + maxLng) / 2;
    const cosLat = Math.cos((midLat * Math.PI) / 180);
    const s = 2 / Math.max((maxLng - minLng) * cosLat, maxLat - minLat, 1e-6);
    return (lat, lng) => [
      clampUnit((lng - midLng) * cosLat * s),
      clampUnit(-(lat - midLat) * s),
    ];
  };
  const k = clusters.length;
  const panels: RegionPanel[] = [];
  for (let c = 0; c < k; c++) {
    const cl = clusters[c];
    let cx = 0, cz = 0, hw = 0.92, hh = 0.92;
    if (k === 2) {
      cx = 0; cz = c === 0 ? 0.47 : -0.47; hw = 0.95; hh = 0.45;
    } else if (k >= 3) {
      cx = c % 2 === 0 ? -0.475 : 0.475;
      cz = c < 2 ? 0.475 : -0.475; hw = 0.455; hh = 0.455;
    }
    const local = robustProjector(cl.pts);
    const panel: RegionPanel = {
      index: c, cx, cz, hw, hh, count: cl.members.length,
      project: (lat, lng) => {
        const [lx, lz] = local(lat, lng);
        return [cx + lx * hw * 0.93, cz + lz * hh * 0.93];
      },
    };
    panels.push(panel);
  }
  return { panels, panelOf };
}
