/** World-form contract (docs/2026-12-29-phase1b-worlds.md). Pure types: no three, no DOM. */

/** The eight full-screen procedural worlds of Phase 1B. */
export type WorldId =
  | 'ikedaTunnel'
  | 'asciiVoid'
  | 'vectorStorm'
  | 'mycelialBloom'
  | 'deepField'
  | 'terraIncognita'
  | 'particleOcean'
  | 'auroraFront';

/**
 * Behaviour inputs derived from trips. Data is choreography, not a chart: these shape the
 * world's density, speed, palette, energy and complexity — they are never drawn literally.
 */
export interface WorldParams {
  seed: number;
  energy: number;
  density: number;
  speed: number;
  palette: number;
  complexity: number;
}

/** Audio-reactive levels, each 0..1 (level / bass / high / beat envelope). */
export interface WorldAudio {
  level: number;
  bass: number;
  high: number;
  beat: number;
}

/** Camera offset in degrees (same convention as the engine's camera: az = azimuth, pol = polar). */
export interface WorldCamera {
  az: number;
  pol: number;
}
