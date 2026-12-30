/**
 * PLACE-register art forms — Phase 1B world shaders (docs/2026-12-29-phase1b-worlds.md).
 *
 * Replaces the literal ground-plinth diagram and block skyline with full-bleed worlds that
 * feel like somewhere you are moving through: a fogged ridgeline horizon with luminous routes
 * (TERRA INCOGNITA) and volumetric aurora curtains over a dark horizon (AURORA FRONT).
 */
import type { Trip } from '../../data/types';
import type { PresetScene } from '../types';
import { buildWorldScene } from './worldForms';

export function buildGroundTerrain(trips: Trip[], cutoff: number, seed: number): PresetScene {
  return buildWorldScene('terraIncognita', 'place', trips, cutoff, seed);
}

export function buildHorizonCity(trips: Trip[], cutoff: number, seed: number): PresetScene {
  return buildWorldScene('auroraFront', 'place', trips, cutoff, seed);
}

export const groundTerrainMeta = {
  id: 'groundTerrain',
  register: 'place' as const,
  role: 'visual' as const,
  needs: ['coords'] as const,
  tags: ['place', 'terrain', 'horizon', 'ridgeline', 'routes'],
  legend: 'a fogged horizon of ridgelines with luminous routes flowing across it',
  material: 'world',
};

export const horizonCityMeta = {
  id: 'horizonCity',
  register: 'place' as const,
  role: 'visual' as const,
  needs: ['coords'] as const,
  tags: ['place', 'aurora', 'sky', 'horizon', 'curtains'],
  legend: 'volumetric aurora curtains rippling over a dark horizon',
  material: 'world',
};
