import { formatReadout } from '../preset';
import type { Hit, PresetDef, PresetScene, Vec3 } from '../types';
import { LineBuilder, PointBuilder, regionMap, timeSpan } from './shared';
import { bloom, leavesAlong, polyline, sporeCloud, stemPoints, TAU, vNorm } from '../flora';
import { mulberry32 } from '../../util/seeded';
import type { Trip } from '../../data/types';

const LEGEND = 'each vine = one ride · flowers = drop-offs sized by distance and fare · roots = pickups';

function spatial(t: Trip): boolean {
  return t.lat0 !== null && t.lng0 !== null && t.lat1 !== null && t.lng1 !== null;
}

function soilContour(lb: LineBuilder, cx: number, cz: number, hw: number, hh: number, scale: number, seed: number): void {
  for (let k = 0; k < 2; k++) {
    const rx = hw * (0.94 - k * 0.17) * 0.95;
    const rz = hh * (0.94 - k * 0.17) * 0.95;
    let px = 0, pz = 0;
    const N = 46;
    const ph = seed * 1.7 + k * 2.1;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * TAU;
      const wob = 1 + 0.035 * Math.sin(a * 5 + ph) + 0.02 * Math.sin(a * 11 + ph * 2);
      const x = cx + Math.cos(a) * rx * wob;
      const z = cz + Math.sin(a) * rz * wob;
      if (i > 0) lb.add(px, 0.002, pz, x, 0.002, z, k === 0 ? 0.17 * scale : 0.09 * scale, 0, -8.64e15);
      px = x; pz = z;
    }
  }
}

/**
 * ROOTS (canonical, id roads): a living root-and-vine atlas. Every ride grows a sinuous vine from
 * pickup to drop-off across its regional soil plot, leaves unfurl along the stem, and a flower
 * opens at the destination, sized by distance and fare rank. Top fare blooms in accent.
 */
export const roads: PresetDef = {
  id: 'roads',
  name: 'trips.roots',
  legend: LEGEND,
  aggregate: false,
  voice: 'roads',
  readout: formatReadout,
  build(trips, cutoff, seed): PresetScene {
    const regions = regionMap(trips);
    const { tMin, tMax } = timeSpan(trips);
    const span = tMax - tMin;

    let topIndex = -1;
    let topRank = -Infinity;
    for (let i = 0; i < trips.length; i++) {
      const t = trips[i];
      if (t.t0 > cutoff || !spatial(t) || t.fareRank === null) continue;
      if (t.fareRank > topRank) { topRank = t.fareRank; topIndex = i; }
    }

    const pb = new PointBuilder();
    const lb = new LineBuilder();
    const hits: Hit[] = [];
    let maxY = 0.24;

    regions.panels.forEach((p, idx) => soilContour(lb, p.cx, p.cz, p.hw, p.hh, Math.min(p.hw, p.hh) / 0.92, seed + idx));

    const stride = Math.max(1, Math.ceil(trips.length / 420));
    const leafCount = trips.length <= 120 ? 4 : trips.length <= 600 ? 3 : 2;
    const layers = trips.length <= 120 ? 2 : 1;
    const pollen = trips.length <= 500;

    for (let i = 0; i < trips.length; i += 1) {
      const t = trips[i];
      if (t.t0 > cutoff || !spatial(t)) continue;
      const detailed = i % stride === 0 || i === topIndex;
      const panel = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
      const [x0, z0] = panel.project(t.lat0 as number, t.lng0 as number);
      const [x1, z1] = panel.project(t.lat1 as number, t.lng1 as number);
      const scale = Math.min(panel.hw, panel.hh) / 0.92;
      const u = span === 0 ? 0.5 : (t.t0 - tMin) / span;
      const rank = t.fareRank ?? 0;
      const kmNorm = Math.max(0, Math.min(1, (t.km ?? 0) / 45));
      const accent = i === topIndex ? 1 : 0;
      const baseY = 0.02 + 0.20 * u * (0.55 + 0.45 * scale);
      const arch = (0.10 + 0.20 * kmNorm + 0.07 * rank) * (0.55 + 0.45 * scale);
      const sway = Math.max(0.035, Math.min(0.11, Math.hypot(x1 - x0, z1 - z0) * 0.16)) * (0.8 + 0.25 * rank);
      const densityB = Math.min(1, 1.55 / Math.sqrt(Math.max(1, trips.length / 22)));
      const b = (0.34 + 0.38 * rank + 0.09 * kmNorm) * densityB;
      if (!detailed) {
        // Every ride still grows its own vine and hit; only leaf and flower detail is sampled in huge exports.
        const simple = stemPoints([x0, baseY, z0], [x1, baseY, z1], arch, sway, seed * 0.37 + i * 0.61, 4);
        polyline(lb, simple, b * 0.55, b * 0.4, accent * 0.45, t.t0);
        pb.add(x0, baseY, z0, 0.5 + 0.2 * rank, accent, t.t0);
        pb.add(x1, baseY, z1, 0.55 + 0.2 * rank, accent, t.t0);
        hits.push({ key: i, t: t.t0, a: [x0, baseY, z0], b: [x1, baseY, z1], tripIndex: i });
        if (baseY + arch > maxY) maxY = baseY + arch;
        continue;
      }
      const stem = stemPoints([x0, baseY, z0], [x1, baseY, z1], arch, sway, seed * 0.37 + i * 0.61, 8);
      polyline(lb, stem, b * 0.9, b * 0.68, accent * 0.45, t.t0);
      leavesAlong(lb, stem, leafCount, (0.068 + 0.026 * kmNorm) * scale, b * 0.95, accent * 0.35, t.t0, seed + i, 0.24, 0.84);

      const rng = mulberry32((i + 1) * 2654435761 + seed);
      for (let k = 0; k < 3; k++) {
        const a = rng() * TAU;
        const rl = (0.025 + 0.028 * rng()) * scale;
        lb.add(x0, baseY, z0, x0 + Math.cos(a) * rl, baseY * 0.4, z0 + Math.sin(a) * rl, b * 0.34, 0, t.t0);
      }
      pb.add(x0, baseY, z0, 0.68 + 0.25 * rank, accent, t.t0);

      const petalCount = 3 + Math.round(rank * 3);
      const bloomR = (0.040 + 0.055 * kmNorm + 0.030 * rank) * scale;
      const normal: Vec3 = vNorm([0.18 * Math.cos(i * 1.7), 1, 0.18 * Math.sin(i * 1.7)]);
      bloom(lb, pb, x1, baseY, z1, normal, bloomR, petalCount, layers, 0.40 + 0.24 * rank, accent || (rank > 0.78 ? 0.35 : 0), t.t0, i * 0.9 + seed, 0.24, pollen);
      if (baseY + arch > maxY) maxY = baseY + arch;

      hits.push({ key: i, t: t.t0, a: [x0, baseY, z0], b: [x1, baseY, z1], tripIndex: i });
    }

    sporeCloud(pb, 0, 0.18, 0, 0.92, 0.4, 0.92, Math.min(90, 18 + trips.length), 0.22, 0.2, -8.64e15, mulberry32(seed ^ 0x51ed));

    return {
      points: pb.build(),
      lines: lb.build(),
      bounds: { min: [-1.08, -0.08, -1.04], max: [1.08, maxY + 0.08, 1.04] },
      camera: { azimuthDeg: 24, polarDeg: 52, distanceMul: 1.72 },
      aggregate: false,
      hits,
    };
  },
};
