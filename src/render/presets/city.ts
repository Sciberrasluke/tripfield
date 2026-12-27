import { formatReadout } from '../preset';
import type { Hit, PresetDef, PresetScene, Vec3 } from '../types';
import { LineBuilder, PointBuilder, regionMap, timeSpan } from './shared';
import { mushroom, polyline, sporeCloud, stemPoints, tree, TAU } from '../flora';
import { mulberry32 } from '../../util/seeded';
import { keyHash, tripKey } from '../biome';
import type { Trip } from '../../data/types';

const LEGEND = 'each tree = a pickup place, height = rides · flowers = arrivals · mushrooms = drop-offs only · pollen trails = every ride';

interface Cell { panel: number; latKey: number; lngKey: number; count: number; }
function cellKey(latKey: number, lngKey: number): number {
  return (latKey + 9000) * 36001 + (lngKey + 18000);
}
function groundRings(lb: LineBuilder, cx: number, cz: number, hw: number, hh: number, scale: number, seed: number): void {
  for (let k = 0; k < 2; k++) {
    const rx = hw * (0.94 - k * 0.16) * 0.95;
    const rz = hh * (0.94 - k * 0.16) * 0.95;
    let px = 0, pz = 0;
    const N = 44;
    const ph = seed * 1.3 + k * 2.4;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * TAU;
      const wob = 1 + 0.03 * Math.sin(a * 6 + ph) + 0.018 * Math.sin(a * 12 + ph);
      const x = cx + Math.cos(a) * rx * wob;
      const z = cz + Math.sin(a) * rz * wob;
      if (i > 0) lb.add(px, 0.002, pz, x, 0.002, z, k === 0 ? 0.14 * scale : 0.07 * scale, 0, -8.64e15);
      px = x; pz = z;
    }
  }
}

/**
 * CANOPY (canonical, id city): a living habitat. Pickup places grow alien trees whose height and
 * crown are set by ride count; each arrival blooms. Drop-offs with no pickups appear as
 * bioluminescent mushrooms. Every ride draws a pollen trail between its two places. Aggregate.
 */
export const city: PresetDef = {
  id: 'city',
  name: 'trips.canopy',
  legend: LEGEND,
  aggregate: true,
  voice: 'city',
  readout: formatReadout,
  build(trips, cutoff, seed): PresetScene {
    const regions = regionMap(trips);
    const { tMin, tMax } = timeSpan(trips);
    const datum = tMin;
    const tSpanAll = Math.max(1, tMax - tMin);
    const pickups = new Map<string, Cell>();
    const drops = new Map<string, Cell>();
    for (let i = 0; i < trips.length; i++) {
      const t = trips[i];
      if (t.t0 > cutoff) continue;
      const p = regions.panelOf[i] ?? 0;
      if (t.lat0 !== null && t.lng0 !== null) {
        const latKey = Math.round(t.lat0 / 0.01), lngKey = Math.round(t.lng0 / 0.01);
        const k = `${p}:${cellKey(latKey, lngKey)}`;
        const c = pickups.get(k);
        if (c) c.count++; else pickups.set(k, { panel: p, latKey, lngKey, count: 1 });
      }
      if (t.lat1 !== null && t.lng1 !== null) {
        const latKey = Math.round(t.lat1 / 0.01), lngKey = Math.round(t.lng1 / 0.01);
        const k = `${p}:${cellKey(latKey, lngKey)}`;
        const c = drops.get(k);
        if (c) c.count++; else drops.set(k, { panel: p, latKey, lngKey, count: 1 });
      }
    }
    const byCell = (a: Cell, b: Cell): number => a.panel - b.panel || a.latKey - b.latKey || a.lngKey - b.lngKey;
    const pickupCells = [...pickups.values()].sort(byCell);
    const dropCells = [...drops.values()].sort(byCell);
    const maxByPanel = new Map<number, number>();
    for (const c of pickupCells) {
      const m = maxByPanel.get(c.panel) ?? 0;
      if (c.count > m) maxByPanel.set(c.panel, c.count);
    }
    let tallestKey: string | null = null;
    let tallestCount = 0;
    for (const c of pickupCells) {
      if (c.count > tallestCount) { tallestCount = c.count; tallestKey = `${c.panel}:${cellKey(c.latKey, c.lngKey)}`; }
    }

    const lb = new LineBuilder();
    const pb = new PointBuilder();
    const hits: Hit[] = [];
    let maxY = 0.3;
    regions.panels.forEach((p, idx) => groundRings(lb, p.cx, p.cz, p.hw, p.hh, Math.min(p.hw, p.hh) / 0.92, seed + idx));

    // Only draw the busiest trees in huge exports so phones stay smooth; every place still has a mark.
    const maxTrees = 150;
    const treeStride = pickupCells.length > maxTrees ? Math.ceil(pickupCells.length / maxTrees) : 1;
    pickupCells.forEach((c, idx) => {
      const panel = regions.panels[c.panel] ?? regions.panels[0];
      const [x, z] = panel.project(c.latKey * 0.01, c.lngKey * 0.01);
      const scale = Math.min(panel.hw, panel.hh) / 0.92;
      const maxC = Math.max(1, maxByPanel.get(c.panel) ?? 1);
      const ratio = Math.pow(c.count / maxC, 0.62);
      const accent = `${c.panel}:${cellKey(c.latKey, c.lngKey)}` === tallestKey ? 1 : 0;
      const height = (0.13 + 0.62 * ratio) * (0.45 + 0.55 * (panel.hh / 0.92));
      if (height > maxY) maxY = height;
      if (idx % treeStride === 0 || accent) {
        tree(lb, pb, x, z, height, (0.05 + 0.055 * ratio) * scale, 0.55 + 0.4 * ratio, accent, datum, c.latKey * 0.13 + c.lngKey * 0.07, true);
      } else {
        polyline(lb, stemPoints([x, 0, z], [x, height, z], 0.05, 0.02, c.latKey, 4), 0.3, 0.2, accent, datum);
        pb.add(x, height, z, 0.5, accent, datum);
      }
      hits.push({
        key: cellKey(c.latKey, c.lngKey), t: datum,
        a: [x, height, z], b: [x, 0, z],
        text: `${c.count} ride${c.count === 1 ? '' : 's'} from here · ${(c.latKey * 0.01).toFixed(2)}, ${(c.lngKey * 0.01).toFixed(2)}`,
      });
    });

    for (const c of dropCells) {
      const pKey = `${c.panel}:${cellKey(c.latKey, c.lngKey)}`;
      if (pickups.has(pKey)) continue;
      const panel = regions.panels[c.panel] ?? regions.panels[0];
      const [x, z] = panel.project(c.latKey * 0.01, c.lngKey * 0.01);
      const scale = Math.min(panel.hw, panel.hh) / 0.92;
      const maxC = Math.max(1, maxByPanel.get(c.panel) ?? 1);
      const ratio = Math.pow(c.count / maxC, 0.62);
      const h = (0.035 + 0.075 * ratio) * scale;
      mushroom(lb, pb, x, z, h, (0.035 + 0.05 * ratio) * scale, 0.32 + 0.26 * ratio, 0.25, datum, c.latKey * 0.31 + c.lngKey * 0.17);
    }

    // Pollen trails: every ride arcs between its places. Decorate-sort-undecorate keeps the exact
    // comparator semantics (t0, then tripKey string, stable on equal keys) while building each key once.
    const arcCap = 2400;
    const ordered: { t: Trip; i: number; k: string }[] = [];
    for (let i = 0; i < trips.length; i++) {
      const t = trips[i];
      if (t.t0 <= cutoff) ordered.push({ t, i, k: tripKey(t) });
    }
    ordered.sort((a, b) => a.t.t0 - b.t.t0 || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
    const step = ordered.length > arcCap ? Math.ceil(ordered.length / arcCap) : 1;
    const segs = trips.length <= 500 ? 8 : 5;
    for (let oi = 0; oi < ordered.length; oi += step) {
      const { t, i, k } = ordered[oi];
      if (t.lat0 === null || t.lng0 === null || t.lat1 === null || t.lng1 === null) continue;
      const panel = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
      const [x0, z0] = panel.project(t.lat0, t.lng0);
      const [x1, z1] = panel.project(t.lat1, t.lng1);
      const rank = t.fareRank ?? 0;
      const kmNorm = Math.max(0, Math.min(1, (t.km ?? 0) / 40));
      const scale = 0.45 + 0.55 * (panel.hh / 0.92);
      const u = Math.max(0, Math.min(1, (t.t0 - tMin) / tSpanAll));
      const arch = (0.05 + 0.17 * kmNorm + 0.05 * rank) * scale;
      const rng = mulberry32((keyHash(k) ^ Math.imul(seed, 2246822519)) >>> 0);
      const pts: Vec3[] = [];
      for (let s = 0; s <= segs; s++) {
        const f = s / segs;
        const bend = Math.sin(Math.PI * f) * ((rng() - 0.5) * 0.22 + (u - 0.5) * 0.08);
        const dx = x1 - x0, dz = z1 - z0;
        const len = Math.hypot(dx, dz) || 1;
        pts.push([
          x0 + dx * f - (dz / len) * bend,
          0.03 + 0.26 * u * scale + arch * Math.sin(Math.PI * f),
          z0 + dz * f + (dx / len) * bend,
        ]);
      }
      const density = Math.min(1, 1.55 / Math.sqrt(Math.max(1, linkedTripsGuard(trips) / 22)));
      polyline(lb, pts, (0.14 + 0.28 * rank) * density, (0.11 + 0.22 * rank) * density, 0, t.t0);
      const tip = pts[pts.length - 1];
      pb.add(tip[0], tip[1], tip[2], 0.38 + 0.26 * rank, rank > 0.82 ? 1 : 0, t.t0);
      if (pts.length > 3 && t.km !== null && rank > 0.5) {
        const mid = pts[Math.floor(pts.length / 2)];
        pb.add(mid[0], mid[1] + 0.01, mid[2], 0.3, 0, t.t0);
      }
    }

    // Floating pollen above the canopy.
    const sporeN = trips.length <= 400 ? 60 : 24;
    for (let i = 0; i < sporeN; i++) {
      const rng = mulberry32((i + 1) * 1103515245 + seed);
      const a = rng() * TAU;
      const rr = Math.sqrt(rng()) * 0.9;
      pb.add(Math.cos(a) * rr, 0.2 + rng() * (maxY * 0.7), Math.sin(a) * rr, 0.2 + 0.2 * rng(), 0.15, datum);
    }
    sporeCloud(pb, 0, maxY * 0.55, 0, 0.9, maxY * 0.4, 0.9, 22, 0.16, 0.1, datum, mulberry32(seed ^ 0x77));

    return {
      points: pb.build(), lines: lb.build(),
      bounds: { min: [-1.06, -0.06, -1.03], max: [1.06, maxY + 0.12, 1.03] },
      camera: { azimuthDeg: 28, polarDeg: 60, distanceMul: 1.82 },
      aggregate: true,
      hits,
    };
  },
};

function linkedTripsGuard(trips: readonly Trip[]): number {
  return trips.length;
}
