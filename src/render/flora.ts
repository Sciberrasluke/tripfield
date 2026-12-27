/**
 * Biome marks: organic flora primitives shared by the six views and their art-type variants.
 * Pure geometry only (LineBuilder / PointBuilder), no DOM or Three.js. Everything is built from
 * luminous stems, leaves, petals, fronds, spores and growth rings so every view reads as one
 * living terrarium grown from travel data.
 */
import type { LineBuilder, PointBuilder } from './presets/shared';
import type { Vec3 } from './types';

export const TAU = Math.PI * 2;

export function vAdd(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function vSub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function vMul(a: Vec3, s: number): Vec3 { return [a[0] * s, a[1] * s, a[2] * s]; }
export function vLen(a: Vec3): number { return Math.hypot(a[0], a[1], a[2]) || 1e-6; }
export function vNorm(a: Vec3): Vec3 { const l = vLen(a); return [a[0] / l, a[1] / l, a[2] / l]; }
export function vCross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function vLerp(a: Vec3, b: Vec3, f: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Orthonormal basis (u, v) spanning the plane with normal n. */
export function basisFromNormal(n: Vec3): [Vec3, Vec3, Vec3] {
  const nn = vNorm(n);
  const ref: Vec3 = Math.abs(nn[1]) < 0.88 ? [0, 1, 0] : [1, 0, 0];
  const u = vNorm(vCross(nn, ref));
  const v = vCross(nn, u);
  return [u, v, nn];
}
/** Basis around a direction: u is a stable side vector, v is the up/normal candidate. */
export function basisFromDir(dir: Vec3): [Vec3, Vec3, Vec3] {
  const d = vNorm(dir);
  const ref: Vec3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = vNorm(vCross(d, ref));
  const v = vCross(d, u);
  return [u, v, d];
}

export function polyline(
  lb: LineBuilder, pts: readonly Vec3[], b0: number, b1: number, accent: number, t: number,
): void {
  for (let i = 1; i < pts.length; i++) {
    const f = i / (pts.length - 1);
    const b = b0 + (b1 - b0) * f;
    const a = pts[i - 1];
    const c = pts[i];
    lb.add(a[0], a[1], a[2], c[0], c[1], c[2], b, accent, t);
  }
}

/**
 * A single leaf or petal. `dir` is the growth direction, `side` its width axis, and `cup`
 * bends the blade along the (dir × side) normal for a translucent cupped surface.
 */
export function leafOn(
  lb: LineBuilder,
  base: Vec3,
  dir: Vec3,
  side: Vec3,
  length: number,
  width: number,
  cup: number,
  bright: number,
  accent: number,
  t: number,
  veins = 0,
  n = 6,
): void {
  const d = vNorm(dir);
  const s = vNorm(side);
  const nrm = vNorm(vCross(d, s));
  const left: Vec3[] = [];
  const right: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const w = width * Math.pow(Math.max(0, Math.sin(Math.PI * f)), 0.68);
    const along = vMul(d, length * f);
    const lift = cup * Math.sin(Math.PI * f) * length;
    const spine = vAdd(vAdd(base, along), vMul(nrm, lift));
    left.push(vAdd(spine, vMul(s, w)));
    right.push(vAdd(spine, vMul(s, -w)));
  }
  polyline(lb, left, bright * 0.82, bright * 1.12, accent, t);
  polyline(lb, right, bright * 0.62, bright * 0.95, accent, t);
  // Central vein.
  const rib: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const lift = cup * Math.sin(Math.PI * f) * length;
    rib.push(vAdd(vAdd(base, vMul(d, length * f)), vMul(nrm, lift)));
  }
  polyline(lb, rib, bright * 0.55, bright * 0.35, accent * 0.35, t);
  for (let k = 1; k <= veins; k++) {
    const f = k / (veins + 1);
    const w = width * Math.pow(Math.max(0, Math.sin(Math.PI * f)), 0.68) * 0.82;
    const lift = cup * Math.sin(Math.PI * f) * length;
    const from = vAdd(vAdd(base, vMul(d, length * f)), vMul(nrm, lift));
    const tipAt = Math.min(0.96, f + 0.16);
    const tipLift = cup * Math.sin(Math.PI * tipAt) * length;
    const toL = vAdd(vAdd(base, vMul(d, length * tipAt)), vMul(nrm, tipLift));
    const sl = vAdd(toL, vMul(s, w * 0.75));
    const sr = vAdd(toL, vMul(s, -w * 0.75));
    lb.add(from[0], from[1], from[2], sl[0], sl[1], sl[2], bright * 0.3, accent * 0.25, t);
    lb.add(from[0], from[1], from[2], sr[0], sr[1], sr[2], bright * 0.26, accent * 0.2, t);
  }
}

/** A flower head with layered cupped petals and a pollen centre. */
export function bloom(
  lb: LineBuilder, pb: PointBuilder,
  cx: number, cy: number, cz: number,
  normal: Vec3, radius: number,
  petals: number, layers: number,
  bright: number, accent: number, t: number,
  phase = 0, cup = 0.22, pollen = true,
): void {
  const [u, v, n] = basisFromNormal(normal);
  const base: Vec3 = [cx, cy, cz];
  const nl = Math.max(1, Math.min(3, Math.round(layers)));
  for (let l = 0; l < nl; l++) {
    const count = Math.max(3, Math.round(petals * (1 - l * 0.22)));
    const len = radius * (1 - l * 0.23);
    const wid = len * (0.44 - l * 0.06);
    const lb_ = bright * (1 - l * 0.16);
    for (let i = 0; i < count; i++) {
      const a = phase + l * (0.7 / Math.max(1, petals)) + (i / count) * TAU;
      const dir = vAdd(vMul(u, Math.cos(a)), vMul(v, Math.sin(a)));
      const side = vAdd(vMul(u, -Math.sin(a)), vMul(v, Math.cos(a)));
      const d0 = vAdd(vMul(dir, 0.82), vMul(n, 0.16));
      const s0 = vNorm(vAdd(side, vMul(n, 0.11 * Math.sin(a * 2))));
      leafOn(lb, vAdd(base, vMul(dir, radius * 0.04)), d0, s0, len, wid, cup, lb_, accent * (0.55 + 0.45 * (l === 0 ? 1 : 0.4)), t, 0, 5);
    }
  }
  if (pollen) {
    const dots = Math.max(5, Math.min(18, Math.round(petals * 2)));
    for (let i = 0; i < dots; i++) {
      const a = (i / dots) * TAU + phase;
      const rr = radius * (0.08 + 0.11 * ((i * 7) % 5) / 5);
      const nudge = vMul(n, radius * 0.08);
      pb.add(cx + u[0] * Math.cos(a) * rr + v[0] * Math.sin(a) * rr + nudge[0],
        cy + u[1] * Math.cos(a) * rr + v[1] * Math.sin(a) * rr + nudge[1],
        cz + u[2] * Math.cos(a) * rr + v[2] * Math.sin(a) * rr + nudge[2],
        0.62 + 0.35 * bright, accent, t);
    }
    pb.add(cx + n[0] * radius * 0.1, cy + n[1] * radius * 0.1, cz + n[2] * radius * 0.1, 0.7 + 0.3 * bright, accent, t);
  }
}

/** Curved stem from a to b with an arch and gentle lateral S-sway. */
export function stemPoints(
  a: Vec3, b: Vec3, lift: number, sway: number, phase = 0, segs = 8,
): Vec3[] {
  const pts: Vec3[] = [];
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const horiz = Math.hypot(dx, dz);
  const nx = horiz > 1e-6 ? -dz / horiz : 1;
  const nz = horiz > 1e-6 ? dx / horiz : 0;
  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const env = Math.sin(Math.PI * f);
    const s = sway * env * Math.sin(Math.PI * 2 * f + phase) + sway * 0.3 * env * Math.sin(Math.PI * 4 * f + phase * 1.7);
    pts.push([
      a[0] + dx * f + nx * s,
      a[1] + dy * f + lift * env + Math.sin(Math.PI * f) * Math.abs(sway) * 0.12,
      a[2] + dz * f + nz * s,
    ]);
  }
  return pts;
}

/** Add alternating leaves along an existing polyline. */
export function leavesAlong(
  lb: LineBuilder, pts: readonly Vec3[],
  count: number, leafLen: number, bright: number, accent: number, t: number, seed = 0, start = 0.18, end = 0.9,
): void {
  if (pts.length < 2 || count <= 0) return;
  for (let k = 0; k < count; k++) {
    const f = start + (end - start) * ((k + 0.5) / count);
    const fi = f * (pts.length - 1);
    const i0 = Math.min(pts.length - 2, Math.floor(fi));
    const local = fi - i0;
    const p = vLerp(pts[i0], pts[i0 + 1], local);
    const tangent = vNorm(vSub(pts[i0 + 1], pts[i0]));
    const [u, v] = basisFromDir(tangent);
    const sideSign = k % 2 === 0 ? 1 : -1;
    const jitter = 0.82 + 0.28 * Math.sin(seed * 2.3 + k * 1.7);
    // Leaves fork away from the stem: mostly sideways, a little upward/forward.
    const dir = vNorm(vAdd(vAdd(vMul(u, sideSign * 0.86), vMul(v, 0.34)), vMul(tangent, 0.28)));
    const side = vNorm(vCross(tangent, dir));
    const scale = 1 - 0.42 * Math.pow(f, 1.6);
    leafOn(lb, p, dir, side, leafLen * jitter * scale, leafLen * 0.32 * jitter * scale, 0.08, bright * (0.62 + 0.28 * Math.sin(k * 1.3 + seed)), accent * 0.35, t, 0, 4);
  }
}

/** A fern frond: arcing rachis with paired pinnae that shorten toward the tip. */
export function frond(
  lb: LineBuilder, pb: PointBuilder,
  base: Vec3, dir: Vec3, up: Vec3, length: number, arch: number,
  pinnae: number, bright: number, accent: number, t: number, seed = 0, curl = 0,
): void {
  const d = vNorm(dir);
  const u = vNorm(up);
  const side = vNorm(vCross(d, u));
  const pts: Vec3[] = [];
  const n = 10;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const h = arch * Math.sin(Math.PI * f * 0.86) + curl * f * f * f;
    const back = arch * 0.18 * f * f;
    pts.push(vAdd(base, vAdd(vAdd(vMul(d, length * (f - back * 0.3)), vMul(u, length * h)), vMul(side, Math.sin(f * 3.1 + seed) * length * 0.035))));
  }
  polyline(lb, pts, bright * 0.72, bright * 0.42, accent * 0.3, t);
  for (let k = 1; k <= pinnae; k++) {
    const f = 0.12 + 0.82 * (k / (pinnae + 1));
    const fi = f * n;
    const i0 = Math.min(n - 1, Math.floor(fi));
    const p = vLerp(pts[i0], pts[i0 + 1], fi - i0);
    const tangent = vNorm(vSub(pts[i0 + 1], pts[i0]));
    const b = basisFromDir(tangent);
    const plen = length * 0.30 * (1 - 0.68 * f) * (0.82 + 0.25 * Math.sin(seed + k * 1.9));
    for (const sign of [-1, 1]) {
      const ldir = vNorm(vAdd(vAdd(vMul(b[0], sign * 0.82), vMul(b[1], 0.32)), vMul(tangent, 0.42)));
      const lside = vNorm(vCross(tangent, ldir));
      leafOn(lb, p, ldir, lside, plen, plen * 0.26, 0.05, bright * (0.48 + 0.34 * (1 - f)), accent * 0.32, t, 1, 4);
    }
  }
  const tip = pts[n];
  pb.add(tip[0], tip[1], tip[2], 0.55 + 0.35 * bright, accent, t);
}

/** A hanging botanical bell or trumpet bloom facing downward. */
export function bellFlower(
  lb: LineBuilder, pb: PointBuilder, at: Vec3, dir: Vec3, length: number, width: number,
  bright: number, accent: number, t: number, seed = 0,
): void {
  const d = vNorm(dir);
  const [u, v] = basisFromDir(d);
  const base = at;
  const mouth: Vec3[] = [];
  const n = 7;
  const rim: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const flare = 0.78 + 0.22 * Math.sin(a * 3 + seed);
    rim.push(vAdd(vAdd(base, vMul(d, length)), vAdd(vMul(u, Math.cos(a) * width * flare), vMul(v, Math.sin(a) * width * flare))));
  }
  for (let i = 0; i < n; i++) {
    const r = rim[i];
    mouth.push(r);
    lb.add(base[0], base[1], base[2], r[0], r[1], r[2], bright * 0.55, accent * 0.45, t);
    const r2 = rim[(i + 1) % n];
    lb.add(r[0], r[1], r[2], r2[0], r2[1], r2[2], bright * 0.5, accent * 0.4, t);
  }
  pb.add(base[0] + d[0] * length, base[1] + d[1] * length, base[2] + d[2] * length, 0.55 + 0.3 * bright, accent, t);
}

/** A dandelion / allium seed head: spherical spokes with tufted tips. */
export function seedHead(
  lb: LineBuilder, pb: PointBuilder, cx: number, cy: number, cz: number, radius: number,
  spokes: number, bright: number, accent: number, t: number, rng: () => number, hemisphere = false,
): void {
  for (let i = 0; i < spokes; i++) {
    const y = hemisphere ? rng() : rng() * 2 - 1;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    const a = rng() * TAU;
    const dir: Vec3 = [Math.cos(a) * rr, hemisphere ? Math.abs(y) : y, Math.sin(a) * rr];
    const len = radius * (0.72 + 0.32 * rng());
    const tip = vAdd([cx, cy, cz], vMul(dir, len));
    lb.add(cx, cy, cz, tip[0], tip[1], tip[2], bright * 0.42, accent * 0.4, t);
    const [u, v] = basisFromDir(dir);
    for (let k = 0; k < 3; k++) {
      const a2 = (k / 3) * TAU + i;
      const tuft = vAdd(tip, vAdd(vMul(u, Math.cos(a2) * radius * 0.11), vMul(v, Math.sin(a2) * radius * 0.11)));
      lb.add(tip[0], tip[1], tip[2], tuft[0], tuft[1], tuft[2], bright * 0.36, accent * 0.35, t);
    }
    pb.add(tip[0], tip[1], tip[2], 0.56 + 0.25 * rng(), accent, t);
  }
  pb.add(cx, cy, cz, 0.8, accent, t);
}

/** Exponentially branching mycelium / root system on the ground plane. */
export function rootSystem(
  lb: LineBuilder, pb: PointBuilder, x0: number, z0: number, x1: number, z1: number,
  yBase: number, bright: number, accent: number, t: number, rng: () => number, depth = 2, wiggle = 0.09,
): void {
  const grow = (ax: number, az: number, bx: number, bz: number, y: number, d: number, b: number, width: number): void => {
    const segs = d > 0 ? 5 : 7;
    const dx = bx - ax, dz = bz - az;
    const dist = Math.hypot(dx, dz);
    const nx = dist > 1e-6 ? -dz / dist : 1;
    const nz = dist > 1e-6 ? dx / dist : 0;
    const pts: Vec3[] = [];
    const phase = rng() * TAU;
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const off = Math.sin(Math.PI * f) * wiggle * Math.sin(f * 7 + phase) * width;
      pts.push([ax + dx * f + nx * off, y - 0.02 * Math.sin(Math.PI * f) + 0.008 * Math.sin(i * 2 + phase), az + dz * f + nz * off]);
    }
    polyline(lb, pts, b, b * (d > 0 ? 0.6 : 0.42), accent * (d > 0 ? 1 : 0.45), t);
    if (d > 0 && dist > 0.06) {
      const branches = depth >= 2 ? 2 : 1;
      for (let k = 0; k < branches; k++) {
        const f = 0.35 + 0.35 * rng();
        const ix = ax + dx * f + nx * (rng() - 0.5) * 0.2;
        const iz = az + dz * f + nz * (rng() - 0.5) * 0.2;
        const ang = Math.atan2(dz, dx) + (k === 0 ? 1 : -1) * (0.55 + 0.5 * rng()) + (rng() - 0.5) * 0.5;
        const bl = dist * (0.35 + 0.28 * rng());
        grow(ix, iz, ix + Math.cos(ang) * bl, iz + Math.sin(ang) * bl, y, d - 1, b * 0.55, 0.7);
      }
    }
    const tip = pts[pts.length - 1];
    pb.add(tip[0], tip[1], tip[2], 0.52 + 0.3 * b, accent * 0.7, t);
    if (d === 0 && rng() < 0.28) {
      pb.add(tip[0], tip[1] + 0.016, tip[2], 0.35, accent * 0.4, t);
    }
  };
  grow(x0, z0, x1, z1, yBase, depth, bright, 1);
}

/** A little alien tree: curved trunk, a few boughs, leaf crown and a flower. */
export function tree(
  lb: LineBuilder, pb: PointBuilder, x: number, z: number, height: number, crown: number,
  bright: number, accent: number, t: number, seed: number, flowering = true,
): void {
  const rng = seed;
  const r1 = (Math.sin(rng * 12.9898) * 43758.5453) % 1;
  const r2 = (Math.sin(rng * 78.233) * 12543.21) % 1;
  const leanX = (Math.abs(r1) - 0.5) * height * 0.28;
  const leanZ = (Math.abs(r2) - 0.5) * height * 0.28;
  const top: Vec3 = [x + leanX, height, z + leanZ];
  const trunk = stemPoints([x, 0, z], top, height * 0.04, height * 0.055, seed, 7);
  polyline(lb, trunk, bright * 0.8, bright * 0.55, accent * 0.25, t);
  const boughs = 3;
  for (let k = 0; k < boughs; k++) {
    const f = 0.48 + k * 0.15;
    const base = vLerp(trunk[0], trunk[trunk.length - 1], f);
    const a = seed * 1.7 + k * TAU / boughs + 0.4;
    const bl = crown * (0.62 + 0.22 * k);
    const tip: Vec3 = [base[0] + Math.cos(a) * bl, base[1] + height * 0.28 + 0.06, base[2] + Math.sin(a) * bl];
    const bp = stemPoints(base, tip, height * 0.09, 0.03, seed + k, 5);
    polyline(lb, bp, bright * 0.55, bright * 0.38, accent * 0.2, t);
    // Leaf sprays around bough tips.
    const [u0, v0] = basisFromDir(vNorm(vSub(tip, base)));
    for (let j = 0; j < 3; j++) {
      const aa = (j / 3) * TAU + seed + k;
      const d = vNorm(vAdd(vAdd(vMul(u0, Math.cos(aa) * 0.9), vMul(v0, Math.sin(aa) * 0.9)), [0, 0.45, 0]));
      leafOn(lb, tip, d, vNorm(vCross(d, [0, 1, 0])), crown * (0.42 + 0.16 * (j % 2)), crown * 0.14, 0.12, bright * 0.55, accent * 0.3, t, 1, 4);
    }
    if (flowering) {
      bloom(lb, pb, tip[0], tip[1] + 0.02, tip[2], [0, 1, 0.25], crown * 0.28, 4, 1, bright * 0.85, accent, t, seed + k, 0.24);
    }
  }
  // Crown leaves.
  for (let j = 0; j < 5; j++) {
    const aa = (j / 5) * TAU + seed;
    const d: Vec3 = [Math.cos(aa) * 0.9, 0.65, Math.sin(aa) * 0.9];
    leafOn(lb, top, d, vNorm(vCross(d, [0, 1, 0])), crown * (0.46 + 0.12 * (j % 2)), crown * 0.14, 0.12, bright * 0.6, accent * 0.32, t, 1, 4);
  }
  // Crown bloom.
  if (flowering) {
    bloom(lb, pb, top[0], top[1] + 0.03, top[2], [0, 1, 0], crown * 0.42, 5, 2, bright, accent, t, seed * 0.7, 0.26);
  }
  pb.add(top[0], top[1] + 0.04, top[2], 0.6 + 0.3 * bright, accent, t);
}

/** A luminous mushroom: curved stem, radial cap ribs, spots and spores. */
export function mushroom(
  lb: LineBuilder, pb: PointBuilder, x: number, z: number, height: number, radius: number,
  bright: number, accent: number, t: number, seed: number,
): void {
  const stem = stemPoints([x, 0, z], [x + 0.03 * Math.sin(seed), height, z + 0.03 * Math.cos(seed)], height * 0.08, height * 0.05, seed, 6);
  polyline(lb, stem, bright * 0.64, bright * 0.42, accent * 0.3, t);
  const top = stem[stem.length - 1];
  // Cap is a half-dome: ribs from apex to an elliptical rim.
  const rimSegs = 12;
  const ribs = 8;
  for (let i = 0; i <= rimSegs; i++) {
    const a = (i / rimSegs) * TAU;
    const rx = Math.cos(a) * radius;
    const rz = Math.sin(a) * radius;
    const rim: Vec3 = [top[0] + rx, top[1] - radius * 0.14, top[2] + rz];
    const apex: Vec3 = [top[0], top[1] + radius * 0.34, top[2]];
    const mid: Vec3 = [top[0] + rx * 0.66, top[1] + radius * 0.24 + 0.02 * Math.sin(a * 2), top[2] + rz * 0.66];
    lb.add(apex[0], apex[1], apex[2], mid[0], mid[1], mid[2], bright * 0.45, accent * 0.25, t);
    lb.add(mid[0], mid[1], mid[2], rim[0], rim[1], rim[2], bright * 0.58, accent * 0.45, t);
    const nextA = ((i + 1) / rimSegs) * TAU;
    lb.add(rim[0], rim[1], rim[2], top[0] + Math.cos(nextA) * radius, top[1] - radius * 0.14, top[2] + Math.sin(nextA) * radius, bright * 0.5, accent * 0.5, t);
  }
  for (let i = 0; i < ribs; i++) {
    const a = (i / ribs) * TAU + 0.3;
    const rr = radius * 0.94;
    const rim: Vec3 = [top[0] + Math.cos(a) * rr, top[1] - radius * 0.1, top[2] + Math.sin(a) * rr];
    const apex: Vec3 = [top[0], top[1] + radius * 0.34, top[2]];
    lb.add(apex[0], apex[1], apex[2], rim[0], rim[1], rim[2], bright * 0.28, accent * 0.2, t);
  }
  for (let i = 0; i < 7; i++) {
    const a = seed + i * 2.4;
    const rr = radius * (0.26 + 0.52 * ((i * 5) % 7) / 7);
    pb.add(top[0] + Math.cos(a) * rr, top[1] + radius * 0.28 - rr * 0.22, top[2] + Math.sin(a) * rr, 0.55 + 0.25 * bright, accent, t);
  }
}

/** Concentric wobbly growth rings (tree rings) around a centre on the XZ plane. */
export function growthRing(
  lb: LineBuilder, cx: number, cy: number, cz: number, radius: number, wobble: number,
  rng: () => number, bright: number, accent: number, t: number, segments = 40,
): void {
  const ph1 = rng() * TAU, ph2 = rng() * TAU;
  const amp1 = wobble * (0.5 + rng() * 0.9);
  const amp2 = wobble * (0.3 + rng() * 0.5);
  let prev: Vec3 | null = null;
  const first: Vec3 = [cx + radius, cy, cz];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * TAU;
    const r = radius * (1 + amp1 * Math.sin(a * 3 + ph1) + amp2 * Math.sin(a * 7 + ph2));
    const p: Vec3 = [cx + Math.cos(a) * r, cy + 0.006 * Math.sin(a * 5 + ph1), cz + Math.sin(a) * r];
    if (prev) lb.add(prev[0], prev[1], prev[2], p[0], p[1], p[2], bright, accent, t);
    prev = p;
  }
  lb.add(prev![0], prev![1], prev![2], first[0], first[1], first[2], bright * 0.8, accent, t);
}

/** Sparse floating spores/pollen around a volume. */
export function sporeCloud(
  pb: PointBuilder, cx: number, cy: number, cz: number,
  rx: number, ry: number, rz: number, count: number,
  bright: number, accent: number, t: number, rng: () => number,
): void {
  for (let i = 0; i < count; i++) {
    const a = rng() * TAU;
    const b = Math.acos(2 * rng() - 1);
    const rr = Math.pow(rng(), 0.6);
    pb.add(
      cx + Math.cos(a) * Math.sin(b) * rx * rr,
      cy + Math.cos(b) * ry * rr,
      cz + Math.sin(a) * Math.sin(b) * rz * rr,
      bright * (0.35 + 0.55 * rng()), accent * (0.2 + 0.7 * rng()), t,
    );
  }
}

/** A curved grass blade or reed. */
export function grassBlade(
  lb: LineBuilder, x: number, z: number, height: number, lean: number, angle: number,
  bright: number, accent: number, t: number, width = 0.02,
): void {
  const dx = Math.cos(angle), dz = Math.sin(angle);
  const sx = -dz, sz = dx;
  const pts: Vec3[] = [];
  for (let i = 0; i <= 4; i++) {
    const f = i / 4;
    const bend = lean * f * f;
    pts.push([x + dx * bend, height * f, z + dz * bend]);
  }
  polyline(lb, pts, bright, bright * 0.45, accent, t);
  const mid = pts[2];
  const w = width * (0.6 + height);
  lb.add(mid[0], mid[1], mid[2], mid[0] + sx * w + dx * w, mid[1] + height * 0.14, mid[2] + sz * w + dz * w, bright * 0.42, accent * 0.4, t);
  lb.add(mid[0], mid[1], mid[2], mid[0] - sx * w + dx * w, mid[1] + height * 0.14, mid[2] - sz * w + dz * w, bright * 0.42, accent * 0.4, t);
}

/** A branching sea-fan coral growing upward from the floor. */
export function coralFan(
  lb: LineBuilder, pb: PointBuilder, x: number, z: number, height: number, spread: number,
  bright: number, accent: number, t: number, rng: () => number, depth = 3,
): void {
  const grow = (bx: number, by: number, bz: number, dx: number, dy: number, dz: number, len: number, d: number, b: number): void => {
    const ex = bx + dx * len, ey = by + dy * len, ez = bz + dz * len;
    const mx = bx + dx * len * 0.5 + (rng() - 0.5) * spread * 0.2;
    const my = by + dy * len * 0.5;
    const mz = bz + dz * len * 0.5 + (rng() - 0.5) * spread * 0.2;
    lb.add(bx, by, bz, mx, my, mz, b * 0.8, accent * 0.35, t);
    lb.add(mx, my, mz, ex, ey, ez, b, accent * 0.45, t);
    pb.add(ex, ey, ez, 0.52 + 0.28 * b, accent * 0.7, t);
    if (d <= 0) return;
    const forks = 2 + (rng() < 0.35 ? 1 : 0);
    for (let k = 0; k < forks; k++) {
      const a = rng() * TAU;
      const tilt = 0.35 + 0.35 * rng();
      const side = (k % 2 === 0 ? 1 : -1) * (0.55 + 0.35 * rng());
      const ndx = dx * 0.55 + Math.cos(a) * spread * side * 0.4;
      const ndy = Math.max(0.25, dy * 0.7 + tilt * 0.35);
      const ndz = dz * 0.55 + Math.sin(a) * spread * side * 0.4;
      const nl = Math.hypot(ndx, ndy, ndz) || 1;
      grow(ex, ey, ez, ndx / nl, ndy / nl, ndz / nl, len * (0.55 + 0.2 * rng()), d - 1, b * 0.7);
    }
  };
  grow(x, 0.01, z, (rng() - 0.5) * 0.12, 1, (rng() - 0.5) * 0.12, height, depth, bright);
  pb.add(x, 0.02, z, 0.6, accent, t);
}

/** A flat circular lily pad as a wobbly closed ring with radial veins. */
export function lilyPad(
  lb: LineBuilder, cx: number, cy: number, cz: number, radius: number,
  bright: number, accent: number, t: number, rng: () => number,
): void {
  growthRing(lb, cx, cy, cz, radius, 0.045, rng, bright, accent, t, 26);
  const spokes = 7;
  const a0 = rng() * TAU;
  for (let k = 0; k < spokes; k++) {
    const a = a0 + (k / spokes) * TAU * 0.86;
    lb.add(cx, cy, cz, cx + Math.cos(a) * radius * 0.9, cy, cz + Math.sin(a) * radius * 0.9, bright * 0.42, accent * 0.3, t);
  }
}
