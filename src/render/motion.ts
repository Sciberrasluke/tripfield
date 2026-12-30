/**
 * Phase 1I per-art-type motion profiles.
 *
 * Motion has to respect what position means in each form:
 *  - anchored forms (BLOOMCLOCK, RINGS, HELIOTROPE, CANOPY, SIGNAL GARDEN, GLASSHOUSE, ...):
 *    data lives at fixed positions (radius/hour/place), so objects only spin on the spot and
 *    grow/shrink (no drift/bob). Some get a tiny bob only where the concept allows it.
 *  - free flora (ROOTS: vines, ferns, grass, lily, seedfall, chandelier): can sway, drift and bob.
 *  - typographic forms: minimal motion so glyphs stay readable.
 *  - FIELD LOG (receipt): no motion.
 * Values: spin = radians around the object's own pivot (sin); grow = relative scale amplitude
 * around the pivot; drift = world units of lateral sway; bob = world units vertical bob.
 */
import type { PresetId } from './types';

export interface MotionProfile {
  spin: number;
  grow: number;
  drift: number;
  bob: number;
}

export const MOTION_NONE: MotionProfile = { spin: 0, grow: 0, drift: 0, bob: 0 };
const ANCHORED: MotionProfile = { spin: 0.06, grow: 0.11, drift: 0, bob: 0 };
const FREE_FLORA: MotionProfile = { spin: 0.10, grow: 0.15, drift: 0.024, bob: 0.032 };

const BY_ID: Record<string, Partial<MotionProfile>> = {
  /* ROOTS: free flora, move as whole plants; typographic ones stay put */
  rootwork: { spin: 0.13, grow: 0.16, drift: 0.022, bob: 0.028 },
  vine: { spin: 0.20, grow: 0.20, drift: 0.032, bob: 0.042 },
  mycelium: { spin: 0.09, grow: 0.16, drift: 0.045, bob: 0.024 },
  fern: { spin: 0.22, grow: 0.18, drift: 0.022, bob: 0.038 },
  seedfall: { spin: 0.10, grow: 0.16, drift: 0.055, bob: 0.055 },
  lily: { spin: 0.10, grow: 0.14, drift: 0.028, bob: 0.040 },
  grassway: { spin: 0.10, grow: 0.17, drift: 0.018, bob: 0.030 },
  roadbouquet: { spin: 0.10, grow: 0.14, drift: 0.020, bob: 0.030 },
  fieldnotes: { spin: 0.015, grow: 0.04, drift: 0, bob: 0.006 },
  specimen: { spin: 0.02, grow: 0.05, drift: 0, bob: 0.006 },
  bloomChandelier: { spin: 0.09, grow: 0.12, drift: 0.008, bob: 0.045 },

  /* CANOPY: geographic placement matters -> anchored; particle ocean blooms gently breathe */
  canopy: { spin: 0.04, grow: 0.09, drift: 0, bob: 0 },
  greenhouse: { spin: 0.03, grow: 0.07, drift: 0, bob: 0 },
  meadow: { spin: 0.07, grow: 0.09, drift: 0.008, bob: 0.01 },
  mushroom: { spin: 0.04, grow: 0.09, drift: 0, bob: 0.008 },
  liana: { spin: 0.07, grow: 0.09, drift: 0.006, bob: 0.015 },
  reef: { spin: 0.05, grow: 0.09, drift: 0, bob: 0.01 },
  cityinbloom: { spin: 0.04, grow: 0.08, drift: 0, bob: 0 },
  pollen: { spin: 0.012, grow: 0.03, drift: 0.004, bob: 0.008 },
  bloomdates: { spin: 0.012, grow: 0.03, drift: 0, bob: 0.004 },
  glasshouseDome: { spin: 0.025, grow: 0.08, drift: 0, bob: 0 },
  weatherDelta: { spin: 0.05, grow: 0.10, drift: 0, bob: 0 },

  /* HELIOTROPE: direction/bearing positions are data -> anchored; dandelion may float */
  heliotrope: { spin: 0.06, grow: 0.10, drift: 0, bob: 0 },
  dandelion: { spin: 0.05, grow: 0.09, drift: 0.014, bob: 0.02 },
  tendril: { spin: 0.08, grow: 0.10, drift: 0.008, bob: 0.015 },
  lotus: { spin: 0.045, grow: 0.08, drift: 0, bob: 0.01 },
  fernrose: { spin: 0.06, grow: 0.09, drift: 0.006, bob: 0.012 },
  seedmobile: { spin: 0.06, grow: 0.10, drift: 0.010, bob: 0.016 },
  bearings: { spin: 0.01, grow: 0.03, drift: 0, bob: 0.004 },
  polaris: { spin: 0.01, grow: 0.03, drift: 0, bob: 0.006 },
  signalGarden: { spin: 0.055, grow: 0.08, drift: 0, bob: 0 },

  /* BLOOMCLOCK: flowers are data at fixed hour/radius positions -> spin on the spot only */
  bloomclock: { spin: 0.075, grow: 0.12, drift: 0, bob: 0 },
  phyllotaxis: { spin: 0.06, grow: 0.10, drift: 0, bob: 0 },
  circadian: { spin: 0.08, grow: 0.12, drift: 0, bob: 0 },
  reedbed: { spin: 0.09, grow: 0.09, drift: 0, bob: 0.012 },
  tidepool: { spin: 0.05, grow: 0.10, drift: 0, bob: 0.008 },
  clockvine: { spin: 0.06, grow: 0.10, drift: 0, bob: 0.008 },
  phenology: { spin: 0.01, grow: 0.03, drift: 0, bob: 0.003 },
  chronobloom: { spin: 0.01, grow: 0.03, drift: 0, bob: 0.003 },

  /* RINGS: ring radius = distance data -> anchored; only spin/breathe on the spot */
  rings: { spin: 0.04, grow: 0.09, drift: 0, bob: 0 },
  vinegrowth: { spin: 0.05, grow: 0.10, drift: 0, bob: 0 },
  fiddlehead: { spin: 0.08, grow: 0.09, drift: 0, bob: 0.01 },
  seedpods: { spin: 0.05, grow: 0.10, drift: 0, bob: 0.012 },
  riverbend: { spin: 0.04, grow: 0.08, drift: 0, bob: 0 },
  rootspiral: { spin: 0.05, grow: 0.09, drift: 0, bob: 0 },
  ringcount: { spin: 0.01, grow: 0.03, drift: 0, bob: 0 },
  herbarium: { spin: 0.01, grow: 0.03, drift: 0, bob: 0.003 },
  seedOrbit: { spin: 0.045, grow: 0.08, drift: 0, bob: 0 },
};

const DEFAULT_BY_PRESET: Record<PresetId, MotionProfile> = {
  roads: FREE_FLORA,
  city: ANCHORED,
  compass: ANCHORED,
  clock: ANCHORED,
  odo: ANCHORED,
  receipt: MOTION_NONE,
};

export function motionFor(id: string, preset: PresetId): MotionProfile {
  if (preset === 'receipt') return MOTION_NONE;
  const base = DEFAULT_BY_PRESET[preset] ?? ANCHORED;
  const over = BY_ID[id];
  return over ? { ...base, ...over } : base;
}
