/**
 * Lazy gateway to the geometry builders in arttypes.ts. The landing/boot bundle keeps only the
 * light metadata registry (artRegistry.ts); the art chunk loads in the background at startApp and
 * is awaited before any scene build (file load, random sample, or shared-link boot).
 */
import type { Trip } from '../data/types';
import type { PresetId, PresetScene } from './types';

type BuildArtScene = (preset: PresetId, artIndex: number, trips: Trip[], cutoff: number, seed: number) => PresetScene;

let build: BuildArtScene | null = null;
let pending: Promise<void> | null = null;

export function artBuildersReady(): boolean {
  return build !== null;
}

/** Start (or reuse) the lazy art chunk request. Resolves once buildArtScene is callable. */
export function loadArtBuilders(): Promise<void> {
  if (build) return Promise.resolve();
  if (!pending) {
    pending = import('./arttypes')
      .then((mod) => { build = mod.buildArtScene; })
      .catch((err) => { pending = null; throw err; });
  }
  return pending;
}

/** Synchronous build after loadArtBuilders() resolved; callers gate on loadArtBuilders. */
export function buildArtSceneNow(
  preset: PresetId, artIndex: number, trips: Trip[], cutoff: number, seed: number,
): PresetScene {
  if (!build) throw new Error('Art builders have not loaded');
  return build(preset, artIndex, trips, cutoff, seed);
}
