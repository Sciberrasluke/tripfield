/**
 * 3D environmental fillers for the art forms. These marks are not data readouts: they are the
 * pollen, drifting petals, spore clouds, tilted orbits and wind currents that live in the same
 * volume as the data-driven plant, so no form sits in an empty void. Pure geometry, deterministic
 * from the art type id and seed. No DOM, Three.js or network.
 */
import type { LineBucket, PointBucket, PresetId, PresetScene, Vec3 } from './types';
import { LineBuilder, PointBuilder } from './presets/shared';
import { leafOn, TAU, vNorm } from './flora';
import { mulberry32 } from '../util/seeded';

const DATUM = -8.64e15;

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function mergePoints(a: PointBucket | undefined, b: PointBucket): PointBucket {
  if (!a) return b;
  const n = a.bright.length + b.bright.length;
  const positions = new Float32Array(n * 3);
  positions.set(a.positions, 0); positions.set(b.positions, a.positions.length);
  const bright = new Float32Array(n); bright.set(a.bright, 0); bright.set(b.bright, a.bright.length);
  const accent = new Float32Array(n); accent.set(a.accent, 0); accent.set(b.accent, a.accent.length);
  const times = new Float32Array(n); times.set(a.times, 0); times.set(b.times, a.times.length);
  return { positions, bright, accent, times };
}

function mergeLines(a: LineBucket | undefined, b: LineBucket): LineBucket {
  if (!a) return b;
  const n = a.bright.length + b.bright.length;
  const ends = new Float32Array(n * 6);
  ends.set(a.ends, 0); ends.set(b.ends, a.ends.length);
  const bright = new Float32Array(n); bright.set(a.bright, 0); bright.set(b.bright, a.bright.length);
  const accent = new Float32Array(n); accent.set(a.accent, 0); accent.set(b.accent, a.accent.length);
  const times = new Float32Array(n); times.set(a.times, 0); times.set(b.times, a.times.length);
  return { ends, bright, accent, times };
}

/** Rough screen-fill adjustment, multiplied onto each builder's authored camera distance. */
const FILL: Record<string, number> = {
  /* ROOTS */
  rootwork: 0.86, vine: 0.98, mycelium: 0.8, fern: 0.78, seedfall: 0.8, lily: 0.78,
  fieldnotes: 0.72, specimen: 0.68, grassway: 0.9, roadbouquet: 1.02,
  volumetricBloom: 1, bloomChandelier: 1,
  /* CANOPY */
  canopy: 0.88, greenhouse: 0.76, meadow: 0.82, mushroom: 0.78, liana: 0.82, reef: 0.74,
  pollen: 0.68, bloomdates: 0.74, cityinbloom: 0.72, glasshouseDome: 1,
  /* HELIOTROPE */
  heliotrope: 0.76, dandelion: 0.84, tendril: 0.84, lotus: 0.74, fernrose: 0.82,
  seedmobile: 0.78, bearings: 0.86, polaris: 0.86,
  flock: 1, signalGarden: 1,
  /* BLOOMCLOCK */
  bloomclock: 0.74, phyllotaxis: 0.86, circadian: 0.84, reedbed: 0.82, tidepool: 0.82,
  clockvine: 0.82, phenology: 0.88, chronobloom: 0.86,
  /* RINGS */
  rings: 0.9, vinegrowth: 0.86, fiddlehead: 0.86, seedpods: 0.7, riverbend: 0.72,
  rootspiral: 0.84, ringcount: 0.78, herbarium: 0.82,
  weatherDelta: 1, seedOrbit: 1,
  /* FIELD LOG */
  fieldlog: 0.72,
};

/** Optional camera angle overrides so sister forms read from different vantage points. */
const ANGLE: Record<string, { az?: number; pol?: number }> = {
  rootwork: { az: 18, pol: 58 },
  vine: { az: 22, pol: 64 },
  mycelium: { az: 32, pol: 26 },
  fern: { az: 16, pol: 56 },
  seedfall: { az: 30, pol: 40 },
  lily: { az: 22, pol: 56 },
  grassway: { az: 26, pol: 62 },
  roadbouquet: { az: 22, pol: 57 },
  canopy: { az: 26, pol: 60 },
  greenhouse: { az: 34, pol: 62 },
  meadow: { az: 16, pol: 66 },
  mushroom: { az: 26, pol: 64 },
  liana: { az: 6, pol: 78 },
  reef: { az: 20, pol: 52 },
  pollen: { az: 28, pol: 58 },
  bloomdates: { az: 24, pol: 60 },
  cityinbloom: { az: 36, pol: 60 },
  heliotrope: { az: 20, pol: 46 },
  dandelion: { az: 24, pol: 58 },
  tendril: { az: 14, pol: 68 },
  lotus: { az: 30, pol: 50 },
  fernrose: { az: 18, pol: 54 },
  seedmobile: { az: 20, pol: 66 },
  bearings: { az: 22, pol: 42 },
  polaris: { az: 28, pol: 56 },
  bloomclock: { az: 22, pol: 58 },
  phyllotaxis: { az: 24, pol: 36 },
  circadian: { az: 18, pol: 44 },
  reedbed: { az: 24, pol: 62 },
  tidepool: { az: 28, pol: 44 },
  clockvine: { az: 12, pol: 66 },
  phenology: { az: 24, pol: 56 },
  chronobloom: { az: 30, pol: 50 },
  rings: { az: 26, pol: 40 },
  vinegrowth: { az: 30, pol: 48 },
  fiddlehead: { az: 20, pol: 48 },
  seedpods: { az: 22, pol: 64 },
  riverbend: { az: 18, pol: 64 },
  rootspiral: { az: 30, pol: 44 },
  ringcount: { az: 24, pol: 52 },
  herbarium: { az: 24, pol: 60 },
  fieldlog: { az: 0, pol: 90 },
  /* Phase-1 GROWTH forms keep their authored cameras (must match ART_META). */
  volumetricBloom: { az: 20, pol: 52 },
  weatherDelta: { az: 12, pol: 68 },
  flock: { az: 24, pol: 56 },
  bloomChandelier: { az: 22, pol: 62 },
  glasshouseDome: { az: 30, pol: 58 },
  signalGarden: { az: 26, pol: 50 },
  seedOrbit: { az: 24, pol: 44 },
};

interface Volume {
  cx: number; cy: number; cz: number;
  hx: number; hy: number; hz: number;
  r: number;
  floor: number;
  ceil: number;
}

function volumeOf(scene: PresetScene): Volume {
  const mn = scene.bounds.min, mx = scene.bounds.max;
  const cx = (mn[0] + mx[0]) / 2, cy = (mn[1] + mx[1]) / 2, cz = (mn[2] + mx[2]) / 2;
  const hx = Math.max(0.5, (mx[0] - mn[0]) / 2);
  const hyBase = Math.max(0.3, (mx[1] - mn[1]) / 2);
  const hz = Math.max(0.28, (mx[2] - mn[2]) / 2);
  const r = Math.hypot(hx, hyBase, hz);
  // Ambient fill extends well above and below flat scenes so portrait screens (which see much
  // more vertical world per width) still have pollen, petals and orbit arcs around the artwork.
  const hy = Math.max(hyBase, 1.5);
  return { cx, cy, cz, hx, hy, hz, r, floor: mn[1], ceil: mx[1] };
}

function addMotes(pb: PointBuilder, lb: LineBuilder, v: Volume, rng: () => number, n: number): void {
  for (let i = 0; i < n; i++) {
    // Bias points toward the outer shell so the fill reaches the frame edges.
    const a = rng() * TAU;
    const u = rng() * 2 - 1;
    const rr = Math.sqrt(Math.max(0, 1 - u * u)) * (0.45 + 0.55 * Math.sqrt(rng()));
    const x = v.cx + Math.cos(a) * rr * v.hx * 1.04;
    const y = v.cy + u * v.hy * 1.12;
    const z = v.cz + Math.sin(a) * rr * v.hz * 1.08;
    const spark = rng() > 0.9;
    pb.add(x, y, z, spark ? 0.46 + 0.28 * rng() : 0.12 + 0.2 * rng(), spark ? 0.2 + 0.35 * rng() : 0.06 * rng(), DATUM);
    if (spark) {
      const s = 0.012 + 0.01 * rng();
      lb.add(x - s, y, z, x + s, y, z, 0.26, 0.22, DATUM);
      lb.add(x, y - s, z, x, y + s, z, 0.26, 0.22, DATUM);
    }
  }
  // A handful of low drifting spores just above the floor.
  for (let i = 0; i < Math.max(8, n / 8); i++) {
    const x = v.cx + (rng() * 2 - 1) * v.hx * 0.9;
    const z = v.cz + (rng() * 2 - 1) * v.hz * 0.9;
    const y = v.floor + (0.02 + 0.2 * rng()) * Math.max(0.3, v.hy);
    pb.add(x, y, z, 0.16 + 0.2 * rng(), 0.1 * rng(), DATUM);
  }
}

function addPetals(lb: LineBuilder, pb: PointBuilder, v: Volume, rng: () => number, n: number): void {
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU;
    const zf = rng() * 2 - 1;
    const x = v.cx + Math.cos(a) * v.hx * (0.55 + 0.4 * rng());
    const y = v.cy + zf * v.hy * 1.0;
    const z = v.cz + Math.sin(a) * v.hz * (0.5 + 0.45 * rng()) * (v.hz > 0.4 ? 1 : 2.6);
    const dir: Vec3 = vNorm([Math.cos(a + rng()) * 0.9, 0.3 + rng() * 0.5, Math.sin(a + rng()) * 0.9]);
    const side: Vec3 = vNorm([-dir[2], 0.25, dir[0]]);
    const len = 0.045 + 0.065 * rng();
    leafOn(lb, [x, y, z], dir, side, len, len * (0.24 + 0.1 * rng()), 0.14, 0.14 + 0.16 * rng(), 0.08 + 0.2 * rng(), DATUM, 0, 4);
    pb.add(x, y, z, 0.28, 0.12, DATUM);
  }
}

function addOrbits(lb: LineBuilder, pb: PointBuilder, v: Volume, rng: () => number, rings: number): void {
  for (let k = 0; k < rings; k++) {
    const rr = v.r * (0.64 + 0.15 * k + 0.05 * rng());
    const tilt = 0.35 + rng() * 1.1;
    const roll = rng() * TAU;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const steps = 46;
    let px = 0, py = 0, pz = 0;
    for (let s = 0; s <= steps; s++) {
      const a = (s / steps) * TAU;
      // Ring in XZ, tilted around X then rolled around Z.
      let x = Math.cos(a) * rr * Math.min(1.05, v.hx / v.r * 1.12);
      let y = 0;
      let z = Math.sin(a) * rr * Math.min(1.05, v.hz / v.r * 1.12);
      const y1 = y * ct - z * st; z = y * st + z * ct; y = y1;
      const x2 = x * cr - y * sr; y = x * sr + y * cr; x = x2;
      x += v.cx + (rng() - 0.5) * 0.006;
      y += v.cy + (rng() - 0.5) * 0.006;
      z += v.cz + (rng() - 0.5) * 0.006;
      if (s > 0) lb.add(px, py, pz, x, y, z, 0.1 + 0.045 * k, 0.05 + 0.05 * k, DATUM);
      if (s % 9 === 0) pb.add(x, y, z, 0.3 + 0.12 * k, 0.1 + 0.12 * k, DATUM);
      px = x; py = y; pz = z;
    }
  }
}

function addWisps(lb: LineBuilder, pb: PointBuilder, v: Volume, rng: () => number, n: number): void {
  for (let k = 0; k < n; k++) {
    const yBase = v.cy + (rng() * 2 - 1) * v.hy * 0.95;
    const zBase = v.cz + (rng() * 2 - 1) * v.hz * 1.05;
    const x0 = v.cx - v.hx * (0.8 + 0.25 * rng());
    const x1 = v.cx + v.hx * (0.8 + 0.25 * rng());
    const sag = (rng() - 0.5) * v.hy * 0.8;
    const lift = (rng() - 0.5) * v.hy * 0.9;
    let px = x0, py = yBase, pz = zBase;
    const steps = 14;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      const x = x0 + (x1 - x0) * f;
      const y = yBase + Math.sin(f * Math.PI) * sag + Math.sin(f * Math.PI * 2) * lift * 0.22;
      const z = zBase + Math.sin(f * Math.PI) * (rng() - 0.5) * v.hz * 0.6;
      lb.add(px, py, pz, x, y, z, 0.085 + 0.06 * rng(), 0.05 + 0.08 * rng(), DATUM);
      if (s === steps || (s === 7 && rng() > 0.55)) pb.add(x, y, z, 0.32, 0.14, DATUM);
      px = x; py = y; pz = z;
    }
  }
}

function addThreads(lb: LineBuilder, pb: PointBuilder, v: Volume, rng: () => number, n: number): void {
  const top = v.ceil + v.hy * 0.22;
  for (let k = 0; k < n; k++) {
    const x = v.cx + (k / Math.max(1, n - 1) - 0.5) * 2 * v.hx * 0.92 + (rng() - 0.5) * 0.08;
    const z = v.cz + (rng() * 0.8 - 0.4) * v.hz;
    const len = v.hy * (0.8 + 0.55 * rng());
    let px = x, py = top, pz = z;
    const steps = 7;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      const nx = x + Math.sin(f * 4 + k) * 0.035;
      const ny = top - len * f;
      const nz = z + Math.cos(f * 3 + k) * 0.03;
      lb.add(px, py, pz, nx, ny, nz, 0.1 + 0.07 * rng(), 0.05, DATUM);
      if (s === steps) pb.add(nx, ny, nz, 0.38, 0.25, DATUM);
      px = nx; py = ny; pz = nz;
    }
  }
}

function addFlecks(lb: LineBuilder, v: Volume, rng: () => number, n: number): void {
  for (let k = 0; k < n; k++) {
    const x = v.cx + (rng() * 2 - 1) * v.hx * 0.98;
    const y = v.cy + (rng() * 2 - 1) * v.hy * 1.05;
    const z = v.cz + (rng() * 2 - 1) * Math.max(0.18, v.hz * 0.8);
    const a = rng() * TAU;
    const l = 0.018 + 0.03 * rng();
    lb.add(x, y, z, x + Math.cos(a) * l, y + Math.sin(a) * l * 0.5, z, 0.12 + 0.16 * rng(), 0.04, DATUM);
  }
}

/** Apply ambient 3D fillers and the per-form screen-fill camera. Mutates and returns the scene. */
export function decorateScene(preset: PresetId, id: string, scene: PresetScene, seed: number): PresetScene {
  // Phase-1B world forms are full-screen shaders: no ambience geometry and no camera fill.
  if (scene.world) return scene;
  // Phase-1 SIGNAL and PLACE mark forms are not gardens either: no pollen/petals/orbits fillers,
  // and their authored camera is used as-is (so it matches ART_META and the poster-test framing).
  if (scene.register === 'signal' || scene.register === 'place') return scene;
  const hash = hashStr(id) ^ (seed >>> 0);
  const rng = mulberry32((hash ^ 0x7f4a7c15) >>> 0);
  const v = volumeOf(scene);
  const lb = new LineBuilder();
  const pb = new PointBuilder();

  const mode = hash % 6;
  const isSheet = preset === 'receipt';
  const isMap = preset === 'roads' || preset === 'city';
  // Sparse drifting motes everywhere; density varies slightly by form.
  addMotes(pb, lb, v, rng, isSheet ? 54 : 92 + (hash % 36));

  if (preset === 'receipt') {
    addFlecks(lb, v, rng, 22);
    addPetals(lb, pb, v, rng, 6 + (hash % 5));
    if (!isSheet) addOrbits(lb, pb, v, rng, 2);
  } else if (preset === 'clock') {
    addOrbits(lb, pb, v, rng, 3 + (hash % 2));
    if (mode < 3) addWisps(lb, pb, v, rng, 5);
    else addPetals(lb, pb, v, rng, 8);
  } else if (preset === 'compass') {
    addWisps(lb, pb, v, rng, 8);
    if (mode < 3) addOrbits(lb, pb, v, rng, 2);
    else addPetals(lb, pb, v, rng, 9);
  } else if (preset === 'odo') {
    addOrbits(lb, pb, v, rng, 2 + (hash % 2));
    if (mode < 3) addPetals(lb, pb, v, rng, 10);
    else addWisps(lb, pb, v, rng, 5);
  } else if (isMap) {
    if (id === 'liana') addThreads(lb, pb, v, rng, 9);
    else if (mode === 0) addThreads(lb, pb, v, rng, 7);
    addOrbits(lb, pb, v, rng, 2 + (hash % 2));
    if (mode % 2 === 0) addPetals(lb, pb, v, rng, 12);
    else addWisps(lb, pb, v, rng, 6);
  } else {
    addWisps(lb, pb, v, rng, 5);
    if (mode % 2 === 0) addPetals(lb, pb, v, rng, 12);
    else addOrbits(lb, pb, v, rng, 2);
  }

  scene.points = mergePoints(scene.points, pb.build());
  scene.lines = mergeLines(scene.lines, lb.build());
  const fill = FILL[id] ?? 0.84;
  scene.camera.distanceMul = Math.max(0.55, Math.min(2.4, scene.camera.distanceMul * fill));
  const ang = ANGLE[id];
  if (ang) {
    if (ang.az !== undefined) scene.camera.azimuthDeg = ang.az;
    if (ang.pol !== undefined) scene.camera.polarDeg = ang.pol;
  }
  return scene;
}
