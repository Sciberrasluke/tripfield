import { formatReadout } from '../preset';
import type { Hit, PresetDef, PresetScene, Vec3 } from '../types';
import { LineBuilder, PointBuilder, WEEKDAYS, pad2 } from './shared';
import { bloom, growthRing, leafOn, polyline, stemPoints, TAU, vNorm } from '../flora';
import { mulberry32 } from '../../util/seeded';

const LEGEND = 'seven wreath rings = weekdays · petals = hours · stem height = km · tallest bloom glows';
const HOURS = Array.from({ length: 24 }, (_, h) => {
  const a = (h / 24) * TAU;
  return { s: Math.sin(a), c: Math.cos(a) };
});

/**
 * BLOOMCLOCK (canonical, id clock): a floral clock. Seven wobbly weekday wreaths carry one
 * flower per occupied weekday-hour cell; stem height is the distance travelled in that hour,
 * petal count grows with it, and the busiest hour opens in accent. Full 168-cell scaffold always
 * stands, so even two rides read as a living dial. Aggregate.
 */
export const clock: PresetDef = {
  id: 'clock',
  name: 'trips.bloomclock',
  legend: LEGEND,
  aggregate: true,
  voice: 'clock',
  readout: formatReadout,
  build(trips, cutoff): PresetScene {
    const vals = new Array<number>(7 * 24).fill(0);
    for (const t of trips) {
      if (t.t0 > cutoff) continue;
      if (t.weekday < 0 || t.weekday > 6 || t.hour < 0 || t.hour > 23) continue;
      vals[t.weekday * 24 + t.hour] += t.km ?? 0;
    }
    let max = 0;
    let peak = -1;
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] > max) { max = vals[i]; peak = i; }
    }

    const lb = new LineBuilder();
    const pb = new PointBuilder();
    const hits: Hit[] = [];
    const datum = -8.64e15;
    const r0 = 0.34;
    const dr = 0.094;

    // Seven vine wreaths, one per weekday, plus 24 grass hour ticks around the rim.
    for (let d = 0; d < 7; d++) {
      const rr = r0 + dr * d;
      growthRing(lb, 0, 0, 0, rr, 0.008, mulberry32(seedRing(d)), d === 6 ? 0.2 : 0.13, 0, datum, 56);
    }
    for (let h = 0; h < 24; h++) {
      const { s, c } = HOURS[h];
      const outer = h % 6 === 0 ? 1.04 : 0.98;
      const len = h % 6 === 0 ? 0.16 : 0.08;
      lb.add(r0 * s, 0, -r0 * c, outer * s, 0, -outer * c, 0.07, 0, datum);
      // Little leaning grass ticks.
      const sweep = ((h / 24) * TAU) + 0.2;
      lb.add(outer * s, 0, -outer * c, (outer + len * 0.5) * s + Math.cos(sweep) * 0.026, len * 0.62, -(outer + len * 0.5) * c - Math.sin(sweep) * 0.026, h % 6 === 0 ? 0.34 : 0.16, 0, datum);
    }
    // Seed dot at the heart of the dial.
    pb.add(0, 0.01, 0, 0.7, 1, datum);

    if (max > 0) {
      for (let d = 0; d < 7; d++) {
        const rr = r0 + dr * d;
        for (let h = 0; h < 24; h++) {
          const val = vals[d * 24 + h];
          if (val <= 0) continue;
          const { s, c } = HOURS[h];
          const bx = rr * s;
          const bz = -rr * c;
          const ratio = val / max;
          const hgt = 0.055 + 0.56 * Math.pow(ratio, 0.7);
          const accent = d * 24 + h === peak ? 1 : 0;
          const base: Vec3 = [bx, 0.005, bz];
          const tip: Vec3 = [bx, 0.005 + hgt, bz];
          const stem = stemPoints(base, tip, hgt * 0.08, 0.018, d * 0.8 + h, 5);
          polyline(lb, stem, 0.34 + 0.4 * ratio, 0.24 + 0.3 * ratio, accent, datum);
          // One leaf per stem, fanned outward from the dial.
          const lf = stem[Math.max(1, Math.floor(stem.length * 0.45))];
          const outDir = vNorm([bx, 0.22, bz]);
          const side = vNorm([-c, 0.1, -s]);
          leafOn(lb, lf, outDir, side, 0.045 + 0.055 * ratio, 0.016 + 0.02 * ratio, 0.06, 0.36 + 0.34 * ratio, accent * 0.4, datum, 0, 3);
          // Flower at the tip, facing up and slightly outward.
          const petals = 3 + Math.round(ratio * 3);
          const normal = vNorm([bx * 0.28, 1, bz * 0.28]);
          bloom(lb, pb, tip[0], tip[1], tip[2], normal, 0.038 + 0.058 * Math.pow(ratio, 0.7), petals, ratio > 0.45 ? 2 : 1, 0.56 + 0.38 * ratio, accent || (ratio > 0.86 ? 0.6 : 0), datum, d * 0.7 + h * 0.37, 0.24, ratio > 0.25);
          pb.add(tip[0], tip[1] + 0.006, tip[2], 0.75 + 0.25 * ratio, accent, datum);
          hits.push({
            key: d * 24 + h, t: datum, a: base, b: tip,
            text: `${WEEKDAYS[d]} ${pad2(h)}:00 UTC · ${val.toFixed(1)} KM`,
          });
        }
      }
    }

    return {
      points: pb.build(), lines: lb.build(),
      bounds: { min: [-1.12, -0.02, -1.12], max: [1.12, 0.7, 1.12] },
      camera: { azimuthDeg: 24, polarDeg: 48, distanceMul: 1.9 },
      aggregate: true,
      hits,
    };
  },
};

function seedRing(d: number): number {
  return 101 + d * 17;
}
