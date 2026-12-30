import { formatReadout } from '../preset';
import type { Hit, PresetDef, PresetScene, Vec3 } from '../types';
import { LineBuilder, PointBuilder, regionMap, timeSpan } from './shared';
import { bloom, leavesAlong, polyline, sporeCloud, stemPoints, TAU, vNorm } from '../flora';
import { mulberry32 } from '../../util/seeded';
import { hubCrowding, spreadEndpoints, type EndpointAnchor } from '../clusterLayout';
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

    // Phase 1J: hub / corridor exports (many rides sharing a pickup or drop-off point) get their
    // endpoints de-overlapped on a golden-angle disc per hub, so vines fan out from the stop and
    // drop-off flowers read as a bed around it instead of one white pile.
    const pickAnchors: Array<EndpointAnchor | null> = new Array(trips.length).fill(null);
    const dropAnchors: Array<EndpointAnchor | null> = new Array(trips.length).fill(null);
    for (let i = 0; i < trips.length; i += 1) {
      const t = trips[i];
      if (t.t0 > cutoff || !spatial(t)) continue;
      const panel = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
      const [x0, z0] = panel.project(t.lat0 as number, t.lng0 as number);
      const [x1, z1] = panel.project(t.lat1 as number, t.lng1 as number);
      const scale = Math.min(panel.hw, panel.hh) / 0.92;
      const base = {
        panel: regions.panelOf[i] ?? 0, scale,
        minX: panel.cx - panel.hw * 0.97, maxX: panel.cx + panel.hw * 0.97,
        minZ: panel.cz - panel.hh * 0.97, maxZ: panel.cz + panel.hh * 0.97,
      };
      pickAnchors[i] = { ...base, x: x0, z: z0 };
      dropAnchors[i] = { ...base, x: x1, z: z1 };
    }
    const pickSpread = spreadEndpoints(pickAnchors);
    const dropSpread = spreadEndpoints(dropAnchors);

    for (let i = 0; i < trips.length; i += 1) {
      const t = trips[i];
      if (t.t0 > cutoff || !spatial(t)) continue;
      const detailed = i % stride === 0 || i === topIndex;
      const panel = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
      const [x0, z0] = pickSpread.pts[i] ?? panel.project(t.lat0 as number, t.lng0 as number);
      const [x1, z1] = dropSpread.pts[i] ?? panel.project(t.lat1 as number, t.lng1 as number);
      const pickCrowd = hubCrowding(pickSpread.counts[i]);
      const dropCrowd = hubCrowding(dropSpread.counts[i]);
      const scale = Math.min(panel.hw, panel.hh) / 0.92;
      const u = span === 0 ? 0.5 : (t.t0 - tMin) / span;
      const rank = t.fareRank ?? 0;
      const kmNorm = Math.max(0, Math.min(1, (t.km ?? 0) / 45));
      const accent = i === topIndex ? 1 : 0;
      const baseY = 0.02 + 0.20 * u * (0.55 + 0.45 * scale);
      const arch = (0.10 + 0.20 * kmNorm + 0.07 * rank) * (0.55 + 0.45 * scale);
      const sway = Math.max(0.035, Math.min(0.11, Math.hypot(x1 - x0, z1 - z0) * 0.16)) * (0.8 + 0.25 * rank);
      const densityB = Math.min(1, 1.55 / Math.sqrt(Math.max(1, trips.length / 22)));
      const b = (0.34 + 0.38 * rank + 0.09 * kmNorm) * densityB * dropCrowd.bright;
      if (!detailed) {
        // Every ride still grows its own vine and hit; only leaf and flower detail is sampled in huge exports.
        const simple = stemPoints([x0, baseY, z0], [x1, baseY, z1], arch, sway, seed * 0.37 + i * 0.61, 4);
        polyline(lb, simple, b * 0.55, b * 0.4, accent * 0.45, t.t0);
        pb.add(x0, baseY, z0, (0.5 + 0.2 * rank) * pickCrowd.bright, accent, t.t0);
        pb.add(x1, baseY, z1, (0.55 + 0.2 * rank) * dropCrowd.bright, accent, t.t0);
        hits.push({ key: i, t: t.t0, a: [x0, baseY, z0], b: [x1, baseY, z1], tripIndex: i });
        if (baseY + arch > maxY) maxY = baseY + arch;
        continue;
      }
      const stem = stemPoints([x0, baseY, z0], [x1, baseY, z1], arch, sway, seed * 0.37 + i * 0.61, 8);
      polyline(lb, stem, b * 0.9, b * 0.68, accent * 0.45, t.t0);
      leavesAlong(lb, stem, leafCount, (0.068 + 0.026 * kmNorm) * scale, b * 0.95, accent * 0.35, t.t0, seed + i, 0.24, 0.84);

      const rng = mulberry32((i + 1) * 2654435761 + seed);
      const rootCount = pickSpread.counts[i] > 12 ? 1 : 3;
      for (let k = 0; k < rootCount; k++) {
        const a = rng() * TAU;
        const rl = (0.025 + 0.028 * rng()) * scale;
        lb.add(x0, baseY, z0, x0 + Math.cos(a) * rl, baseY * 0.4, z0 + Math.sin(a) * rl, b * 0.34, 0, t.t0);
      }
      pb.add(x0, baseY, z0, (0.68 + 0.25 * rank) * pickCrowd.bright, accent, t.t0);

      const petalCount = 3 + Math.round(rank * 3);
      const bloomR = (0.040 + 0.055 * kmNorm + 0.030 * rank) * scale * dropCrowd.size;
      const normal: Vec3 = vNorm([0.18 * Math.cos(i * 1.7), 1, 0.18 * Math.sin(i * 1.7)]);
      bloom(lb, pb, x1, baseY, z1, normal, bloomR, petalCount, layers, (0.46 + 0.26 * rank), accent || (rank > 0.78 ? 0.35 : 0), t.t0, i * 0.9 + seed, 0.24, pollen);
      if (baseY + arch > maxY) maxY = baseY + arch;

      hits.push({ key: i, t: t.t0, a: [x0, baseY, z0], b: [x1, baseY, z1], tripIndex: i });
    }

    // Phase 1K: small ground sprigs (stem + leaves + bud) fill the soil between routes so the
    // field never reads as empty ground around sparse or hub-clustered data.
    const sprigRng = mulberry32((seed ^ 0x5b1f9) >>> 0);
    regions.panels.forEach((panel) => {
      const want = 22;
      for (let k = 0; k < want; k++) {
        const x = panel.cx + (sprigRng() * 2 - 1) * panel.hw * 0.93;
        const z = panel.cz + (sprigRng() * 2 - 1) * panel.hh * 0.93;
        const h = 0.10 + 0.2 * sprigRng();
        const tip: Vec3 = [x + (sprigRng() - 0.5) * 0.12, 0.02 + h, z + (sprigRng() - 0.5) * 0.12];
        const st = stemPoints([x, 0.015, z], tip, h * 0.14, 0.04, k + seed, 4);
        polyline(lb, st, 0.18 + 0.1 * sprigRng(), 0.13, 0.04, -8.64e15);
        leavesAlong(lb, st, 2, 0.032 + 0.02 * sprigRng(), 0.2, 0.06, -8.64e15, k + seed, 0.24, 0.76);
        bloom(lb, pb, tip[0], tip[1], tip[2], vNorm([0.1 * Math.cos(k), 1, 0.1 * Math.sin(k)]), 0.024 + 0.02 * sprigRng(), 5, 1, 0.34 + 0.14 * sprigRng(), 0.12, -8.64e15, k * 0.8 + seed, 0.2, false);
      }
    });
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
