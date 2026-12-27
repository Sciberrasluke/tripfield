import type { ScreenPoint } from './camera';
import type { Hit, Vec3 } from './types';

const TIE_EPS = 1e-7;

function dist2(a: ScreenPoint, b: ScreenPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** Squared distance from point p to segment ab (endpoints included). */
export function pointSegmentDist2(p: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) return dist2(p, a);
  let t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = a.x + t * vx;
  const qy = a.y + t * vy;
  const dx = p.x - qx;
  const dy = p.y - qy;
  return dx * dx + dy * dy;
}

export interface HitMetrics { d2: number; endD2: number }

function quadSlice(a: ScreenPoint, b: ScreenPoint, p: ScreenPoint): number {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

const hitRect = (hit: Hit): { x0: number; x1: number; y0: number; y1: number } | null => hit.row ?? null;
const isRay = (hit: Hit): boolean => hit.ray === true;

/** Distance from a point to a hit's geometry: segment, point, printed row rectangle or ray. */
export function hitMetrics(hit: Hit, project: (v: Vec3) => ScreenPoint, point: ScreenPoint): HitMetrics {
  const r = hitRect(hit);
  if (r) {
    const tl = project([r.x0, r.y0, 0]);
    const tr = project([r.x1, r.y0, 0]);
    const br = project([r.x1, r.y1, 0]);
    const bl = project([r.x0, r.y1, 0]);
    const corners = [tl, tr, br, bl];
    const edges: Array<[ScreenPoint, ScreenPoint]> = [[tl, tr], [tr, br], [br, bl], [bl, tl]];
    let inside = true;
    let sign = 0;
    for (const [a, b] of edges) {
      const s = quadSlice(a, b, point);
      if (Math.abs(s) > 1e-9) {
        if (sign === 0) sign = Math.sign(s);
        else if (Math.sign(s) !== sign) { inside = false; break; }
      }
    }
    const d2 = inside ? 0 : Math.min(...edges.map(([a, b]) => pointSegmentDist2(point, a, b)));
    const endD2 = Math.min(...corners.map((c) => dist2(point, c)));
    return { d2, endD2 };
  }
  const a = project(hit.a);
  const b = hit.b ? project(hit.b) : null;
  const d2 = b ? pointSegmentDist2(point, a, b) : dist2(point, a);
  let endD2: number;
  if (b) endD2 = isRay(hit) ? dist2(point, b) : Math.min(dist2(point, a), dist2(point, b));
  else endD2 = dist2(point, a);
  return { d2, endD2 };
}

/**
 * Field-response hit test. `project` must already include the passive shift.
 * Hidden future marks (t > cutoff) are skipped; ties go to the nearest endpoint,
 * then to the lowest stable key.
 */
export function pickHit(
  hits: readonly Hit[],
  project: (v: Vec3) => ScreenPoint,
  point: ScreenPoint,
  radius: number,
  cutoff: number,
): Hit | null {
  const r2 = radius * radius;
  let best: Hit | null = null;
  let bestD2 = Infinity;
  let bestEndD2 = Infinity;
  for (const hit of hits) {
    if (hit.t > cutoff) continue;
    const { d2, endD2 } = hitMetrics(hit, project, point);
    if (d2 > r2) continue;
    let better = false;
    if (best === null || d2 < bestD2 - TIE_EPS) better = true;
    else if (Math.abs(d2 - bestD2) <= TIE_EPS) {
      if (endD2 < bestEndD2 - TIE_EPS) better = true;
      else if (Math.abs(endD2 - bestEndD2) <= TIE_EPS && hit.key < best.key) better = true;
    }
    if (better) {
      best = hit;
      bestD2 = d2;
      bestEndD2 = endD2;
    }
  }
  return best;
}

/** B.7 zoom fallback: index of the closest point within radius r, else null. Ties keep the first. */
export function nearestToCentre(pts: ReadonlyArray<{ x: number; y: number }>, cx: number, cy: number, r: number): number | null {
  const r2 = r * r;
  let best: number | null = null;
  let bestD2 = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const dx = pts[i].x - cx;
    const dy = pts[i].y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 <= r2 && (best === null || d2 < bestD2)) {
      best = i;
      bestD2 = d2;
    }
  }
  return best;
}

/** Ink priority: preview > pin > default accent. */
export function resolveFocus<T extends Hit>(preview: T | null | undefined, pin: T | null | undefined): T | null {
  return preview ?? pin ?? null;
}
