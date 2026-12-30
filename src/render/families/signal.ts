/**
 * SIGNAL-register art forms — Phase 1B world shaders (docs/2026-12-29-phase1b-worlds.md).
 *
 * The Phase-1 chart-like SIGNAL forms (a contained text rectangle, a weekday×hour heat grid
 * with visible rows, a schematic axis) are gone. SIGNAL is now a full-bleed procedural world
 * driven by trip-derived choreography parameters; data is never drawn as axes or tables.
 */
import type { Trip } from '../../data/types';
import type { PresetScene } from '../types';
import { buildWorldScene } from './worldForms';

type Builder = (trips: Trip[], cutoff: number, seed: number) => PresetScene;

export interface SignalMeta {
  id: string;
  register: 'signal';
  role: 'visual' | 'typographic';
  needs?: readonly string[];
  tags: Record<string, number>;
  legend: string;
  material: 'world';
}

function world(id: 'asciiVoid' | 'ikedaTunnel' | 'vectorStorm'): Builder {
  return (trips, cutoff, seed) => buildWorldScene(id, 'signal', trips, cutoff, seed);
}

export const dataRain: { meta: SignalMeta; build: Builder } = {
  meta: {
    id: 'dataRain',
    register: 'signal',
    role: 'typographic',
    needs: ['coords'],
    tags: { commuter: 0.5, fleet: 0.6, longhaul: 0.4 },
    legend: 'a corridor of glowing glyph cells streaming past in deep space',
    material: 'world',
  },
  build: world('asciiVoid'),
};

export const luminousField: { meta: SignalMeta; build: Builder } = {
  meta: {
    id: 'luminousField',
    register: 'signal',
    role: 'visual',
    tags: { commuter: 0.8, fleet: 0.4, longhaul: 0.4 },
    legend: 'a corridor of geometric flowers, each bloom chosen and spaced by your rides',
    material: 'world',
  },
  build: world('ikedaTunnel'),
};

export const circuit: { meta: SignalMeta; build: Builder } = {
  meta: {
    id: 'circuit',
    register: 'signal',
    role: 'visual',
    tags: { longhaul: 0.6, marathon: 0.5, directional: 0.4 },
    legend: 'rotating gear fields and ladders, hard-cut on the beat',
    material: 'world',
  },
  build: world('vectorStorm'),
};
