/**
 * WorldLayer — the Phase 1B full-bleed procedural worlds (docs/2026-12-29-phase1b-worlds.md).
 *
 * One Mesh (PlaneGeometry(2,2) + ShaderMaterial) per layer, added to the engine's existing
 * THREE.Scene. The vertex stage writes clip space directly, so the mesh covers the whole frame
 * regardless of the PerspectiveCamera and renders first (renderOrder -1000, depthTest/Write off).
 * One ShaderMaterial is compiled lazily per WorldId and cached; the swapped materials share one
 * uniform record, so update() writes every world's state once and switching worlds costs nothing.
 *
 * No DOM, network or console use: three objects only. Does not touch the engine itself.
 */
import { Mesh, PlaneGeometry, ShaderMaterial, type IUniform } from 'three';
import { WORLD_FRAGMENTS, WORLD_VERTEX } from './glsl';
import type { WorldAudio, WorldCamera, WorldId, WorldParams } from './types';

export type { WorldAudio, WorldCamera, WorldId, WorldParams } from './types';

/** Every world id, in SIGNAL / GROWTH / PLACE order (docs §Worlds). */
export const WORLD_IDS: readonly WorldId[] = [
  'ikedaTunnel',
  'asciiVoid',
  'vectorStorm',
  'mycelialBloom',
  'deepField',
  'particleOcean',
  'terraIncognita',
  'auroraFront',
];

const DEFAULT_WORLD: WorldId = 'ikedaTunnel';

/** Neutral behaviour inputs used for any missing or non-finite param. */
export const WORLD_PARAM_DEFAULTS: Readonly<WorldParams> = {
  seed: 1,
  energy: 0.5,
  density: 0.5,
  speed: 1,
  palette: 0,
  complexity: 0.5,
};

/** Uniform names set on the world material (all 13 from the phase-1B contract). */
export const WORLD_UNIFORMS = [
  'uTime', 'uSeed', 'uEnergy', 'uDensity', 'uSpeed', 'uPalette', 'uComplexity',
  'uLevel', 'uBass', 'uHigh', 'uBeat', 'uCamAz', 'uCamPol', 'uInk', 'uAccent',
] as const;

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
function wrap(v: number, m: number): number {
  return ((v % m) + m) % m;
}
function unit(v: unknown): number {
  return clamp(num(v, 0), 0, 1);
}

/**
 * Owns the full-screen world quad. Lifecycle: construct, add `mesh` to the scene, call
 * `setWorld` for each act, `update` every frame, `setVisible` to show/hide, `dispose` with the
 * renderer.
 */
export class WorldLayer {
  private readonly geometry: PlaneGeometry;
  private readonly uniforms: Record<string, IUniform>;
  private readonly materials = new Map<WorldId, ShaderMaterial>();
  private readonly quad: Mesh<PlaneGeometry, ShaderMaterial>;
  private current: WorldId = DEFAULT_WORLD;
  private disposed = false;

  constructor() {
    this.geometry = new PlaneGeometry(2, 2);
    this.uniforms = {
      uTime: { value: 0 },
      uSeed: { value: WORLD_PARAM_DEFAULTS.seed },
      uEnergy: { value: WORLD_PARAM_DEFAULTS.energy },
      uDensity: { value: WORLD_PARAM_DEFAULTS.density },
      uSpeed: { value: WORLD_PARAM_DEFAULTS.speed },
      uPalette: { value: WORLD_PARAM_DEFAULTS.palette },
      uComplexity: { value: WORLD_PARAM_DEFAULTS.complexity },
      uLevel: { value: 0 },
      uBass: { value: 0 },
      uHigh: { value: 0 },
      uBeat: { value: 0 },
      uCamAz: { value: 0 },
      uCamPol: { value: 0 },
      uInk: { value: [0.93, 0.92, 0.89] },
      uAccent: { value: [0.78, 1.0, 0.12] },
    };
    this.quad = new Mesh(this.geometry, this.materialFor(DEFAULT_WORLD));
    this.quad.frustumCulled = false;
    this.quad.renderOrder = -1000;
    // Clip-space output ignores the model matrix, so skip the per-frame matrix update.
    this.quad.matrixAutoUpdate = false;
  }

  /** The full-screen quad to add to the scene. */
  get mesh(): Mesh {
    return this.quad;
  }

  /** The world currently bound to the quad (for diagnostics / tests). */
  get world(): WorldId {
    return this.current;
  }

  /**
   * Bind a world and its behaviour inputs. Unknown ids fall back to the default world; params are
   * clamped (energy/density/complexity 0..1, speed 0.1..4, palette a 0..7 scheme index, seed
   * wrapped) so a bad caller can never produce NaN uniforms.
   */
  setWorld(id: WorldId, params: WorldParams): void {
    if (this.disposed) return;
    const next = Object.prototype.hasOwnProperty.call(WORLD_FRAGMENTS, id) ? id : DEFAULT_WORLD;
    this.quad.material = this.materialFor(next);
    this.current = next;
    this.applyParams(params);
  }

  /** Per-frame state: clock in seconds, audio levels and camera az/pol in degrees (parallax). */
  update(timeSec: number, audio: WorldAudio, camera: WorldCamera): void {
    if (this.disposed) return;
    const u = this.uniforms;
    const a: Partial<WorldAudio> | undefined = audio;
    const c: Partial<WorldCamera> | undefined = camera;
    u.uTime.value = num(timeSec, 0);
    u.uLevel.value = unit(a?.level);
    u.uBass.value = unit(a?.bass);
    u.uHigh.value = unit(a?.high);
    u.uBeat.value = unit(a?.beat);
    u.uCamAz.value = num(c?.az, 0);
    u.uCamPol.value = num(c?.pol, 0);
  }

  /** Phase 1H: feed the active ART_STYLES finish (ink + accent hex) into the world shaders. */
  setStyle(ink: string, accent: string): void {
    if (this.disposed) return;
    const i = hexRgb(ink), a = hexRgb(accent);
    const ui = this.uniforms.uInk.value as number[];
    const ua = this.uniforms.uAccent.value as number[];
    ui[0] = i[0]; ui[1] = i[1]; ui[2] = i[2];
    ua[0] = a[0]; ua[1] = a[1]; ua[2] = a[2];
  }

  /** Show or hide the world quad (engine hides it for legacy point/line scenes). */
  setVisible(on: boolean): void {
    if (this.disposed) return;
    this.quad.visible = !!on;
  }

  /** Free the plane geometry, every cached world material and detach the quad from its parent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.quad.removeFromParent();
    for (const mat of this.materials.values()) mat.dispose();
    this.materials.clear();
    this.geometry.dispose();
  }

  private applyParams(params: Partial<WorldParams> | null | undefined): void {
    const p = params ?? WORLD_PARAM_DEFAULTS;
    const u = this.uniforms;
    u.uSeed.value = wrap(num(p.seed, WORLD_PARAM_DEFAULTS.seed), 997);
    u.uEnergy.value = clamp(num(p.energy, WORLD_PARAM_DEFAULTS.energy), 0, 1);
    u.uDensity.value = clamp(num(p.density, WORLD_PARAM_DEFAULTS.density), 0, 1);
    u.uSpeed.value = clamp(num(p.speed, WORLD_PARAM_DEFAULTS.speed), 0.1, 4);
    u.uPalette.value = wrap(Math.round(num(p.palette, WORLD_PARAM_DEFAULTS.palette)), 8);
    u.uComplexity.value = clamp(num(p.complexity, WORLD_PARAM_DEFAULTS.complexity), 0, 1);
  }

  /** One ShaderMaterial per world id, created on first use and cached. They share this.uniforms. */
  private materialFor(id: WorldId): ShaderMaterial {
    let mat = this.materials.get(id);
    if (!mat) {
      mat = new ShaderMaterial({
        name: `tripfield.world.${id}`,
        uniforms: this.uniforms,
        vertexShader: WORLD_VERTEX,
        fragmentShader: WORLD_FRAGMENTS[id],
        depthTest: false,
        depthWrite: false,
        transparent: false,
      });
      mat.depthTest = false;
      mat.depthWrite = false;
      this.materials.set(id, mat);
    }
    return mat;
  }
}

function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(typeof hex === 'string' ? hex.trim() : '');
  if (!m) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
