/**
 * Phase 1J endpoint de-overlap for hub / corridor exports (ROOTWORK, GRASSWAY).
 *
 * Commuter exports can have dozens or hundreds of rides sharing one pickup or drop-off point
 * (home to office, office to home). Drawn literally, every stem starts at the same spot and
 * every flower lands on the same pixel, which reads as a white blob instead of a garden.
 *
 * Rule: keep sparse endpoints exactly where they are. When three or more endpoints fall within
 * a small radius (one hub), spread them around that hub on a deterministic golden-angle
 * sunflower disc, ordered by export order, and clamp the result inside the panel. The ride still
 * points at its real place (a hub); we only de-overlap the marks and report the local crowding
 * so callers can shrink/dim individual flowers inside a busy hub.
 */

export interface EndpointAnchor {
  panel: number;
  x: number;
  z: number;
  /** Panel visual scale (~min(hw, hh) / 0.92), sets the spread radius. */
  scale: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface SpreadResult {
  pts: Array<[number, number] | null>;
  /** Number of rides sharing this endpoint's hub (1 for solo endpoints). */
  counts: number[];
}

const HUB_RADIUS = 0.10;
const CELL = 0.11;
const GOLDEN = 2.399963229728653;

function hash2(panel: number, x: number, z: number): number {
  let h = (panel + 1) * 0x9e3779b1;
  h = Math.imul(h ^ Math.round(x * 1000), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ Math.round(z * 1000), 0xc2b2ae35) >>> 0;
  return h >>> 0;
}

interface Cluster {
  panel: number;
  cx: number;
  cz: number;
  sx: number;
  sz: number;
  members: number[];
}

/** Spread coincident endpoints. `anchors[i]` is null for non-spatial trips (kept null). */
export function spreadEndpoints(anchors: ReadonlyArray<EndpointAnchor | null>): SpreadResult {
  const pts: Array<[number, number] | null> = anchors.map((a) => (a ? [a.x, a.z] : null));
  const counts: number[] = anchors.map(() => 1);
  const clusters: Cluster[] = [];
  const grid = new Map<string, number[]>();
  const cellKey = (p: number, cx: number, cz: number): string => `${p}:${cx}:${cz}`;

  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    if (!a) continue;
    const gx = Math.floor(a.x / CELL), gz = Math.floor(a.z / CELL);
    let found = -1;
    let best = HUB_RADIUS * HUB_RADIUS;
    for (let dx = -1; dx <= 1 && found < 0; dx++) {
      for (let dz = -1; dz <= 1 && found < 0; dz++) {
        const list = grid.get(cellKey(a.panel, gx + dx, gz + dz));
        if (!list) continue;
        for (const ci of list) {
          const c = clusters[ci];
          const mx = c.sx / c.members.length, mz = c.sz / c.members.length;
          const d2 = (a.x - mx) * (a.x - mx) + (a.z - mz) * (a.z - mz);
          if (d2 <= best) { best = d2; found = ci; }
        }
      }
    }
    if (found < 0) {
      const ci = clusters.length;
      clusters.push({ panel: a.panel, cx: a.x, cz: a.z, sx: a.x, sz: a.z, members: [i] });
      const k = cellKey(a.panel, gx, gz);
      const list = grid.get(k);
      if (list) list.push(ci); else grid.set(k, [ci]);
    } else {
      const c = clusters[found];
      c.members.push(i);
      c.sx += a.x; c.sz += a.z;
      c.cx = c.sx / c.members.length; c.cz = c.sz / c.members.length;
    }
  }

  for (const c of clusters) {
    const n = c.members.length;
    if (n < 3) continue;
    let scale = 0;
    for (const mi of c.members) scale += anchors[mi]!.scale;
    scale /= n;
    // Radius grows with hub occupancy but stays within a stylised patch of the panel.
    const maxR = Math.min(0.95, 0.04 + 0.74 * Math.sqrt((n - 2) / 110)) * scale;
    const baseAng = ((hash2(c.panel, c.cx, c.cz) % 6283) / 1000) * 1;
    for (let j = 0; j < n; j++) {
      const mi = c.members[j];
      const a = anchors[mi]!;
      const frac = Math.sqrt((j + 0.55) / n);
      const ang = baseAng + j * GOLDEN;
      let x = c.cx + Math.cos(ang) * maxR * frac;
      let z = c.cz + Math.sin(ang) * maxR * frac;
      x = Math.max(a.minX, Math.min(a.maxX, x));
      z = Math.max(a.minZ, Math.min(a.maxZ, z));
      pts[mi] = [x, z];
      counts[mi] = n;
    }
  }
  return { pts, counts };
}

/** Size/brightness attenuation for an object standing in a crowded hub. */
export function hubCrowding(count: number): { size: number; bright: number } {
  const n = Math.max(1, count);
  return {
    size: 1 / (1 + 0.025 * Math.sqrt(n - 1)),
    bright: 1 / Math.sqrt(1 + n / 80),
  };
}

/* ------------------------------------------------------------------ */
/* Scene-wide whole-object de-clumping                                 */
/* ------------------------------------------------------------------ */

interface SceneLike {
  points?: { positions: Float32Array; times: Float32Array; bright: Float32Array };
  lines?: { ends: Float32Array; times: Float32Array; bright: Float32Array };
  glyphs?: { centers: Float32Array; times: Float32Array; bright: Float32Array };
  bounds: { min: [number, number, number]; max: [number, number, number] };
  text?: unknown;
  world?: unknown;
}

interface Obj {
  key: number;
  sx: number; sy: number; sz: number; n: number;
  cx: number; cy: number; cz: number;
  radius: number;
  pt: number[];
  ln: number[];
  gl: number[];
}

/**
 * Phase 1J general aesthetic rule applied to every mark-based art type after its builder runs:
 * rides whose whole objects (same aTime group) share a centroid cluster are translated as whole
 * objects onto a golden-angle disc around that cluster, never vertex by vertex, so flowers, vines,
 * leaves and glyph strings keep their shape. Crowded clusters are also dimmed a little so additive
 * overlap does not white-out. Sparse scenes are left exactly as authored.
 */
export function relaxSceneCrowding(scene: SceneLike, skip = false): void {
  if (skip || scene.text || scene.world) return;
  const objs = new Map<number, Obj>();
  const ensure = (key: number): Obj => {
    let o = objs.get(key);
    if (!o) {
      o = { key, sx: 0, sy: 0, sz: 0, n: 0, cx: 0, cy: 0, cz: 0, radius: 0, pt: [], ln: [], gl: [] };
      objs.set(key, o);
    }
    return o;
  };
  const addSpan = (o: Obj, x: number, y: number, z: number): void => {
    o.sx += x; o.sy += y; o.sz += z; o.n++;
  };
  const P = scene.points, L = scene.lines, G = scene.glyphs;
  if (P) {
    for (let i = 0; i < P.times.length; i++) {
      const t = P.times[i];
      if (!Number.isFinite(t) || t <= -1e12) continue;
      const o = ensure(t);
      addSpan(o, P.positions[i * 3], P.positions[i * 3 + 1], P.positions[i * 3 + 2]);
      o.pt.push(i);
    }
  }
  if (L) {
    for (let i = 0; i < L.times.length; i++) {
      const t = L.times[i];
      if (!Number.isFinite(t) || t <= -1e12) continue;
      const o = ensure(t);
      addSpan(o, L.ends[i * 6], L.ends[i * 6 + 1], L.ends[i * 6 + 2]);
      addSpan(o, L.ends[i * 6 + 3], L.ends[i * 6 + 4], L.ends[i * 6 + 5]);
      o.ln.push(i);
    }
  }
  if (G) {
    const gn = Math.floor(G.times.length / 6);
    for (let g = 0; g < gn; g++) {
      const t = G.times[g * 6];
      if (!Number.isFinite(t) || t <= -1e12) continue;
      const o = ensure(t);
      addSpan(o, G.centers[g * 18], G.centers[g * 18 + 1], G.centers[g * 18 + 2]);
      o.gl.push(g);
    }
  }
  const all = [...objs.values()];
  if (all.length < 3) return;
  let totalVerts = 0;
  for (const o of all) totalVerts += o.n;
  const usable: Obj[] = [];
  for (const o of all) {
    if (o.n < 1 || (o.n > 30 && o.n > totalVerts * 0.30)) continue;
    o.cx = o.sx / o.n; o.cy = o.sy / o.n; o.cz = o.sz / o.n;
    usable.push(o);
  }
  if (usable.length < 3) return;
  // radius (centroid -> furthest vertex) for bounds clamping
  for (const o of usable) {
    let r2 = 0;
    if (P) for (const i of o.pt) {
      const dx = P.positions[i * 3] - o.cx, dz = P.positions[i * 3 + 2] - o.cz;
      r2 = Math.max(r2, dx * dx + dz * dz);
    }
    if (L) for (const i of o.ln) for (let k = 0; k < 2; k++) {
      const dx = L.ends[i * 6 + k * 3] - o.cx, dz = L.ends[i * 6 + k * 3 + 2] - o.cz;
      r2 = Math.max(r2, dx * dx + dz * dz);
    }
    o.radius = Math.sqrt(r2);
  }
  // cluster objects by centroid (same greedy hub radius as endpoints)
  const clusters: { panel: number; cx: number; cz: number; n: number; members: Obj[] }[] = [];
  for (const o of usable) {
    let found = -1, best = HUB_RADIUS * HUB_RADIUS;
    for (let c = 0; c < clusters.length; c++) {
      const cl = clusters[c];
      const dx = o.cx - cl.cx, dz = o.cz - cl.cz;
      const d2 = dx * dx + dz * dz;
      if (d2 <= best) { best = d2; found = c; }
    }
    if (found < 0) clusters.push({ panel: 0, cx: o.cx, cz: o.cz, n: 1, members: [o] });
    else {
      const cl = clusters[found];
      cl.cx = (cl.cx * cl.n + o.cx) / (cl.n + 1);
      cl.cz = (cl.cz * cl.n + o.cz) / (cl.n + 1);
      cl.n++;
      cl.members.push(o);
    }
  }
  const minX = scene.bounds.min[0], maxX = scene.bounds.max[0];
  const minZ = scene.bounds.min[2], maxZ = scene.bounds.max[2];
  for (const cl of clusters) {
    const n = cl.members.length;
    if (n < 3) continue;
    const maxR = Math.min(0.60, 0.03 + 0.46 * Math.sqrt(n / 70));
    const baseAng = ((hash2(0, cl.cx, cl.cz) % 6283) / 1000);
    const dim = 1 / Math.sqrt(1 + n / 45);
    for (let j = 0; j < n; j++) {
      const o = cl.members[j];
      const ang = baseAng + j * GOLDEN;
      const r = maxR * Math.sqrt((j + 0.55) / n);
      let nx = cl.cx + Math.cos(ang) * r;
      let nz = cl.cz + Math.sin(ang) * r;
      const loX = minX + o.radius, hiX = maxX - o.radius;
      const loZ = minZ + o.radius, hiZ = maxZ - o.radius;
      if (loX <= hiX) nx = Math.max(loX, Math.min(hiX, nx));
      if (loZ <= hiZ) nz = Math.max(loZ, Math.min(hiZ, nz));
      const dx = nx - o.cx, dz = nz - o.cz;
      if (P) for (const i of o.pt) {
        P.positions[i * 3] += dx; P.positions[i * 3 + 2] += dz;
        P.bright[i] *= dim;
      }
      if (L) for (const i of o.ln) {
        L.ends[i * 6] += dx; L.ends[i * 6 + 2] += dz;
        L.ends[i * 6 + 3] += dx; L.ends[i * 6 + 5] += dz;
        L.bright[i] *= dim;
      }
      if (G) for (const g of o.gl) {
        for (let k = 0; k < 6; k++) {
          const vi = g * 6 + k;
          G.centers[vi * 3] += dx; G.centers[vi * 3 + 2] += dz;
          G.bright[vi] *= dim;
        }
      }
    }
  }
}

/**
 * Phase 1L: ground-grid art types (POLLEN, BLOOMDATES, GLASSHOUSE) are tiled as whole scenes:
 * grid, structure and everything on top are copied as four smaller instances across the space so
 * the piece reads as a field of plots rather than one central platform surrounded by void.
 */
export function tileGroundScene(scene: {
  points?: { positions: Float32Array; times: Float32Array; bright: Float32Array; accent: Float32Array };
  lines?: { ends: Float32Array; times: Float32Array; bright: Float32Array; accent: Float32Array };
  glyphs?: { centers: Float32Array; corners: Float32Array; sizes: Float32Array; chars: Float32Array; alts: Float32Array; times: Float32Array; bright: Float32Array; accent: Float32Array };
  hits: { key: number; t: number; a: [number, number, number]; b?: [number, number, number] }[];
  bounds: { min: [number, number, number]; max: [number, number, number] };
  camera: { azimuthDeg: number; polarDeg: number; distanceMul: number };
}, copies = 9): void {
  const scale = 0.30;
  const spots: [number, number, number][] = [
    [-0.60, -0.60, 0.10], [0.0, -0.60, -0.08], [0.60, -0.60, 0.06],
    [-0.60, 0.0, -0.05], [0.0, 0.0, 0.0], [0.60, 0.0, 0.05],
    [-0.60, 0.60, -0.04], [0.0, 0.60, 0.08], [0.60, 0.60, -0.10],
  ];
  const yOff = 0.0;
  const T = (k: number, x: number, y: number, z: number): [number, number, number] => {
    const [ox, oz, yaw] = spots[k % spots.length];
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    return [ox + (x * cs - z * sn) * scale, y * scale + yOff, oz + (x * sn + z * cs) * scale];
  };
  const P = scene.points, L = scene.lines, G = scene.glyphs;
  if (P) {
    const pn = P.times.length;
    const pos = new Float32Array(pn * copies * 3), tm = new Float32Array(pn * copies);
    const br = new Float32Array(pn * copies), ac = new Float32Array(pn * copies);
    for (let k = 0; k < copies; k++) {
      for (let i = 0; i < pn; i++) {
        const o = k * pn + i;
        const q = T(k, P.positions[i * 3], P.positions[i * 3 + 1], P.positions[i * 3 + 2]);
        pos[o * 3] = q[0]; pos[o * 3 + 1] = q[1]; pos[o * 3 + 2] = q[2];
        tm[o] = P.times[i]; br[o] = P.bright[i]; ac[o] = P.accent[i];
      }
    }
    P.positions = pos; P.times = tm; P.bright = br; P.accent = ac;
  }
  if (L) {
    const ln = L.times.length;
    const ends = new Float32Array(ln * copies * 6), tm = new Float32Array(ln * copies);
    const br = new Float32Array(ln * copies), ac = new Float32Array(ln * copies);
    for (let k = 0; k < copies; k++) {
      for (let i = 0; i < ln; i++) {
        const o = k * ln + i;
        const a = T(k, L.ends[i * 6], L.ends[i * 6 + 1], L.ends[i * 6 + 2]);
        const b = T(k, L.ends[i * 6 + 3], L.ends[i * 6 + 4], L.ends[i * 6 + 5]);
        ends[o * 6] = a[0]; ends[o * 6 + 1] = a[1]; ends[o * 6 + 2] = a[2];
        ends[o * 6 + 3] = b[0]; ends[o * 6 + 4] = b[1]; ends[o * 6 + 5] = b[2];
        tm[o] = L.times[i]; br[o] = L.bright[i]; ac[o] = L.accent[i];
      }
    }
    L.ends = ends; L.times = tm; L.bright = br; L.accent = ac;
  }
  if (G) {
    const gn = Math.floor(G.times.length / 6);
    const n = gn * 6;
    const centers = new Float32Array(n * copies * 3), corners = new Float32Array(n * copies * 2);
    const sizes = new Float32Array(n * copies), chars = new Float32Array(n * copies), alts = new Float32Array(n * copies);
    const tm = new Float32Array(n * copies), br = new Float32Array(n * copies), ac = new Float32Array(n * copies);
    for (let k = 0; k < copies; k++) {
      for (let i = 0; i < n; i++) {
        const o = k * n + i;
        const q = T(k, G.centers[i * 3], G.centers[i * 3 + 1], G.centers[i * 3 + 2]);
        centers[o * 3] = q[0]; centers[o * 3 + 1] = q[1]; centers[o * 3 + 2] = q[2];
        corners[o * 2] = G.corners[i * 2]; corners[o * 2 + 1] = G.corners[i * 2 + 1];
        sizes[o] = G.sizes[i] * scale; chars[o] = G.chars[i]; alts[o] = G.alts[i];
        tm[o] = G.times[i]; br[o] = G.bright[i]; ac[o] = G.accent[i];
      }
    }
    G.centers = centers; G.corners = corners; G.sizes = sizes;
    G.chars = chars; G.alts = alts; G.times = tm; G.bright = br; G.accent = ac;
  }
  const oldHits = scene.hits.slice();
  scene.hits = [];
  for (let k = 0; k < copies; k++) {
    const ka = k * 1000003;
    for (const h of oldHits) {
      const a = T(k, h.a[0], h.a[1], h.a[2]);
      const hit = { ...h, key: ka + h.key, a };
      if (h.b) hit.b = T(k, h.b[0], h.b[1], h.b[2]);
      scene.hits.push(hit);
    }
  }
  scene.bounds = { min: [-0.95, -0.30, -0.95], max: [0.95, 0.42, 0.95] };
}

