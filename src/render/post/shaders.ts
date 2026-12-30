/**
 * A shader-shaped object as consumed by Three's ShaderPass (which accepts a plain
 * object). Mirrors the runtime shape of three's own Shader definition so our
 * custom passes type-check without a dedicated `Shader` export.
 */
export interface RegisterShader {
  name: string;
  uniforms: Record<string, { value: unknown }>;
  vertexShader: string;
  fragmentShader: string;
}

/**
 * Register + material vocabulary for the Phase 1 post pipeline. See
 * docs/2026-12-29-phase1-registers-design.md §2 (registers), §3.2 (cinematic post),
 * §4 (per-form material cues).
 *
 * "register" is the stratum a form sits in (SIGNAL / GROWTH / PLACE, plus the
 * macro "viewing through a device" light-scan register). "material" is the
 * rendering treatment a form opts into — it is the master switch that decides
 * whether the post pipeline runs at all (default = bypass, so the 40 existing
 * forms render exactly as today).
 */
export type Register = 'signal' | 'growth' | 'place' | 'macro';
/**
 * Post material treatments. `bloom` and `volume` request soft luminance glow; `field`
 * (SIGNAL value topography) and `line` (SIGNAL schematic) keep the crisp flat look but
 * still get the register grade + signal overlay; `macro` is the light-scan register;
 * `default` bypasses post entirely (legacy LOOK, bit-identical to v2.46).
 */
export type Material = 'bloom' | 'volume' | 'field' | 'line' | 'macro' | 'world' | 'classic' | 'default';

/**
 * Per-register colour temperature. Deliberately *gentle* (a few percent, not a
 * remap) so it composes with the existing SDR live render and the Rec.2020/PQ
 * export master without double-grading: it is a temperature nudge on top of the
 * base image, not a second tone-map. §3.2: "Register-aware tone … must agree
 * with the existing HDR/PQ grade pass so live + export match."
 *
 *   signal : cooler + flatter (cut warm, lift blue)
 *   growth : warmer
 *   place  : ground-anchored (gentle green-blue lift, near neutral)
 *   macro  : neutral (the light-scan look is texture, not colour)
 */
/**
 * NOTE: the post chain runs in display (sRGB) space — Three 0.187's composer target is sRGB-tagged
 * and there is no OutputPass (see post.ts ensureComposer). These are gentle display-space offsets
 * (a few /255): they nudge the temperature without lifting the void.
 */
export const REGISTER_TONES: Record<Register, [number, number, number]> = {
  signal: [-0.018, -0.004, 0.03],
  growth: [0.03, 0.012, -0.02],
  place: [0.008, 0.012, 0.02],
  macro: [0, 0, 0],
};

/** Contrast floor for the "flatter" signal register (1 = full contrast, <1 = flatter). */
export const REGISTER_FLAT: Record<Register, number> = {
  signal: 0.82,
  growth: 0.92,
  place: 0.9,
  macro: 0.95,
};

/** The 40 existing forms default to the GROWTH register but a no-post material. */
export const DEFAULT_REGISTER: Register = 'growth';
export const DEFAULT_MATERIAL: Material = 'default';

/**
 * SIGNAL-only overlay: luminance/value banding (thin iso-lines), subtle scan
 * lines and a thin data grid. Everything is gated by `uOn` so the pass is an
 * exact identity when the register is not SIGNAL (or when reduced-motion has
 * switched the pipeline off). Cheap on mobile GPUs: a handful of cheap maths,
 * no texture fetch beyond tDiffuse.
 */
export const SIGNAL_SHADER: RegisterShader = {
  name: 'RegisterSignalOverlay',
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: [1, 1] },
    uTime: { value: 0 },
    uAudio: { value: 0 },
    uBass: { value: 0 },
    uHigh: { value: 0 },
    uBeat: { value: 0 },
    uOn: { value: 0 },
    uIntensity: { value: 0.6 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform vec2 uRes; uniform float uTime;
    uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat;
    uniform float uOn; uniform float uIntensity;
    varying vec2 vUv;

    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      if (uOn < 0.5) { gl_FragColor = c; return; }

      float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));

      // Thin luminance iso-lines: quantise value into bands and emphasise the
      // band edges as a faint cellular-topography look (Ikeda heat-map register).
      float bands = 18.0;
      float q = floor(lum * bands) / bands;
      float edge = 1.0 - smoothstep(0.0, 0.5 / bands, abs(lum - q));

      // Steady data scan line sweeping down, lifted by the audio groove.
      float scanY = fract(vUv.y - uTime * 0.05);
      float scan = exp(-scanY * scanY * 240.0);
      scan += step(0.985, fract(vUv.y * uRes.y * 0.5 + uTime)) * 0.15; // 1px raster line

      // Thin reference grid (2D value-field framing).
      vec2 g = fract(vUv * uRes * 0.004);
      float grid = smoothstep(0.46, 0.5, max(g.x, g.y)) - smoothstep(0.5, 0.54, max(g.x, g.y));

      float audio = 0.5 + 0.4 * uAudio + 0.5 * uBass + 0.3 * uHigh + 0.6 * uBeat;
      float boost = uIntensity * audio;

      // Display-space overlay (see post.ts): iso-line bands only light on real marks
      // (lum > 0.02), never the void, so the background stays #050506.
      float markMask = smoothstep(0.02, 0.12, lum);
      c.rgb += (edge * markMask * 0.06 + scan * 0.05 + grid * 0.04) * boost;
      gl_FragColor = c;
    }
  `,
};

/**
 * Register-aware tone grade + optional vignette + the no-op marker. The single
 * "always-on-when-active" pass. `uActive` is the marker the test asserts on: 0
 * when the pipeline is bypassed (default material / reduced-motion) so the pass
 * is an exact identity, 1 when active. Vignette (`uVignette`) is only non-zero
 * for the macro light-scan register.
 */
export const GRADE_SHADER: RegisterShader = {
  name: 'RegisterToneGrade',
  uniforms: {
    tDiffuse: { value: null },
    uActive: { value: 0 },
    uToneR: { value: 0 },
    uToneG: { value: 0 },
    uToneB: { value: 0 },
    uFlat: { value: 1.0 },
    uVignette: { value: 0.0 },
    uAudio: { value: 0 },
    uBeat: { value: 0 },
    // Phase 1D base finish (always on): halation/diffusion, fine grain, style palette glue.
    uFinish: { value: 1.0 },
    uTime: { value: 0 },
    uInkColor: { value: [0.93, 0.92, 0.89] },
    uAccentColor: { value: [0.78, 1.0, 0.12] },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uActive;
    uniform float uToneR; uniform float uToneG; uniform float uToneB;
    uniform float uFlat; uniform float uVignette;
    uniform float uAudio; uniform float uBeat;
    uniform float uFinish; uniform float uTime;
    uniform vec3 uInkColor; uniform vec3 uAccentColor;
    varying vec2 vUv;

    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      if (uActive < 0.5) { gl_FragColor = c; return; }

      // Phase 1D BASE FINISH (always on for every form, old and new): the AE "texture is the
      // glue" adjustment layer — soft diffusion + thresholded halation, fine 24 fps grain and a
      // whisper of the active ART_STYLES ink/accent palette. Not an event effect: it never
      // pulses with audio, it just makes every form read as one photographed body of work.
      if (uFinish > 0.001) {
        vec2 px = vec2(0.0015, 0.0015);
        vec3 soft = (texture2D(tDiffuse, vUv + px).rgb + texture2D(tDiffuse, vUv - px).rgb
                   + texture2D(tDiffuse, vUv + vec2(px.x, -px.y)).rgb + texture2D(tDiffuse, vUv + vec2(-px.x, px.y)).rgb) * 0.25;
        float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        // halation: soft glow around bright highlights, tinted slightly by the style accent
        vec3 halo = max(soft - 0.52, 0.0) * mix(vec3(1.0), uAccentColor, 0.35) * 0.55;
        c.rgb = 1.0 - (1.0 - c.rgb) * (1.0 - halo * uFinish);
        // diffusion: a touch of lens softness
        c.rgb = mix(c.rgb, soft, 0.10 * uFinish);
        // palette glue: pull the highlights faintly toward the finish ink/accent ramp
        vec3 ramp = mix(uInkColor, uAccentColor, smoothstep(0.55, 0.95, lum));
        c.rgb = mix(c.rgb, ramp, 0.06 * uFinish);
        // fine grain, animated at 24 fps
        float g = fract(sin(dot(floor(vUv * vec2(1600.0, 900.0)) + floor(uTime * 24.0), vec2(12.9898, 78.233))) * 43758.5453);
        c.rgb += (g - 0.5) * 0.032 * uFinish;
      }

      // Register colour temperature nudge (gentle, composes with SDR/PQ).
      c.rgb += vec3(uToneR, uToneG, uToneB);

      // Flatter (lower uFlat) -> pull toward the luma grey, i.e. less contrast.
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, uFlat);

      // Subtle macro vignette ("viewing through a device"), texture not distortion.
      if (uVignette > 0.001) {
        float d = length(vUv - 0.5);
        c.rgb *= mix(1.0, smoothstep(0.75, 0.30, d), uVignette);
      }

      // A whisper of grade that breathes with the groove (0 under reduced-motion).
      c.rgb *= 1.0 + (uAudio * 0.03 + uBeat * 0.05);
      gl_FragColor = c;
    }
  `,
};
