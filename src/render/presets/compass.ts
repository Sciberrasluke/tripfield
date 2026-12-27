import { formatReadout } from '../preset';
import type { Hit, PresetDef, PresetScene } from '../types';
import { LineBuilder, PointBuilder, timeSpan } from './shared';
import { basisFromDir, growthRing, leafOn, seedHead, TAU, vAdd, vMul, vNorm } from '../flora';
import { mulberry32 } from '../../util/seeded';
import type { Trip } from '../../data/types';

const LEGEND = 'each petal = one ride · bearing = direction, hour = lift · length = km · core = seed head';
const DEG = Math.PI / 180;

function valid(t: Trip, cutoff: number): boolean {
  return t.t0 <= cutoff
    && t.lat0 !== null && t.lng0 !== null && t.lat1 !== null && t.lng1 !== null
    && t.bearing !== null && t.km !== null;
}

/**
 * HELIOTROPE (canonical, id compass): a single great xenoflora bloom. Every ride grows one petal
 * from the seed core in its true 3D direction: bearing becomes azimuth, local pickup hour lifts
 * it like the sun, distance sets petal length and fare rank sets glow. Wreath rings and 24 grass
 * hour ticks frame the bloom.
 */
export const compass: PresetDef = {
  id: 'compass',
  name: 'trips.heliotrope',
  legend: LEGEND,
  aggregate: false,
  voice: 'compass',
  readout: formatReadout,
  build(trips, cutoff): PresetScene {
    const { tMin } = timeSpan(trips);
    const datum = tMin;
    const included = trips
      .map((trip, tripIndex) => ({ trip, tripIndex }))
      .filter((x) => valid(x.trip, cutoff));

    const kms = included.map((x) => x.trip.km as number).sort((a, b) => a - b);
    let topPos = -1;
    let topRank = -Infinity;
    included.forEach((x, pos) => {
      const rank = x.trip.fareRank;
      if (rank !== null && rank > topRank) { topRank = rank; topPos = pos; }
    });

    const lb = new LineBuilder();
    const pb = new PointBuilder();
    const hits: Hit[] = [];
    const rng = mulberry32(0x9e3779b1);

    // Seed core.
    seedHead(lb, pb, 0, 0, 0, 0.17, 24, 0.55, 0.4, datum, rng, false);
    pb.add(0, 0, 0, 0.95, 1, datum);

    // Wreath rings and grass hour ticks around the horizon.
    growthRing(lb, 0, 0, 0, 1.06, 0.035, mulberry32(11), 0.18, 0, datum, 56);
    growthRing(lb, 0, 0, 0, 1.14, 0.04, mulberry32(12), 0.08, 0, datum, 56);
    for (let h = 0; h < 24; h++) {
      const a = (h / 24) * TAU;
      const r0 = 1.12;
      const len = h % 6 === 0 ? 0.16 : 0.09;
      const bend = 0.035;
      const x = Math.sin(a), z = -Math.cos(a);
      const sweep = a + 0.12;
      lb.add(x * r0, 0, z * r0, x * (r0 + len * 0.55) + Math.cos(sweep) * bend, len * 0.6, z * (r0 + len * 0.55) - Math.sin(sweep) * bend, h % 6 === 0 ? 0.42 : 0.2, 0, datum);
      lb.add(x * (r0 + len * 0.55) + Math.cos(sweep) * bend, len * 0.6, z * (r0 + len * 0.55) - Math.sin(sweep) * bend, x * (r0 + len) + Math.cos(a) * 0.02, len, z * (r0 + len) - Math.sin(a) * 0.02, h % 6 === 0 ? 0.28 : 0.13, 0, datum);
    }

    // In huge exports, draw a balanced sample and always keep the top fare.
    const stride = Math.max(1, Math.ceil(included.length / 900));
    const sortedKm = kms;
    const lowerBound = (target: number): number => {
      let lo = 0, hi = sortedKm.length;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (sortedKm[mid] < target) lo = mid + 1; else hi = mid; }
      return lo;
    };
    const upperBound = (target: number): number => {
      let lo = 0, hi = sortedKm.length;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (sortedKm[mid] <= target) lo = mid + 1; else hi = mid; }
      return lo;
    };
    included.forEach(({ trip, tripIndex }, pos) => {
      if (pos % stride !== 0 && pos !== topPos) return;
      const km = trip.km as number;
      const matches = lowerBound(km);
      const equal = upperBound(km) - matches;
      const kmRank = (matches + 0.5 * equal) / Math.max(1, kms.length);
      const len = 0.26 + 0.78 * kmRank;
      const b = (trip.bearing as number) * DEG;
      const hour = ((Number.isFinite(trip.hour) ? trip.hour : 0) % 24 + 24) % 24;
      const el = Math.sin(((hour - 6) / 24) * TAU) * 55 * DEG;
      const ce = Math.cos(el);
      const dir = vNorm([Math.sin(b) * ce, Math.sin(el), -Math.cos(b) * ce]);
      const base = vMul(dir, 0.13);
      const [side] = basisFromDir(dir);
      const rank = trip.fareRank ?? 0;
      const accent = pos === topPos ? 1 : 0;
      const bright = 0.44 + 0.48 * rank;
      // Every petal is a cupped leaf-blade with veining, tinted by its direction so the bloom reads as one organism.
      const petalSide = vAdd(vMul(side, 0.92), vMul(dir, 0.08));
      leafOn(lb, base, dir, petalSide, len, len * (0.17 + 0.10 * rank), 0.14 + 0.06 * Math.sin(pos), bright, accent || (rank > 0.86 ? 0.35 : 0), trip.t0, 1, 6);
      // A companion stamen thread and pollen-fleck tip.
      const tip = vAdd(base, vMul(dir, len));
      lb.add(base[0], base[1], base[2], tip[0], tip[1], tip[2], bright * 0.34, accent * 0.4, trip.t0);
      pb.add(tip[0], tip[1], tip[2], 0.78 + 0.2 * rank, accent, trip.t0);
      pb.add(tip[0] - dir[0] * len * 0.16, tip[1] - dir[1] * len * 0.16, tip[2] - dir[2] * len * 0.16, 0.32 + 0.3 * rank, 0, trip.t0);
      const bearing = ((trip.bearing as number) % 360 + 360) % 360;
      hits.push({ key: tripIndex, t: trip.t0, a: [0, 0, 0], b: tip, tripIndex, ray: true, text: `BEARING ${Math.round(bearing)}°` });
    });

    return {
      points: pb.build(), lines: lb.build(),
      bounds: { min: [-1.3, -1.3, -1.3], max: [1.3, 1.3, 1.3] },
      camera: { azimuthDeg: 24, polarDeg: 54, distanceMul: 1.86 },
      aggregate: false,
      hits,
    };
  },
};
