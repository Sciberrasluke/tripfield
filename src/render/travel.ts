/**
 * Travel-led floral forms: procedural city blocks, grass fields, route stems, fare blooms and
 * pressed waybills. Pure geometry (no DOM, Three.js or network). Every shape is generated from
 * ride coordinates, times, distances and fares so the travel imagery stays data-driven.
 */
import type { Trip } from '../data/types';
import type { Hit, PresetScene, Vec3 } from './types';
import { LineBuilder, PointBuilder, regionMap, timeSpan, type RegionPanel } from './presets/shared';
import { bloom, grassBlade, leavesAlong, polyline, seedHead, stemPoints, TAU, vNorm } from './flora';
import { GlyphBuilder } from './glyphs';
import { mulberry32 } from '../util/seeded';

const DATUM = -8.64e15;

function spatial(t: Trip): boolean {
  return t.lat0 !== null && t.lng0 !== null && t.lat1 !== null && t.lng1 !== null;
}

function projectTrips(trips: readonly Trip[]): {
  regions: ReturnType<typeof regionMap>;
  pt: (i: number, which: 0 | 1) => [number, number] | null;
  panel: (i: number) => RegionPanel;
} {
  const regions = regionMap(trips);
  const project = (lat: number | null, lng: number | null, p: RegionPanel): [number, number] | null =>
    lat === null || lng === null ? null : p.project(lat, lng);
  return {
    regions,
    pt: (i, which) => {
      const t = trips[i];
      const p = regions.panels[regions.panelOf[i]] ?? regions.panels[0];
      return which === 0 ? project(t.lat0, t.lng0, p) : project(t.lat1, t.lng1, p);
    },
    panel: (i) => regions.panels[regions.panelOf[i]] ?? regions.panels[0],
  };
}

function drawPanelFrame(lb: LineBuilder, panels: readonly RegionPanel[], t = DATUM): void {
  for (const p of panels) {
    const x0 = p.cx - p.hw, x1 = p.cx + p.hw, z0 = p.cz - p.hh, z1 = p.cz + p.hh;
    lb.add(x0, 0.002, z0, x1, 0.002, z0, 0.2, 0, t);
    lb.add(x1, 0.002, z0, x1, 0.002, z1, 0.2, 0, t);
    lb.add(x1, 0.002, z1, x0, 0.002, z1, 0.2, 0, t);
    lb.add(x0, 0.002, z1, x0, 0.002, z0, 0.2, 0, t);
    lb.add(x0, 0.002, p.cz, x1, 0.002, p.cz, 0.08, 0, t);
    lb.add(p.cx, 0.002, z0, p.cx, 0.002, z1, 0.08, 0, t);
  }
}

function includedTrips(trips: readonly Trip[], cutoff: number, filter?: (t: Trip) => boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (t.t0 <= cutoff && (!filter || filter(t))) out.push(i);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* GRASSWAY (ROOTS)                                                    */
/* ------------------------------------------------------------------ */

/**
 * A meadow of tall grass with paths pressed along each trip route and flowers at drop-offs.
 * Every blade is a tiny taper; the cut paths are the actual pickup-to-drop-off lines.
 */
export function grassway(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const { tMin } = timeSpan(trips);
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  const { regions, pt } = projectTrips(trips);
  drawPanelFrame(lb, regions.panels, datum);

  const rng = mulberry32((seed ^ 0x9a55a11) >>> 0);
  const panelCount = Math.max(1, regions.panels.length);
  const bladesPerPanel = Math.max(60, Math.floor(260 / panelCount));
  for (let pi = 0; pi < regions.panels.length; pi++) {
    const p = regions.panels[pi];
    for (let k = 0; k < bladesPerPanel; k++) {
      const x = p.cx + (rng() * 2 - 1) * p.hw * 0.94;
      const z = p.cz + (rng() * 2 - 1) * p.hh * 0.94;
      const h = 0.10 + rng() * 0.30;
      const lean = 0.03 + rng() * 0.16;
      const ang = rng() * TAU;
      const b = 0.22 + rng() * 0.3;
      grassBlade(lb, x, z, h, lean, ang, b, 0.05 + rng() * 0.12, datum, 0.018);
    }
  }

  const idxs = includedTrips(trips, cutoff, spatial).sort((a, b) => trips[a].t0 - trips[b].t0);
  const step = Math.max(1, Math.ceil(idxs.length / 150));
  for (let k = 0; k < idxs.length; k += step) {
    const i = idxs[k];
    const t = trips[i];
    const a = pt(i, 0);
    const b = pt(i, 1);
    if (!a || !b) continue;
    const rank = t.fareRank ?? 0;
    const phase = (i * 1.7 + seed * 0.11) % TAU;
    const pts = stemPoints([a[0], 0.012, a[1]], [b[0], 0.012, b[1]], 0.008, 0.028, phase, 7);
    polyline(lb, pts, 0.35 + 0.2 * rank, 0.2, 0.15 * rank, t.t0);
    // Two companion strands make the pressed path read as flattened grass rather than a wire.
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    for (const side of [-1, 1]) {
      const off = 0.018;
      const pts2 = stemPoints([a[0] + nx * off * side, 0.01, a[1] + nz * off * side], [b[0] + nx * off * side, 0.01, b[1] + nz * off * side], 0.006, 0.02, phase + side, 6);
      polyline(lb, pts2, 0.26 + 0.12 * rank, 0.14, 0.1 * rank, t.t0);
    }
    // A bud at the pickup and a flower at the drop-off; long rides bloom larger.
    const km = t.km ?? 0;
    pb.add(a[0], 0.06, a[1], 0.55, 0.2 + 0.3 * rank, t.t0);
    const flowerR = 0.035 + Math.min(0.07, Math.log1p(km) * 0.018) + 0.025 * rank;
    bloom(lb, pb, b[0], 0.09 + flowerR * 0.4, b[1], [0.15, 1, 0.1], flowerR, 5, 1, 0.72, 0.35 + 0.55 * rank, t.t0, phase, 0.22);
    if (k < 18) {
      hits.push({ key: i, t: t.t0, a: [a[0], 0.05, a[1]], b: [b[0], 0.1, b[1]], tripIndex: i });
    }
  }
  // Centre a small blossom on each panel even when the export has no coordinates.
  for (const p of regions.panels) {
    bloom(lb, pb, p.cx, 0.14, p.cz, [0.1, 1, 0.1], 0.09, 5, 1, 0.6, 0.3, datum, p.index, 0.22);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.08, -0.02, -1.08], max: [1.08, 0.9, 1.08] },
    camera: { azimuthDeg: 28, polarDeg: 67, distanceMul: 1.9 }, aggregate: false, hits,
  };
}

/* ------------------------------------------------------------------ */
/* ROAD BOUQUET (ROOTS)                                                */
/* ------------------------------------------------------------------ */

/**
 * A florist's armature: every route leaves one central vessel as a long arcing stem, lifting
 * its bloom into a full three-dimensional bouquet. Direction around the vase comes from each
 * route's bearing, height from distance, bloom size and colour from fare rank.
 */
export function roadBouquet(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const hits: Hit[] = [];
  const { tMin } = timeSpan(trips);
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  const rng = mulberry32((seed ^ 0xb09ce7) >>> 0);

  // Line-drawn fluted vase: foot, belly, neck and rolled lip, with vertical flutes and a ribbon.
  const profile: [number, number][] = [
    [0.12, -0.72], [0.19, -0.68], [0.24, -0.55], [0.22, -0.42], [0.13, -0.31], [0.145, -0.24], [0.185, -0.2],
  ];
  for (let s = 0; s < profile.length - 1; s++) {
    const [r0, y0] = profile[s], [r1, y1] = profile[s + 1];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.4;
      const ox = Math.cos(a), oz = Math.sin(a) * 0.82;
      lb.add(ox * r0, y0, oz * r0, ox * r1, y1, oz * r1, 0.58, 0.06, datum);
    }
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU, dx = Math.cos(a), dz = Math.sin(a) * 0.82;
    for (let s = 0; s < profile.length - 1; s++) {
      const [r0, y0] = profile[s], [r1, y1] = profile[s + 1];
      lb.add(dx * r0, y0, dz * r0, dx * r1, y1, dz * r1, 0.36 + 0.1 * Math.sin(k), 0.12, datum);
    }
  }
  for (let s = 0; s <= 28; s++) {
    const a = (s / 28) * TAU;
    const x = Math.cos(a) * 0.185, z = Math.sin(a) * 0.152;
    lb.add(x, -0.2, z, Math.cos(a + 0.12) * 0.185, -0.165, Math.sin(a + 0.12) * 0.152, 0.44, 0.1, datum);
  }
  // A soft ribbon loop tied around the neck.
  for (const side of [-1, 1]) {
    const pts: Vec3[] = [];
    for (let s = 0; s <= 8; s++) {
      const f = s / 8;
      pts.push([side * (0.12 + 0.24 * f), -0.26 - 0.12 * Math.sin(Math.PI * f) - 0.06 * f, 0.04 * side + 0.06 * Math.sin(f * 4)]);
    }
    polyline(lb, pts, 0.34, 0.2, 0.12, datum);
  }

  const idxs = includedTrips(trips, cutoff, spatial).sort((a, b) => trips[a].t0 - trips[b].t0);
  const stride = Math.max(1, Math.ceil(idxs.length / 86));
  let maxKm = 1;
  for (const i of idxs) maxKm = Math.max(maxKm, trips[i].km ?? 0);
  const golden = 2.399963229728653;
  let drawn = 0;
  for (let k = 0; k < idxs.length; k += stride) {
    const i = idxs[k];
    const t = trips[i];
    const rank = t.fareRank ?? 0;
    const kmN = Math.max(0, Math.min(1, (t.km ?? 0) / maxKm));
    // Route bearing steers the bloom around the vase; golden spacing stops bunches lining up.
    const bearing = (t.bearing ?? i * 37) * (Math.PI / 180);
    const a = bearing * 0.55 + drawn * golden + rng() * 0.5;
    const reach = 0.3 + 0.64 * Math.sqrt(kmN) + 0.12 * rng();
    const lift = 0.52 + 0.38 * kmN + 0.14 * rank;
    const tip: Vec3 = [Math.cos(a) * reach, -0.06 + lift * (0.72 + 0.28 * Math.abs(Math.sin(a * 1.7 + drawn))), Math.sin(a) * reach * 0.82];
    const start: Vec3 = [Math.cos(a) * 0.1, -0.27, Math.sin(a) * 0.08];
    const stem = stemPoints(start, tip, 0.2 + 0.2 * kmN, 0.1, drawn * 1.3 + seed, 10);
    const bright = 0.46 + 0.28 * rank;
    polyline(lb, stem, bright, bright * 0.72, rank > 0.84 ? 0.9 : 0.18, t.t0);
    leavesAlong(lb, stem, 3 + Math.round(kmN * 2), 0.075 + 0.035 * kmN, bright * 0.82, rank > 0.84 ? 0.4 : 0.16, t.t0, seed + i, 0.22, 0.9);
    const radius = 0.072 + 0.085 * rank + 0.03 * kmN;
    bloom(lb, pb, tip[0], tip[1] + 0.025, tip[2], vNorm([tip[0], 0.55 + 0.4 * kmN, tip[2]]), radius, 6 + Math.round(rank * 3), 2, 0.56 + 0.32 * rank, rank > 0.8 ? 0.9 : 0.28, t.t0, drawn * 0.7 + seed, 0.3, true);
    if (kmN > 0.68) seedHead(lb, pb, tip[0], tip[1] + 0.18, tip[2], radius * 0.7, 10, 0.36 + 0.24 * rank, 0.3, t.t0, mulberry32((seed + i * 17) >>> 0), false);
    // Small bud on a side shoot for volume between the main blooms.
    if (drawn % 2 === 0) {
      const sf = stem[Math.floor(stem.length * 0.55)];
      const sideA = a + 1.3 + rng();
      const bud: Vec3 = [sf[0] + Math.cos(sideA) * 0.13, sf[1] + 0.12 + 0.1 * rng(), sf[2] + Math.sin(sideA) * 0.11];
      lb.add(sf[0], sf[1], sf[2], bud[0], bud[1], bud[2], bright * 0.72, 0.2, t.t0);
      bloom(lb, pb, bud[0], bud[1], bud[2], vNorm([bud[0], 0.6, bud[2]]), radius * 0.46, 5, 1, 0.44 + 0.28 * rank, 0.2, t.t0, drawn + seed, 0.25, false);
    }
    if (k < 26) hits.push({ key: i, t: t.t0, a: start, b: tip, tripIndex: i });
    drawn++;
  }
  // Baby's-breath constellation behind the main stems: small bright buds on hairline arcs.
  for (let k = 0; k < 38; k++) {
    const a = rng() * TAU;
    const rad = 0.35 + 0.62 * rng();
    const x = Math.cos(a) * rad, z = Math.sin(a) * rad * 0.82;
    const y = 0.05 + 0.78 * rng();
    lb.add(x * 0.8, y - 0.08, z * 0.8, x, y, z, 0.16 + 0.1 * rng(), 0.08, datum);
    pb.add(x, y, z, 0.4 + 0.26 * rng(), 0.14, datum);
    bloom(lb, pb, x, y, z, vNorm([x, 0.4, z]), 0.022 + 0.018 * rng(), 5, 1, 0.38 + 0.2 * rng(), 0.16, datum, k, 0.16, false);
  }
  return {
    points: pb.build(), lines: lb.build(),
    bounds: { min: [-1.22, -0.82, -1.22], max: [1.22, 1.22, 1.22] },
    camera: { azimuthDeg: 22, polarDeg: 64, distanceMul: 1.9 }, aggregate: false, hits,
  };
}

/* ------------------------------------------------------------------ */
/* CITY IN BLOOM (CANOPY)                                              */
/* ------------------------------------------------------------------ */

interface CityCell {
  panel: number;
  lat: number;
  lng: number;
  count: number;
  drops: number;
  city: string;
  firstTrip: number;
  firstTime: number;
}

/** Procedural 3D city: trip-density blocks rise from each cluster, with flowers on the roofs. */
export function cityInBloom(trips: Trip[], cutoff: number, seed: number): PresetScene {
  const lb = new LineBuilder();
  const pb = new PointBuilder();
  const gb = new GlyphBuilder();
  const hits: Hit[] = [];
  const { tMin } = timeSpan(trips);
  const datum = Number.isFinite(tMin) ? tMin : DATUM;
  const { regions } = projectTrips(trips);

  // Ground-plate grid and district frames.
  for (const p of regions.panels) {
    for (let gi = 0; gi < 5; gi++) {
      const f = gi / 4;
      const x = p.cx - p.hw + 2 * p.hw * f;
      const z = p.cz - p.hh + 2 * p.hh * f;
      lb.add(x, 0.003, p.cz - p.hh, x, 0.003, p.cz + p.hh, 0.12, 0, datum);
      lb.add(p.cx - p.hw, 0.003, z, p.cx + p.hw, 0.003, z, 0.12, 0, datum);
    }
    drawPanelFrame(lb, regions.panels, datum);
  }

  const cells = new Map<string, CityCell>();
  const addCell = (lat: number, lng: number, panel: number, isDrop: boolean, city: string, i: number, t0: number): void => {
    const key = `${panel}:${Math.round(lat / 0.005)}:${Math.round(lng / 0.005)}`;
    let c = cells.get(key);
    if (!c) {
      c = { panel, lat, lng, count: 0, drops: 0, city, firstTrip: i, firstTime: t0 };
      cells.set(key, c);
    }
    if (isDrop) c.drops++; else c.count++;
    if (!c.city && city) c.city = city;
    if (t0 < c.firstTime) { c.firstTime = t0; c.firstTrip = i; }
  };
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    if (t.t0 > cutoff) continue;
    const panel = regions.panelOf[i] ?? 0;
    const city = t.city.trim();
    if (t.lat0 !== null && t.lng0 !== null) addCell(t.lat0, t.lng0, panel, false, city, i, t.t0);
    if (t.lat1 !== null && t.lng1 !== null) addCell(t.lat1, t.lng1, panel, true, city, i, t.t0);
  }
  const list = [...cells.values()].sort((a, b) => b.count + b.drops - (a.count + a.drops) || a.panel - b.panel || a.lat - b.lat || a.lng - b.lng).slice(0, 72);
  const maxCount = Math.max(1, ...list.map((c) => c.count + c.drops));
  const rng = mulberry32((seed ^ 0x0c17b100) >>> 0);
  const citySeen = new Set<string>();
  for (let k = 0; k < list.length; k++) {
    const c = list[k];
    const p = regions.panels[c.panel] ?? regions.panels[0];
    const [x, z] = p.project(c.lat, c.lng);
    const weight = (c.count + c.drops) / maxCount;
    const h = 0.10 + 0.42 * Math.sqrt(Math.max(0.02, weight));
    const half = 0.022 + 0.032 * Math.sqrt(Math.max(0.04, weight));
    const y0 = 0.01;
    const b = 0.34 + 0.3 * weight;
    // Four walls + roof + floor bands: a readable 3D block made only of lines.
    const corners: Vec3[] = [
      [x - half, y0, z - half], [x + half, y0, z - half],
      [x + half, y0, z + half], [x - half, y0, z + half],
    ];
    for (let j = 0; j < 4; j++) {
      const a = corners[j];
      const d = corners[(j + 1) % 4];
      lb.add(a[0], a[1], a[2], d[0], d[1], d[2], b * 0.75, 0.12, c.firstTime);
      lb.add(a[0], a[1], a[2], a[0], y0 + h, a[2], b, 0.18, c.firstTime);
      lb.add(a[0], y0 + h, a[2], d[0], y0 + h, d[2], b, 0.22, c.firstTime);
    }
    const floors = Math.min(5, Math.max(2, Math.round(h * 9)));
    for (let fl = 1; fl < floors; fl++) {
      const y = y0 + (h * fl) / floors;
      for (let j = 0; j < 4; j++) {
        const a = corners[j];
        const d = corners[(j + 1) % 4];
        lb.add(a[0], y, a[2], d[0], y, d[2], 0.15 + 0.12 * weight, 0.08, c.firstTime);
      }
    }
    // Roof garden: one bloom per busy cluster plus a smaller bud.
    const rank = Math.min(1, (c.count + c.drops) / 10);
    bloom(lb, pb, x, y0 + h + 0.04, z, [0, 1, 0], 0.032 + 0.04 * Math.sqrt(weight), 5, 1, 0.72 + 0.2 * weight, 0.35 + 0.55 * rank, c.firstTime, k * 0.7, 0.24);
    if (rng() > 0.45) {
      const a = rng() * TAU;
      const rr = half * 0.7;
      bloom(lb, pb, x + Math.cos(a) * rr, y0 + h + 0.025, z + Math.sin(a) * rr, [0.1, 1, 0.1], 0.02 + 0.016 * weight, 4, 1, 0.56, 0.3 + 0.35 * rank, c.firstTime, a, 0.2, false);
    }
    // Name the tallest block per city once; extra labels stay off to keep the skyline clean.
    const name = c.city.trim().toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 10);
    if (name && !citySeen.has(name) && h > 0.24) {
      citySeen.add(name);
      const alt = `${String(c.count + c.drops).padStart(2, '0')} RIDES`.slice(0, name.length).padEnd(name.length, ' ');
      gb.string(name, alt, x, y0 + h + 0.2, z, 1, 0, 0, 0.052, 0.068, 0.7, 0.3, c.firstTime);
    }
    if (k < 18) hits.push({ key: c.firstTrip, t: c.firstTime, a: [x, 0.02, z], b: [x, y0 + h, z], tripIndex: c.firstTrip });
  }
  gb.string(`${Math.max(0, list.length)} PLACES`, undefined, 0, 1.22, 0, 1, 0, 0, 0.05, 0.062, 0.5, 0.22, datum);
  if (list.length === 0) {
    const p = regions.panels[0];
    bloom(lb, pb, p.cx, 0.18, p.cz, [0.1, 1, 0.1], 0.1, 5, 2, 0.62, 0.35, datum, 0, 0.24);
  }
  return {
    points: pb.build(), lines: lb.build(), glyphs: gb.build(),
    bounds: { min: [-1.1, 0, -1.1], max: [1.1, 1.35, 1.1] },
    camera: { azimuthDeg: 33, polarDeg: 63, distanceMul: 2.15 }, aggregate: true, hits,
  };
}
