import { formatReadout } from '../preset';
import type { Hit, PresetDef, PresetScene } from '../types';
import { LineBuilder, PointBuilder, timeSpan } from './shared';
import { bloom, growthRing, leafOn, sporeCloud, vNorm } from '../flora';
import { mulberry32 } from '../../util/seeded';

const LEGEND = 'each ring = one ride · ring width = distance · outer edge = total so far · glowing bloom = longest ride';
const GOLDEN = 2.399963229728653;

/**
 * RINGS (canonical, id odo): a glowing tree-ring cut of the whole travel history. Every ride
 * grows the radius by its distance share; each ring wobbles like real wood and carries a tiny
 * leaf at its own bearing. The outer edge is the total distance so far, and the longest ride
 * blooms in accent. As the cutoff advances the stump visibly grows outward.
 */
export const odo: PresetDef = {
  id: 'odo',
  name: 'trips.rings',
  legend: LEGEND,
  aggregate: false,
  voice: 'odo',
  readout: formatReadout,
  build(trips, cutoff, seed): PresetScene {
    const { tMin } = timeSpan(trips);
    const datum = tMin;
    let kmTotal = 0;
    let longestIdx = -1;
    let longestKm = -1;
    for (let i = 0; i < trips.length; i++) {
      const km = trips[i].km ?? 0;
      kmTotal += km;
      if (trips[i].km !== null && km > longestKm) { longestKm = km; longestIdx = i; }
    }
    const included = trips
      .map((trip, tripIndex) => ({ trip, tripIndex }))
      .filter((x) => x.trip.t0 <= cutoff && x.trip.km !== null)
      .sort((a, b) => a.trip.t0 - b.trip.t0 || a.tripIndex - b.tripIndex);

    const lb = new LineBuilder();
    const pb = new PointBuilder();
    const hits: Hit[] = [];

    // Seed heart and faint scaffold so an empty or one-trip export still reads as a growing disc.
    pb.add(0, 0.01, 0, 0.92, 1, datum);
    growthRing(lb, 0, 0, 0, 0.065, 0.05, mulberry32(seed + 3), 0.5, 0.5, datum, 26);
    sporeCloud(pb, 0, 0.08, 0, 0.95, 0.1, 0.95, 34, 0.22, 0.18, datum, mulberry32((seed ^ 0xbeef) >>> 0));

    // Soft medullary rays fanning from the pith.
    for (let k = 0; k < 9; k++) {
      const a = k * GOLDEN + seed * 0.13;
      const len = 0.2 + 0.45 * ((k * 7) % 9) / 9;
      lb.add(Math.cos(a) * 0.06, 0.004, Math.sin(a) * 0.06, Math.cos(a) * len, 0.004, Math.sin(a) * len, 0.1, 0, datum);
    }

    let cum = 0;
    let prevCum = 0;
    let prevFrac = 0;
    const drawnStep = Math.max(1, Math.ceil(included.length / 160));
    const rng = mulberry32((seed ^ 0x51f15e) >>> 0);
    const outerR = 0.94;
    for (let idx = 0; idx < included.length; idx++) {
      const { trip, tripIndex } = included[idx];
      const km = trip.km as number;
      cum += km;
      const frac = kmTotal > 0 ? Math.min(1, cum / kmTotal) : included.length > 0 ? (idx + 1) / included.length : 0;
      if (idx % drawnStep !== 0 && tripIndex !== longestIdx && idx !== included.length - 1) { prevCum = cum; continue; }
      const r = 0.075 + outerR * Math.sqrt(Math.max(0.0002, frac));
      const rPrev = 0.075 + outerR * Math.sqrt(Math.max(0.0002, prevFrac));
      const rank = trip.fareRank ?? 0;
      const accent = tripIndex === longestIdx ? 1 : 0;
      const densityB = Math.min(1, 1.55 / Math.sqrt(Math.max(1, included.length / 24)));
      const bright = (0.34 + 0.42 * rank + 0.08 * (km / Math.max(1, kmTotal))) * densityB;
      growthRing(lb, 0, 0, 0, r, 0.017, rng, bright, accent, trip.t0, 44);
      // A little leaf-bud on each ring at its own golden angle.
      const a = idx * GOLDEN + seed * 0.1;
      const px = Math.cos(a) * r, pz = Math.sin(a) * r;
      const outward = vNorm([Math.cos(a), 0.34, Math.sin(a)]);
      const side = vNorm([-Math.sin(a), 0.12, Math.cos(a)]);
      const leafLen = 0.036 + 0.032 * rank + 0.018 * (km / Math.max(1, kmTotal));
      leafOn(lb, [px, 0.022 + 0.012 * frac, pz], outward, side, leafLen, leafLen * 0.36, 0.08, 0.5 + 0.32 * rank, accent * 0.7, trip.t0, 0, 4);
      pb.add(px, 0.03, pz, 0.46 + 0.3 * rank, accent, trip.t0);
      if (accent) {
        bloom(lb, pb, px, 0.05, pz, [Math.cos(a) * 0.2, 1, Math.sin(a) * 0.2], 0.085, 6, 2, 0.9, 1, trip.t0, idx * 0.8 + seed, 0.24, true);
      }
      const a0 = idx * GOLDEN + seed * 0.1 + 1.1;
      hits.push({
        key: tripIndex, t: trip.t0,
        a: [Math.cos(a0) * rPrev, 0.006, Math.sin(a0) * rPrev],
        b: [Math.cos(a0) * r, 0.006, Math.sin(a0) * r],
        tripIndex,
      });
      prevCum = cum;
      prevFrac = frac;
    }

    // Outer bark rim up to the revealed total (always visible as a soft edge if empty).
    const rimFrac = kmTotal > 0 ? Math.min(1, cum / kmTotal) : 0;
    const rimR = 0.075 + outerR * Math.sqrt(Math.max(0.02, rimFrac));
    growthRing(lb, 0, 0, 0, rimR + 0.012, 0.012, mulberry32(seed + 9), 0.3, 0.12, datum, 48);
    void prevCum;

    return {
      points: pb.build(), lines: lb.build(),
      bounds: { min: [-1.1, -0.04, -1.1], max: [1.1, 1.18, 1.1] },
      camera: { azimuthDeg: 22, polarDeg: 40, distanceMul: 1.72 },
      aggregate: false,
      hits,
    };
  },
};
