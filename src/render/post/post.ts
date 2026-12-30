import type { Camera, Scene, WebGLRenderer } from 'three';
import { Color, Vector2 } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { RGBShiftShader } from 'three/examples/jsm/shaders/RGBShiftShader.js';
import { FX_DURATION, FX_SHADER } from './fx';
import {
  DEFAULT_MATERIAL, DEFAULT_REGISTER, type Material, type Register,
  GRADE_SHADER, REGISTER_FLAT, REGISTER_TONES, SIGNAL_SHADER,
} from './shaders';

/**
 * TRIPFIELD Phase 1 — cinematic post-pipeline.
 *
 * Maps each pass to docs/2026-12-29-phase1-registers-design.md:
 *   §3.2 "Bloom (soft luminance glow) … driven by a `bloom` material flag"          -> UnrealBloomPass   (off first on stepDown)
 *   §3.2 "Chromatic aberration + subtle vignette … macro light-scan"               -> RGBShiftShader + GRADE vignette
 *   §3.2 "Luminance/value field + scan-line + thin-grid overlay" (SIGNAL)         -> SIGNAL_SHADER
 *   §3.2 "Register-aware tone … must agree with the existing HDR/PQ grade"         -> GRADE_SHADER (tone) + OutputPass (color space)
 *   §3.2 "Depth of field — off by default … Phase 3 hook"                          -> BokehPass (lazy, off by default)
 *   §3.2/§4 "skipped when a form sets post:'none'/default material (no regression)"-> bypass(): engine uses plain renderer.render
 *   §0/§5 "off when reduced-motion is set (no shimmer)"                            -> setReducedMotion() forces bypass + zeroed audio
 *   §5 "the quality ladder must step the post down (bloom off first), 30 fps floor"-> quality.stepDown/stepUp
 *
 * Pure module: no DOM, no outbound requests, no console calls. Only Three's own jsm sub-paths.
 * The composer + bokeh are built lazily (they need a live WebGL renderer/camera),
 * while the shader-backed passes are built eagerly so state is inspectable without GL.
 */
export interface PostQuality {
  /** Step the pipeline down one rung (bloom is dropped first). */
  stepDown(): void;
  /** Step the pipeline up one rung (capped; re-enables in reverse order). */
  stepUp(): void;
  /** Current rung, 0 (minimal) .. 3 (full). */
  level(): number;
}

export interface PostStatus {
  /** True when the engine should use its plain `renderer.render` path (no composer). */
  bypass: boolean;
  reducedMotion: boolean;
  material: Material;
  register: Register;
  quality: number;
  bloom: boolean;
  signal: boolean;
  rgbShift: boolean;
  bokeh: boolean;
  /** The no-op marker: grade pass `uActive` (0 = scene target unmodified). */
  marker: number;
}

/** Soft luminance-glow defaults: subtle so point fields read as volumes, not smears. */
const BLOOM_STRENGTH = 0.75;
const BLOOM_RADIUS = 0.5;
/** Bloom runs on the display-space image (see ensureComposer note): mark colours sit ~0.5–1.0, so 0.5 catches them. */
const BLOOM_THRESHOLD = 0.5;
/** "A texture, not a distortion": a whisper of chroma split, macro register only. */
const RGBSHIFT_AMOUNT = 0.0016;
/** Vignette amount for the macro light-scan register. */
const VIGNETTE_AMOUNT = 0.32;

export class PostPipeline {
  private readonly renderer: WebGLRenderer;
  private material: Material = DEFAULT_MATERIAL;
  private register: Register = DEFAULT_REGISTER;
  private reducedMotion = false;
  private w: number;
  private h: number;

  private audioLevel = 0;
  private audioBass = 0;
  private audioHigh = 0;
  private audioBeat = 0;

  private level = 3;

  // Eagerly built shader-backed passes (GL-free to construct, inspectable in tests).
  private readonly bloom: UnrealBloomPass;
  private readonly rgbShift: ShaderPass;
  private readonly signal: ShaderPass;
  private readonly grade: ShaderPass;
  /** Phase 1D authored event move (zoomThrough / displacementReveal / chromaticPunch). */
  private readonly fx: ShaderPass;
  private readonly output: OutputPass;
  private fxSeed = 1;
  private fxModeA = 1;
  private fxModeB = 2;
  private fxNextSlot = 0;
  private fxMoveStart = -1;
  private fxMoveDur = 0.3;
  private fxMoveMode = 0;
  private lastBeatT = -9;
  private eventFxOn = true;
  private finishScale = 1;
  private fxTime = 0;
  private styleInk = '#ECEAE4';
  private styleAccent = '#C8FF1E';

  // Lazy (need a live renderer / scene / camera): built on first active render.
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bokeh: BokehPass | null = null;
  private bokehOn = false;

  private disposed = false;

  constructor(renderer: WebGLRenderer, opts: { width?: number; height?: number } = {}) {
    this.renderer = renderer;
    this.w = Math.max(1, Math.round(opts.width ?? 1));
    this.h = Math.max(1, Math.round(opts.height ?? 1));

    this.bloom = new UnrealBloomPass(new Vector2(this.w, this.h), BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
    this.bloom.enabled = false;
    this.rgbShift = new ShaderPass(RGBShiftShader);
    this.rgbShift.uniforms.amount.value = RGBSHIFT_AMOUNT;
    this.rgbShift.enabled = false;
    this.signal = new ShaderPass(SIGNAL_SHADER);
    this.signal.enabled = false;
    this.grade = new ShaderPass(GRADE_SHADER);
    this.fx = new ShaderPass(FX_SHADER);
    this.fx.enabled = false;
    this.output = new OutputPass();

    this.applyStates();
  }

  /* ---- configuration ---- */

  /** Set the active register (SIGNAL/GROWTH/PLACE/macro) -> retunes the grade. */
  setRegister(register: Register): void {
    if (this.disposed) return;
    if (!(register in REGISTER_TONES)) return;
    this.register = register;
    this.applyStates();
  }

  /**
   * Set the material treatment. 'default' -> the pipeline is bypassed (the 40
   * existing forms render exactly as today). 'bloom'/'volume' request the soft
   * glow; 'macro' requests the light-scan (chroma + vignette) look.
   */
  setMaterial(material: Material): void {
    if (this.disposed) return;
    if (!material || !['bloom', 'volume', 'field', 'line', 'macro', 'world', 'classic', 'default'].includes(material)) return;
    this.material = material;
    this.applyStates();
  }

  /**
   * Fully disable post when set: no shimmer/scanline/beat-driven passes. The
   * pipeline reports bypass so the engine renders its composed still plainly
   * (see §0 "we may now use richer stills, not just act 0").
   */
  setReducedMotion(on: boolean): void {
    if (this.disposed) return;
    this.reducedMotion = on;
    this.applyStates();
  }

  /**
   * Feed the audio groove (level/bass/high/beat, each 0..1). Drives only the
   * cheap overlays (signal scan lift, grade breathe). Zeroed / inert under
   * reduced-motion because the whole pipeline is bypassed then.
   */
  setAudioReactive(level: number, bass: number, high = 0, beat = 0): void {
    if (this.disposed) return;
    this.audioLevel = clamp01(level);
    this.audioBass = clamp01(bass);
    this.audioHigh = clamp01(high);
    this.audioBeat = clamp01(beat);
    this.applyStates();
  }

  /** Phase 1B: feed the world's time + seed/palette so the screen FX reacts with the loop. */
  setWorldTime(timeSec: number): void {
    if (this.disposed) return;
    this.fxTime = Number.isFinite(timeSec) ? timeSec : 0;
  }
  /** Phase 1D: the two event moves this art type alternates between (FX_MODES ids). */
  setWorldFx(seed: number, _palette: number, modeA = 1, modeB = 2): void {
    if (this.disposed) return;
    this.fxSeed = Number.isFinite(seed) ? seed : 1;
    this.fxModeA = Number.isFinite(modeA) ? Math.max(1, Math.trunc(modeA)) : 1;
    this.fxModeB = Number.isFinite(modeB) ? Math.max(1, Math.trunc(modeB)) : 2;
    this.applyStates();
  }

  /** Phase 1H: adaptive base-finish strength (1 = full filmic finish, 0 = crisp text). */
  setFinishScale(scale: number): void {
    if (this.disposed) return;
    this.finishScale = Number.isFinite(scale) ? Math.max(0, Math.min(1, scale)) : 1;
    this.applyStates();
  }

  /** Phase 1H: allow/disallow authored event moves (e.g. FIELD LOG stays untouched, card as-is). */
  setEventFx(on: boolean): void {
    if (this.disposed) return;
    this.eventFxOn = !!on;
    if (!on) this.fx.enabled = false;
  }

  /** Phase 1D: the active ART_STYLES finish colours (ink/accent) — base finish + worlds follow them. */
  setStyleColors(ink: string, accent: string): void {
    if (this.disposed) return;
    if (typeof ink === 'string' && ink) this.styleInk = ink;
    if (typeof accent === 'string' && accent) this.styleAccent = accent;
    this.applyStates();
  }

  /** Resize the pipeline (drawing-buffer CSS pixels). The lazy composer follows on next render. */
  setSize(w: number, h: number): void {
    if (this.disposed || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    this.bloom.setSize(this.w, this.h);
    this.rgbShift.setSize(this.w, this.h);
    this.signal.setSize(this.w, this.h);
    this.grade.setSize(this.w, this.h);
    this.fx.setSize(this.w, this.h);
    this.output.setSize(this.w, this.h);
    this.bokeh?.setSize(this.w, this.h);
  }

  /**
   * Phase 3 hook: optional depth-of-field. OFF by default (per §3.2). Toggling
   * on builds the lazy BokehPass (needs a live scene + camera, spliced in when
   * the composer next renders) and it only runs on the top quality rung.
   */
  enableBokeh(on: boolean): void {
    if (this.disposed) return;
    this.bokehOn = on;
    if (!on && this.bokeh) {
      this.disposeGuarded(this.bokeh);
      this.bokeh = null;
      // Invalidate the composer so it is rebuilt on next render without the bokeh pass.
      this.disposeGuarded(this.composer);
      this.composer = null;
      this.renderPass = null;
    } else if (this.composer) {
      // Composer already built: force a rebuild so the bokeh pass membership updates.
      this.disposeGuarded(this.composer);
      this.composer = null;
      this.renderPass = null;
    }
    this.applyStates();
  }

  /* ---- render ---- */

  /**
   * True when the engine must fall back to its plain `renderer.render(scene,
   * camera)` path so the default forms stay bit-identical: material 'default'
   * or reduced-motion. When true, `render()` is a no-op.
   */
  bypass(): boolean {
    return this.reducedMotion || this.material === 'default';
  }

  /** Drive the post pipeline: scene -> RT -> (bloom|rgbshift|signal|[bokeh]) -> grade -> output -> screen. */
  render(scene: Scene, camera: Camera): void {
    if (this.disposed || this.bypass()) return;
    if (!this.composer || !this.renderPass) this.ensureComposer(scene, camera);
    // Phase 1D: AE-style event moves. On a beat edge, trigger ONE move from this art type's pair
    // (alternating), playing for its trimmed duration (8/7/5 frames-ish). Between moves the pass
    // is disabled — an exact passthrough — so nothing is ever a constant filter.
    const t = this.fxTime;
    if (this.reducedMotion || this.level < 1 || !this.eventFxOn) {
      this.fx.enabled = false;
    } else {
      if (this.audioBeat > 0.55 && t - this.lastBeatT > 0.16) {
        this.lastBeatT = t;
        this.fxMoveMode = this.fxNextSlot === 0 ? this.fxModeA : this.fxModeB;
        this.fxNextSlot = 1 - this.fxNextSlot;
        this.fxMoveDur = FX_DURATION[this.fxMoveMode] ?? 0.3;
        this.fxMoveStart = t;
      }
      const p = (t - this.fxMoveStart) / this.fxMoveDur;
      const on = this.fxMoveStart >= 0 && p >= 0 && p < 1;
      this.fx.enabled = on;
      const fu = this.fx.uniforms;
      fu.uActive.value = on ? 1 : 0;
      fu.uMode.value = this.fxMoveMode;
      fu.uProgress.value = on ? p : 0;
      fu.uTime.value = t;
      fu.uStrength.value = 1;
      fu.uLevel.value = this.audioLevel;
      fu.uBass.value = this.audioBass;
      fu.uHigh.value = this.audioHigh;
      fu.uBeat.value = this.audioBeat;
      fu.uSeed.value = this.fxSeed;
    }
    this.renderPass!.scene = scene;
    this.renderPass!.camera = camera;
    this.composer!.render();
  }

  /** Alias for the composer-render entry point (see the requested API name). */
  renderToComposer(scene: Scene, camera: Camera): void {
    this.render(scene, camera);
  }

  /* ---- quality hook ---- */

  readonly quality: PostQuality = {
    stepDown: (): void => {
      if (this.disposed || this.level <= 0) return;
      this.level -= 1;
      this.applyStates();
    },
    stepUp: (): void => {
      if (this.disposed || this.level >= 3) return;
      this.level += 1;
      this.applyStates();
    },
    level: (): number => this.level,
  };

  /* ---- introspection (tests + engine) ---- */

  /** The grade pass `uActive` marker: 0 = the scene target is passed through unmodified. */
  get marker(): number {
    return this.grade.uniforms.uActive.value as number;
  }

  /** The active register colour-temperature nudge [r,g,b] (0,0,0 for macro/default). */
  get tone(): [number, number, number] {
    return [
      this.grade.uniforms.uToneR.value as number,
      this.grade.uniforms.uToneG.value as number,
      this.grade.uniforms.uToneB.value as number,
    ];
  }

  get bloomActive(): boolean { return this.bloom.enabled; }
  get signalActive(): boolean { return this.signal.enabled; }
  get rgbShiftActive(): boolean { return this.rgbShift.enabled; }
  get bokehActive(): boolean { return this.bokeh?.enabled ?? false; }
  get fxActive(): boolean { return this.fx.enabled; }
  get fxCurrentMode(): number { return this.fxMoveMode; }

  /**
   * Read-only views of the audio-reactive uniforms (used by tests to prove the
   * shimmer / scanline / beat-driven lifts are zeroed under reduced-motion).
   */
  get signalBeat(): number { return this.signal.uniforms.uBeat.value as number; }
  get signalAudio(): number { return this.signal.uniforms.uAudio.value as number; }
  get gradeBeat(): number { return this.grade.uniforms.uBeat.value as number; }
  get gradeAudio(): number { return this.grade.uniforms.uAudio.value as number; }

  status(): PostStatus {
    return {
      bypass: this.bypass(),
      reducedMotion: this.reducedMotion,
      material: this.material,
      register: this.register,
      quality: this.level,
      bloom: this.bloomActive,
      signal: this.signalActive,
      rgbShift: this.rgbShiftActive,
      bokeh: this.bokehActive,
      marker: this.marker,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeGuarded(this.composer);
    this.disposeGuarded(this.bokeh);
    this.disposeGuarded(this.bloom);
    this.disposeGuarded(this.rgbShift);
    this.disposeGuarded(this.signal);
    this.disposeGuarded(this.grade);
    this.disposeGuarded(this.fx);
    this.disposeGuarded(this.output);
    this.composer = null;
    this.renderPass = null;
    this.bokeh = null;
  }

  /* ---- internals ---- */

  /** Recompute every pass's enabled state + uniforms from the current config. */
  private applyStates(): void {
    const active = !this.reducedMotion && this.material !== 'default';
    const lvl = this.level;

    const bloomEligible = this.material === 'bloom' || this.material === 'volume';
    // Quality ladder (stepDown drops in this order to hold the 30 fps floor):
    //   lvl 3: everything (bloom, signal overlay, macro rgbshift+bokeh)
    //   lvl 2: bloom off first
    //   lvl 1: signal overlay + rgbshift off
    //   lvl 0: grade deactivated (marker 0, scene target passes through as-is)
    const isWorld = this.material === 'world';
    this.bloom.enabled = active && bloomEligible && lvl >= 3;
    // World shaders already carry their own glow/grade; the SIGNAL overlay would read as a
    // chart filter on top of them, so keep it for the mark forms only.
    this.signal.enabled = active && this.register === 'signal' && !isWorld && lvl >= 2;
    this.rgbShift.enabled = active && this.register === 'macro' && lvl >= 3;
    // Phase 1D: the event-move pass is toggled per frame by the beat scheduler in render();
    // ensure it is off whenever post is inactive or reduced motion is set.
    if (!active || lvl < 1) this.fx.enabled = false;
    if (this.bokeh) this.bokeh.enabled = this.bokehOn && active && lvl === 3;

    // Tone + flatness follow the register (macro is neutral). Only meaningful when active.
    const tone = REGISTER_TONES[this.register];
    const flat = REGISTER_FLAT[this.register];
    const u = this.grade.uniforms;
    u.uActive.value = active && lvl >= 1 ? 1 : 0;
    u.uToneR.value = active ? tone[0] : 0;
    u.uToneG.value = active ? tone[1] : 0;
    u.uToneB.value = active ? tone[2] : 0;
    u.uFlat.value = active ? flat : 1;
    u.uVignette.value = active && this.register === 'macro' && lvl >= 1 ? VIGNETTE_AMOUNT : 0;
    // Beat-driven shimmer/scanline lift: zero when reduced-motion (never runs), else follow audio.
    const audioOn = active ? 1 : 0;
    this.grade.uniforms.uAudio.value = this.audioLevel * audioOn;
    this.grade.uniforms.uBeat.value = this.audioBeat * audioOn;
    // Phase 1D base finish: always on for every active form, driven by the ART_STYLES palette.
    this.grade.uniforms.uFinish.value = active ? this.finishScale : 0;
    this.grade.uniforms.uTime.value = this.fxTime;
    const ink = hexRgb(this.styleInk);
    const acc = hexRgb(this.styleAccent);
    const ui = this.grade.uniforms.uInkColor.value as number[];
    const ua = this.grade.uniforms.uAccentColor.value as number[];
    ui[0] = ink[0]; ui[1] = ink[1]; ui[2] = ink[2];
    ua[0] = acc[0]; ua[1] = acc[1]; ua[2] = acc[2];
    this.signal.uniforms.uOn.value = this.signal.enabled ? 1 : 0;
    this.signal.uniforms.uAudio.value = this.audioLevel * audioOn;
    this.signal.uniforms.uBass.value = this.audioBass * audioOn;
    this.signal.uniforms.uHigh.value = this.audioHigh * audioOn;
    this.signal.uniforms.uBeat.value = this.audioBeat * audioOn;
  }

  /**
   * Build the lazy composer + ordered chain once. The BokehPass (Phase 3 hook)
   * is spliced in with the live scene + camera; it only actually renders on the
   * top quality rung (gated via `this.bokeh.enabled` in applyStates).
   */
  private ensureComposer(scene: Scene, camera: Camera): void {
    if (this.composer && this.renderPass) return;
    this.renderPass = new RenderPass(scene, camera);
    // The composer renders into a LINEAR half-float target. RenderPass would otherwise clear with
    // the renderer's raw #050506 (interpreted as linear), which OutputPass then gamma-encodes to a
    // grey ~38. Setting the clear colour via THREE.Color applies the sRGB→linear conversion, so
    // the void encodes back to #050506 through OutputPass.
    this.renderPass.clearColor = new Color('#050506');
    this.renderPass.clearAlpha = 1;
    const composer = new EffectComposer(this.renderer);
    composer.setSize(this.w, this.h);
    composer.addPass(this.renderPass);
    composer.addPass(this.bloom);
    composer.addPass(this.rgbShift);
    composer.addPass(this.signal);
    if (this.bokehOn && !this.bokeh) {
      this.bokeh = new BokehPass(scene, camera, { focus: 1, aperture: 0.0002, maxblur: 0.01 });
    }
    if (this.bokeh) composer.addPass(this.bokeh);
    // NOTE: no OutputPass. Three 0.187 renders the scene into an sRGB-tagged target already; adding
    // OutputPass double-encoded the void (#050506 -> grey ~38). The grade/signal passes therefore
    // work in display space (their offsets are small sRGB-space values).
    composer.addPass(this.grade);
    composer.addPass(this.fx);
    this.composer = composer;
    this.applyStates();
  }

  private disposeGuarded(target: { dispose(): void } | null | undefined): void {
    if (!target) return;
    try { target.dispose(); } catch { /* a missing dispose on a pass is not fatal */ }
  }
}

/** Clamp a possibly-undefined audio value into [0,1]; non-finite -> 0. */
function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function hexRgb(hex: string): [number, number, number] {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
}
