import type { RegisterShader } from './shaders';

/**
 * TRIPFIELD Phase 1D screen FX — the After Effects-style authored event slate.
 *
 * Three moves (docs/research: Domer AE transitions, aelibs, No Film School), each short and
 * eased like an AE adjustment layer trimmed to the accent, never a constant filter:
 *   1 zoomThrough        eased zoom-in + radial blur + glow lift (clean zoom transition)
 *   2 displacementReveal animated fbm displacement + soft light-edge dissolve resolving the form
 *   3 chromaticPunch     prism radial channel split + scale punch + glow, keys back to zero
 *
 * The host (PostPipeline) only raises uActive for the duration of a triggered move and drives
 * uProgress 0..1 across it (sin envelope in the shader); with no audio pass, uActive stays 0 and
 * the shader is an exact passthrough. No band-shear, no block tearing, no flashing.
 * Pure module: no browser globals, no logging, no three import (type-only).
 */

export type FxUniformName =
  | 'tDiffuse' | 'uTime' | 'uActive' | 'uStrength' | 'uMode' | 'uProgress'
  | 'uLevel' | 'uBass' | 'uHigh' | 'uBeat' | 'uSeed';

export const FX_UNIFORMS = [
  'tDiffuse', 'uTime', 'uActive', 'uStrength', 'uMode', 'uProgress', 'uLevel', 'uBass', 'uHigh', 'uBeat', 'uSeed',
] as const satisfies readonly FxUniformName[];

/** The authored move slate (0 = no move). */
export const FX_MODES = ['off', 'zoomThrough', 'displacementReveal', 'chromaticPunch'] as const;
export type FxModeName = (typeof FX_MODES)[number];

/** Seconds each move is trimmed to at 24 fps logic (8/7/5 frames). */
export const FX_DURATION: Record<number, number> = { 1: 0.34, 2: 0.30, 3: 0.22 };

export interface FxState {
  time: number;
  active: boolean;
  strength: number;
  mode: number;
  progress: number;
  level: number;
  bass: number;
  high: number;
  beat: number;
  seed: number;
}

export const FX_DEFAULTS: Readonly<FxState> = Object.freeze({
  time: 0, active: false, strength: 1, mode: 0, progress: 0, level: 0, bass: 0, high: 0, beat: 0, seed: 1,
});

export type FxUniforms = {
  tDiffuse: { value: unknown };
  uTime: { value: number };
  uActive: { value: number };
  uStrength: { value: number };
  uMode: { value: number };
  uProgress: { value: number };
  uLevel: { value: number };
  uBass: { value: number };
  uHigh: { value: number };
  uBeat: { value: number };
  uSeed: { value: number };
};

export function createFxUniforms(): FxUniforms {
  return {
    tDiffuse: { value: null },
    uTime: { value: FX_DEFAULTS.time },
    uActive: { value: 0 },
    uStrength: { value: FX_DEFAULTS.strength },
    uMode: { value: 0 },
    uProgress: { value: 0 },
    uLevel: { value: 0 },
    uBass: { value: 0 },
    uHigh: { value: 0 },
    uBeat: { value: 0 },
    uSeed: { value: FX_DEFAULTS.seed },
  };
}

export interface FxFrameState {
  time?: number;
  active?: boolean | number;
  strength?: number;
  mode?: number;
  progress?: number;
  level?: number;
  bass?: number;
  high?: number;
  beat?: number;
  seed?: number;
}

export function applyFxState(uniforms: FxUniforms, state: FxFrameState): void {
  if (state.time !== undefined && Number.isFinite(state.time)) uniforms.uTime.value = state.time;
  if (state.active !== undefined) uniforms.uActive.value = Number(state.active) >= 0.5 ? 1 : 0;
  if (state.strength !== undefined) uniforms.uStrength.value = clamp01(state.strength);
  if (state.mode !== undefined) uniforms.uMode.value = wrapMode(state.mode);
  if (state.progress !== undefined) uniforms.uProgress.value = clamp01(state.progress);
  if (state.level !== undefined) uniforms.uLevel.value = clamp01(state.level);
  if (state.bass !== undefined) uniforms.uBass.value = clamp01(state.bass);
  if (state.high !== undefined) uniforms.uHigh.value = clamp01(state.high);
  if (state.beat !== undefined) uniforms.uBeat.value = clamp01(state.beat);
  if (state.seed !== undefined && Number.isFinite(state.seed)) uniforms.uSeed.value = state.seed;
}

export const FX_SHADER: RegisterShader = {
  name: 'FxAuthoredMoves',
  uniforms: createFxUniforms(),
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime; uniform float uActive; uniform float uStrength; uniform float uMode;
    uniform float uProgress; uniform float uLevel; uniform float uBass; uniform float uHigh;
    uniform float uBeat; uniform float uSeed;
    varying vec2 vUv;

    float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
    float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float vnoise(vec2 p){
      vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i); float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0)); float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm3(vec2 p){
      float s = 0.0; float a = 0.5;
      for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.03 + 7.1; a *= 0.5; }
      return s;
    }
    vec3 chromaAt(vec2 uv, vec2 split){
      return vec3(texture2D(tDiffuse, clamp(uv + split, 0.001, 0.999)).r,
                  texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g,
                  texture2D(tDiffuse, clamp(uv - split, 0.001, 0.999)).b);
    }

    void main() {
      if (uActive < 0.5) { gl_FragColor = texture2D(tDiffuse, vUv); return; }
      float t = uTime;
      float e = clamp(uStrength, 0.0, 1.0);
      float p = clamp(uProgress, 0.0, 1.0);
      float env = sin(p * 3.14159265);              // 0 -> 1 -> 0, the keyed accent across the move
      float ease = p < 0.5 ? 2.0 * p * p : 1.0 - 2.0 * (1.0 - p) * (1.0 - p);
      float bass = clamp(uBass, 0.0, 1.0);
      float beat = clamp(uBeat, 0.0, 1.0);
      float mode = floor(uMode + 0.5);
      vec2 uv = vUv;
      vec2 fromC = uv - 0.5;
      vec3 col = texture2D(tDiffuse, uv).rgb;

      // 1 zoomThrough — clean zoom transition: eased push-in with radial streak + glow lift.
      if (mode > 0.5 && mode < 1.5) {
        float z = 1.0 + (0.20 + 0.10 * bass) * ease * e;      // scale punch, eases in and out
        vec2 zuv = 0.5 + fromC / z;
        vec2 dir = -fromC;
        vec3 acc = vec3(0.0); float ws = 0.0;
        for (int i = 0; i < 8; i++) {
          float f = float(i) / 7.0;
          float k = 1.0 - f * 0.18 * env * e;                 // streak toward centre
          vec2 suv = 0.5 + (zuv - 0.5) * k;
          float w = 1.0 - 0.6 * f;
          acc += texture2D(tDiffuse, clamp(suv, 0.001, 0.999)).rgb * w; ws += w;
        }
        col = acc / ws;
        // slight channel split at the move's peak (lens breathing, not glitch)
        vec2 sp = normalize(fromC + 1e-5) * 0.004 * env * e;
        col.r = mix(col.r, texture2D(tDiffuse, clamp(zuv + sp, 0.001, 0.999)).r, 0.6);
        col.b = mix(col.b, texture2D(tDiffuse, clamp(zuv - sp, 0.001, 0.999)).b, 0.6);
        // soft bloom lift on highlights
        col += vec3(0.95, 0.93, 0.88) * smoothstep(0.55, 1.0, dot(col, vec3(0.2126, 0.7152, 0.0722))) * 0.35 * env * e;
        // gentle vignette breathing with the move
        col *= 1.0 - 0.10 * env * smoothstep(0.35, 0.75, length(fromC)) * e;
      }

      // 2 displacementReveal — animated fbm turbulence resolving into the form through a soft light edge.
      else if (mode > 1.5 && mode < 2.5) {
        float amp = 0.13 * pow(1.0 - p, 1.5) * (0.6 + 0.7 * bass) * e;
        vec2 nu = uv * 3.2 + vec2(uSeed * 0.37, uSeed * 0.11);
        float n1 = fbm3(nu + vec2(0.0, -t * 0.55));
        float n2 = fbm3(nu * 1.6 + vec2(4.7, -t * 0.35));
        vec2 off = (vec2(n1, n2) - 0.5) * amp;
        vec2 duv = clamp(uv + off, 0.002, 0.998);
        vec2 sp = vec2((n1 - 0.5) * 0.035 + 0.004, 0.0) * env * e;
        vec3 disp = chromaAt(duv, sp);
        // the veil: bright turbulent wash at the head of the wipe, resolving to the form
        float wipe = smoothstep(0.05, 0.85, p);
        float maskN = n1 * 0.55 + (1.0 - uv.y) * 0.30 + uv.x * 0.15;
        float edge = smoothstep(wipe - 0.22, wipe + 0.06, maskN) * (1.0 - smoothstep(0.75, 1.0, p));
        vec3 veil = mix(vec3(0.93, 0.92, 0.89), vec3(0.78, 1.0, 0.12), 0.22) * (0.55 + 0.45 * n2);
        col = mix(disp, veil + disp * 0.25, edge * 0.85);
        col += mix(vec3(0.93, 0.92, 0.89), vec3(0.78, 1.0, 0.12), 0.35) * pow(1.0 - p, 2.5) * 0.18 * e;
        col *= 1.0 + 0.10 * env * e;
      }

      // 3 chromaticPunch — prism punch: radial channel split + tiny scale punch + glow, keys to zero.
      else if (mode > 2.5) {
        vec2 dir = normalize(fromC + 1e-5);
        float amt = (0.010 + 0.008 * bass + 0.006 * beat) * env * e;
        vec2 zuv = 0.5 + fromC / (1.0 + 0.035 * env * e);
        vec2 split = dir * amt;
        col = vec3(texture2D(tDiffuse, clamp(zuv + split, 0.001, 0.999)).r,
                   texture2D(tDiffuse, clamp(zuv, 0.001, 0.999)).g,
                   texture2D(tDiffuse, clamp(zuv - split, 0.001, 0.999)).b);
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col += vec3(0.95, 0.93, 0.88) * smoothstep(0.5, 1.0, l) * 0.30 * env * e;
        col *= 1.0 + 0.06 * env * e;
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function wrapMode(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const n = FX_MODES.length;
  return ((Math.trunc(v) % n) + n) % n;
}
