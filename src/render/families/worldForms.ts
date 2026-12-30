/**
 * Phase 1B world-form helper: turns a trip set into full-screen procedural world scenes.
 *
 * The art directive (docs/2026-12-29-phase1b-worlds.md): data is CHOREOGRAPHY, not a chart.
 * Trips only set energy / density / speed / palette / complexity for the shader; no axes,
 * rows, labels or data tables are ever drawn. Each builder is a pure function returning a
 * PresetScene with `world` set and no marks — the engine renders the WorldLayer instead.
 */
import type { Trip } from '../../data/types';
import type { PresetScene } from '../types';
import type { WorldId, WorldParams } from '../worlds/types';

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5;
}

/** Deterministic, data-derived choreography parameters (never literal data depiction). */
export function worldParams(trips: readonly Trip[], cutoff: number, seed: number): WorldParams {
  let n = 0;
  let km = 0;
  let night = 0;
  let fareRank = 0;
  let fareN = 0;
  let tMin = Infinity;
  let tMax = -Infinity;
  const cities = new Set<string>();
  for (const t of trips) {
    if (t.t0 > cutoff) continue;
    n++;
    if (t.km !== null) km += t.km;
    if (t.hour >= 21 || t.hour < 6) night++;
    if (t.fareRank !== null) { fareRank += t.fareRank; fareN++; }
    if (t.city) cities.add(t.city.toLowerCase());
    if (t.t0 < tMin) tMin = t.t0;
    if (t.t0 > tMax) tMax = t.t0;
  }
  const meanKm = n > 0 ? km / n : 6;
  const spanDays = Number.isFinite(tMin) && Number.isFinite(tMax) ? Math.max(1, (tMax - tMin) / 86400000) : 30;
  const nightShare = n > 0 ? night / n : 0.3;
  const meanFareRank = fareN > 0 ? fareRank / fareN : 0.4;
  const cityCount = Math.max(1, cities.size);
  const s = (Math.trunc(Number.isFinite(seed) ? seed : 1) >>> 0);
  return {
    seed: s % 997,
    energy: clamp01(0.28 + meanKm / 45 + nightShare * 0.12),
    density: clamp01(0.35 + Math.log10(n + 1) / 6 + Math.min(0.2, cityCount * 0.04)),
    speed: Math.max(0.45, Math.min(2.6, 0.7 + meanKm / 28 + (spanDays < 60 ? 0.2 : 0))),
    palette: (s + cityCount + Math.round(meanFareRank * 3)) % 8,
    complexity: clamp01(0.35 + Math.min(0.35, cityCount * 0.07) + meanFareRank * 0.2),
  };
}

/** Build a pure world PresetScene (world shader id + params; no marks). */
export function buildWorldScene(
  id: WorldId, register: 'signal' | 'growth' | 'place', trips: Trip[], cutoff: number, seed: number,
): PresetScene {
  return {
    bounds: { min: [-1, -1, -1], max: [1, 1, 1] },
    camera: { azimuthDeg: 0, polarDeg: 60, distanceMul: 1.8 },
    aggregate: false,
    hits: [],
    register,
    material: 'world',
    world: { id, params: worldParams(trips, cutoff, seed) },
  };
}
