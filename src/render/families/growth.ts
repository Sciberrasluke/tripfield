/**
 * GROWTH-register art forms — Phase 1B world shaders (docs/2026-12-29-phase1b-worlds.md).
 *
 * Replaces the literal Phase-1 solids (point-cloud macros, a river-delta line diagram, a flock
 * of scattered points) with full-bleed procedural worlds: a domain-warped organic bloom, a
 * volumetric particle ocean and a bioluminescent deep field. Trips only shape the motion.
 */
import type { Trip } from '../../data/types';
import type { PresetScene } from '../types';
import { buildWorldScene } from './worldForms';

type Builder = (trips: Trip[], cutoff: number, seed: number) => PresetScene;

export interface GrowthMeta {
  id: string;
  register: 'growth';
  role: string;
  needs: string[];
  tags: string[];
  legend: string;
  material: 'world';
}

function world(id: 'mycelialBloom' | 'particleOcean' | 'deepField'): Builder {
  return (trips, cutoff, seed) => buildWorldScene(id, 'growth', trips, cutoff, seed);
}

export const volumetricBloom: Builder = world('mycelialBloom');
export const weatherDelta: Builder = world('particleOcean');
export const flock: Builder = world('deepField');

export const VOLUMETRIC_BLOOM_META: GrowthMeta = {
  id: 'volumetric-bloom',
  register: 'growth',
  role: 'A domain-warped organic bloom: glowing petals, emissive veins and a hot core in dark depth.',
  needs: ['coords', 'km', 'fare'],
  tags: ['bloom', 'volume', 'organic', 'petals', 'mycelial', 'luminous'],
  legend: 'an organic bloom breathing in the dark, veins lit from within',
  material: 'world',
};

export const WEATHER_DELTA_META: GrowthMeta = {
  id: 'weather-delta',
  register: 'growth',
  role: 'A volumetric particle ocean / star field with flowing nebula clouds and warp bursts.',
  needs: ['coords', 'km', 'fare', 'time'],
  tags: ['particle', 'ocean', 'starfield', 'nebula', 'warp', 'volume'],
  legend: 'a luminous particle ocean streaming past, stars stretching on the beat',
  material: 'world',
};

export const FLOCK_META: GrowthMeta = {
  id: 'bioluminescent-flock',
  register: 'growth',
  role: 'Bioluminescent volumetric fog with caustic folds, a drifting bloom and rising motes.',
  needs: ['km', 'fare', 'time'],
  tags: ['fog', 'bioluminescence', 'deep-field', 'motes', 'caustics'],
  legend: 'glowing fog and rising motes in the deep field',
  material: 'world',
};
