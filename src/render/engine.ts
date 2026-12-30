import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, FloatType, LinearFilter, LineSegments, Material, Mesh,
  MeshBasicMaterial, NearestFilter, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Points, RGBAFormat, Scene, ShaderMaterial, SRGBColorSpace, Vector2, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { applyCameraAt, cameraFor, centre, clampCam, fitZoom, fitZoomText, projectToScreen, radius, type Bounds, type CamState, type ScreenPoint } from './camera';
import { drawGlyphAtlas, makeGlyphMaterial, makeLineMaterial, makePointMaterial } from './marks';
import { drawReceiptCard } from './receiptCard';
import { HDR_PEAK_NITS, HDR_SDR_WHITE_NITS, type HdrFrame } from './hdrConstants';
import { PostPipeline } from './post/post';
import { WorldLayer } from './worlds/worlds';
import type { Material as PostMaterial, Register as PostRegister } from './post/shaders';
import type { PresetScene, Vec3 } from './types';

const DRIFT_DEG_PER_S = 2;
const DEFAULT_INK = '#ECEAE4';
const DEFAULT_ACCENT = '#C8FF1E';

export interface StyleInput {
  accent: string;
  glyph: number;
  ink?: string;
  waveAmp?: number;
  waveSpeed?: number;
  phase?: number;
  texture?: 'none' | 'grain' | 'scan' | 'dither' | number;
  index?: number;
}
interface StyleState {
  accent: string; ink: string; glyph: number; waveAmp: number; waveSpeed: number; phase: number;
  texture: number; index: number;
}
interface Layer {
  points: Points | null;
  lines: LineSegments | null;
  pointMat: ShaderMaterial | null;
  lineMat: ShaderMaterial | null;
  glyphs: Mesh | null;
  glyphMat: ShaderMaterial | null;
  textMesh: Mesh | null;
  textMat: MeshBasicMaterial | null;
  textTexture: CanvasTexture | null;
  textLines: string[];
  fade: number;
  fadeOn: boolean;
  style: StyleState;
  aggregate: boolean;
}
interface Transition {
  start: number;
  duration: number;
  outgoing: Layer;
  incoming: Layer;
  boundsFrom: Bounds;
  boundsTo: Bounds;
}

function duplicatePerVertex(src: Float32Array): Float32Array {
  const out = new Float32Array(src.length * 2);
  for (let i = 0; i < src.length; i++) {
    out[i * 2] = src[i];
    out[i * 2 + 1] = src[i];
  }
  return out;
}

function textureNum(t: StyleInput['texture']): number {
  if (typeof t === 'number' && Number.isFinite(t)) return t > 1.5 ? 2 : t > 0.5 ? 1 : 0;
  if (t === 'grain') return 1;
  if (t === 'scan' || t === 'dither') return 2;
  return 0;
}
function normalizeStyle(style: StyleInput): StyleState {
  const glyph = Number.isFinite(style.glyph) ? ((Math.trunc(style.glyph) % 4) + 4) % 4 : 0;
  return {
    accent: typeof style.accent === 'string' && style.accent ? style.accent : DEFAULT_ACCENT,
    ink: typeof style.ink === 'string' && style.ink ? style.ink : DEFAULT_INK,
    glyph,
    waveAmp: Number.isFinite(style.waveAmp as number) ? Math.max(0, Math.min(0.5, style.waveAmp as number)) : 0.16,
    waveSpeed: Number.isFinite(style.waveSpeed as number) ? Math.max(0.1, style.waveSpeed as number) : 1.15,
    phase: Number.isFinite(style.phase as number) ? style.phase as number : 0,
    texture: textureNum(style.texture),
    index: Number.isFinite(style.index as number) ? style.index as number : 0,
  };
}
function lerpBounds(a: Bounds, b: Bounds, t: number): Bounds {
  const l = (x: number, y: number): number => x + (y - x) * t;
  return {
    min: [l(a.min[0], b.min[0]), l(a.min[1], b.min[1]), l(a.min[2], b.min[2])],
    max: [l(a.max[0], b.max[0]), l(a.max[1], b.max[1]), l(a.max[2], b.max[2])],
  };
}
function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/**
 * Display renderer. Owns the WebGL canvas, scene graph, layered cross-dissolve, cinematic camera
 * focus and the requestAnimationFrame loop. Never reads app state or touches storage/network.
 */
export class FieldRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;

  private bounds: Bounds = { min: [-1, -1, -1], max: [1, 1, 1] };
  private cam: CamState = { az: 0, pol: 0, dist: 1 };
  private cutoff = Infinity;
  private buildProgress = 1;
  private layers: Layer[] = [];
  private transition: Transition | null = null;
  private glyphAtlas: CanvasTexture | null = null;
  private noiseMat: ShaderMaterial | null = null;
  private noiseGeo: PlaneGeometry | null = null;
  private overlayMat: ShaderMaterial | null = null;
  private overlayGeo: PlaneGeometry | null = null;
  private overlayTex: CanvasTexture | null = null;
  private readonly overlayScene = new Scene();
  private readonly noiseScene = new Scene();
  private readonly noiseCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // Native HDR master path (offline export only): float scene target -> PQ grade target.
  private hdrSceneRT: WebGLRenderTarget | null = null;
  private hdrPqRT: WebGLRenderTarget | null = null;
  private hdrGradeMat: ShaderMaterial | null = null;
  private hdrGradeGeo: PlaneGeometry | null = null;
  private readonly hdrGradeScene = new Scene();
  private hdrReadBuf: Float32Array | null = null;
  private hdrW = 0;
  private hdrH = 0;
  private hdrUnavailable = false;
  private textToken = 0;
  /** Phase-1 cinematic post pipeline (docs/2026-12-29-phase1-registers-design.md §3.2). Null until first used. */
  private post: PostPipeline | null = null;
  /** Phase 1B: full-screen procedural world mesh (visible only for world scenes). */
  private worldLayer: WorldLayer | null = null;
  private worldFxSeed = 1;
  private worldFxPalette = 0;
  private worldFxPair: [number, number] = [1, 2];
  private eventFxOn = true;
  private isLogCard = false;
  private logFinish = 1;
  private postRegister: PostRegister = 'growth';
  private postMaterial: PostMaterial = 'default';
  private postReduced = false;
  private postQualityLevel = 3;
  private postAudio: [number, number, number, number] = [0, 0, 0, 0];

  private basePr = 1;
  private led = false;
  private driftOn = false;
  private driftAz = 0;
  private dirty = true;
  private hidden = false;
  private manualMode = false;
  private disposed = false;
  private raf = 0;
  private lastFrame = 0;
  private ro: ResizeObserver | null = null;
  private viewW = 1;
  private viewH = 1;
  private parallaxMode: 'roads' | 'city' | null = null;
  private passiveX = 0;
  private passiveY = 0;
  private frameHandler: ((now: number, dt: number) => void) | null = null;
  private pointScale = 1;
  private fitMode: 'geo' | 'text' = 'geo';
  private audioLevel = 0;
  private audioBass = 0;
  private audioHigh = 0;
  private audioBeat = 0;
  private audioCamReactive = true;
  private autoCam: { az: number; pol: number; distMul: number; target: Vec3 | null; mix: number; zoomTarget: number | null; roll: number; truck: number; pedestal: number; dolly: number } = {
    az: 0, pol: 0, distMul: 1, target: null, mix: 1, zoomTarget: null, roll: 0, truck: 0, pedestal: 0, dolly: 0,
  };
  private baseZoom: number | null = null;
  private styleState: StyleState = normalizeStyle({ accent: DEFAULT_ACCENT, glyph: 0 });
  private motionTime = 0;
  private insetTop = 0;
  private insetBottom = 0;

  constructor(canvas: HTMLCanvasElement, opts: { preserveDrawingBuffer?: boolean; pixelRatio?: number; pointScale?: number; manual?: boolean } = {}) {
    this.canvas = canvas;
    this.manualMode = opts.manual === true;
    const coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    // MSAA is very expensive at 2x DPR on phones; use it only on fine pointers.
    this.renderer = new WebGLRenderer({ canvas, antialias: !coarsePointer, alpha: false, preserveDrawingBuffer: !!opts.preserveDrawingBuffer });
    this.renderer.setClearColor('#050506', 1);
    this.renderer.autoClear = false;
    this.scene = new Scene();
    this.setupNoise();
    this.camera = cameraFor(this.bounds, 1);
    if (typeof opts.pointScale === 'number' && Number.isFinite(opts.pointScale) && opts.pointScale > 0) {
      this.pointScale = opts.pointScale;
    }
    this.basePr = typeof opts.pixelRatio === 'number' && Number.isFinite(opts.pixelRatio) && opts.pixelRatio > 0
      ? opts.pixelRatio
      : Math.min(typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1, coarsePointer ? 1.5 : 2);
    this.renderer.setPixelRatio(this.basePr);

    const w = canvas.clientWidth || canvas.width || 1;
    const h = canvas.clientHeight || canvas.height || 1;
    this.resize(w, h);
    this.applyCurrentCamera();

    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver((entries) => {
        const r = entries[entries.length - 1]?.contentRect;
        if (r) this.resize(r.width, r.height);
      });
      this.ro.observe(canvas);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
      this.hidden = document.hidden;
    }
    this.requestFrame();
  }

  /** Full-frame animated digital noise pass (fine grain + chroma flecks + rare block glitches). */
  private setupNoise(): void {
    const geo = new PlaneGeometry(2, 2);
    const mat = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uRes: { value: new Vector2(320, 180) },
        uAudio: { value: 0 },
        uBass: { value: 0 },
        uHigh: { value: 0 },
        uBeat: { value: 0 },
        uNoiseAmt: { value: 1 },
      },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        precision highp float;
        uniform float uTime; uniform vec2 uRes;
        uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat; uniform float uNoiseAmt;
        varying vec2 vUv;
        float hash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }
        void main() {
          vec2 res = max(uRes, vec2(1.0));
          vec2 px = floor(vUv * res);
          // Grain is regenerated ~30 fps with a new random seed each frame; kept to a handful of
          // cheap hashes so the pass stays light on mobile GPUs and software WebGL.
          float frame = floor(uTime * 30.0);
          float seed = fract(sin(frame * 12.9898 + 4.1414) * 43758.5453) * 113.0;
          vec2 fp = px + vec2(seed, seed * 1.37);
          float fine = hash(fp);
          float fine2 = hash(fp + 7.31);
          float coarse = hash(floor(px * 0.5) + vec2(seed * 0.7, seed * 2.1));
          float n = (fine - 0.5) * 0.72 + (coarse - 0.5) * 0.42;
          float chroma = (fine2 - 0.5) * 0.7;
          vec3 col = vec3(0.72, 0.80, 0.90) * max(n, 0.0) * 0.15
                   + vec3(0.60, 0.74, 0.92) * max(n + chroma * 0.22, 0.0) * 0.032
                   + vec3(0.52, 0.62, 0.78) * max(n - chroma * 0.22, 0.0) * 0.022;
          // rare per-frame bright sensor flecks
          float fleck = step(0.9975, hash(px + vec2(frame * 9.13, seed * 3.7)));
          col += vec3(0.82, 0.93, 1.0) * fleck * 0.07;
          // audio-reactive intensity: grain lifts with level/bass/high/beat
          float boost = 1.0 + 0.40 * uAudio + 0.55 * uBass + 0.30 * uHigh + 0.85 * uBeat;
          gl_FragColor = vec4(col * boost * uNoiseAmt, 1.0);
        }
      `,
    });
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 999;
    this.noiseScene.add(mesh);
    this.noiseGeo = geo;
    this.noiseMat = mat;
  }

  /**
   * Story-export text/fade layer: a static 2D canvas (text + scrims, transparent background) drawn
   * above the scene and noise as one additive-free premultiplied quad. The shader also mixes to
   * black for eased fade-in/out, so exports keep a single WebGL readback per frame.
   */
  setStoryOverlay(overlay: HTMLCanvasElement | null): void {
    if (this.overlayMat) this.overlayMat.dispose();
    if (this.overlayGeo) this.overlayGeo.dispose();
    if (this.overlayTex) this.overlayTex.dispose();
    this.overlayMat = null; this.overlayGeo = null; this.overlayTex = null;
    if (this.overlayScene.children.length > 0) this.overlayScene.clear();
    if (!overlay) { this.dirty = true; return; }
    const tex = new CanvasTexture(overlay);
    tex.generateMipmaps = false;
    tex.minFilter = LinearFilter;
    tex.magFilter = LinearFilter;
    const geo = new PlaneGeometry(2, 2);
    const mat = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      transparent: true,
      premultipliedAlpha: true,
      uniforms: { uTex: { value: tex }, uFade: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uTex; uniform float uFade; varying vec2 vUv;
        void main() {
          vec4 t = texture2D(uTex, vUv);
          vec3 col = mix(t.rgb, vec3(0.012), uFade);
          float a = mix(t.a, 1.0, uFade);
          gl_FragColor = vec4(col * a, a);
        }
      `,
    });
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1000;
    this.overlayScene.add(mesh);
    this.overlayTex = tex; this.overlayGeo = geo; this.overlayMat = mat;
    this.dirty = true;
  }

  /** Eased fade-to-black alpha drawn over the whole frame in the story overlay pass. */
  setStoryFade(alpha: number): void {
    if (!this.overlayMat) return;
    const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0;
    this.overlayMat.uniforms.uFade.value = a;
    this.dirty = true;
  }

  private onVisibility = (): void => {
    if (this.disposed) return;
    const hidden = typeof document !== 'undefined' ? document.hidden : false;
    if (hidden) {
      this.hidden = true;
      if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.lastFrame = 0;
    } else if (this.hidden) {
      this.hidden = false;
      this.lastFrame = 0;
      this.requestFrame();
    }
  };

  private frame = (now: number): void => {
    this.raf = 0;
    if (this.disposed || this.hidden || this.manualMode) return;
    const dt = this.lastFrame === 0 ? 16 : Math.min(64, Math.max(0, now - this.lastFrame));
    this.lastFrame = now;
    try {
      if (this.driftOn) {
        this.driftAz = (this.driftAz + DRIFT_DEG_PER_S * (dt / 1000)) % 360;
        this.applyCurrentCamera();
        this.dirty = true;
      }
      this.stepTransition(now);
      if (this.frameHandler) this.frameHandler(now, dt);
      if (this.dirty) this.renderFrame();
    } catch {
      // A throw in a controller tick must not leave rAF disarmed for the rest of the session.
      this.requestFrame();
    }
    const keepAlive = this.driftOn || this.transition !== null;
    if (keepAlive && this.raf === 0) {
      this.raf = requestAnimationFrame(this.frame);
    } else if (!keepAlive && this.raf === 0) {
      this.lastFrame = 0;
    }
  };

  /** Manual/exports: advance a cross-dissolve to an explicit clock (milliseconds). */
  advanceTransitionAt(ms: number): void {
    if (this.disposed || !this.transition) return;
    this.stepTransition(ms);
  }

  private stepTransition(now: number): void {
    const tr = this.transition;
    if (!tr) return;
    const t = Math.max(0, Math.min(1, (now - tr.start) / tr.duration));
    const ss = (x: number): number => x * x * (3 - 2 * x);
    // Overlapping additive dissolve: incoming is fully in by 72%, outgoing only starts receding
    // at 25% and is gone at 100% — the combined artwork never dips, so it reads as one continuous
    // transformation rather than a fade-out / fade-in transition.
    tr.incoming.fade = ss(Math.min(1, t / 0.72));
    tr.outgoing.fade = 1 - ss(Math.max(0, (t - 0.25) / 0.75));
    this.applyLayerFade(tr.outgoing);
    this.applyLayerFade(tr.incoming);
    this.bounds = t >= 1 ? tr.boundsTo : lerpBounds(tr.boundsFrom, tr.boundsTo, t);
    this.applyCurrentCamera();
    this.dirty = true;
    if (t >= 1) this.finishTransition();
  }

  private finishTransition(): void {
    const tr = this.transition;
    if (!tr) return;
    this.transition = null;
    this.disposeLayer(tr.outgoing);
    this.layers = [tr.incoming];
    tr.incoming.fade = 1;
    tr.incoming.fadeOn = false;
    this.applyLayerFade(tr.incoming);
    this.bounds = tr.boundsTo;
    this.applyCurrentCamera();
    this.dirty = true;
  }

  private requestFrame(): void {
    this.dirty = true;
    if (this.disposed || this.hidden || this.manualMode) return;
    if (this.raf === 0 && typeof requestAnimationFrame === 'function') {
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  getDriftDeg(): number { return this.driftAz; }
  requestRender(): void { this.requestFrame(); }
  setFrameHandler(fn: ((now: number, dt: number) => void) | null): void {
    this.frameHandler = fn;
    this.requestFrame();
  }
  getSize(): { w: number; h: number } { return { w: this.viewW, h: this.viewH }; }

  private effectiveTarget(): Vec3 | null {
    const a = this.autoCam;
    if (!a.target || a.mix <= 0) return null;
    const c = centre(this.bounds);
    const m = a.mix;
    return [c[0] + (a.target[0] - c[0]) * m, c[1] + (a.target[1] - c[1]) * m, c[2] + (a.target[2] - c[2]) * m];
  }

  /** Camera actually on screen: visitor base + drift + autopilot offsets (weighted by mix). */
  getEffectiveCamera(): CamState {
    const a = this.autoCam;
    const m = Math.max(0, Math.min(1, a.mix));
    return clampCam({
      az: this.cam.az + this.driftAz + a.az * m,
      pol: this.cam.pol + a.pol * m,
      dist: this.cam.dist * (1 + (a.distMul - 1) * m),
    });
  }
  /** World point the cinematic camera is currently focused on, if any. */
  getFocusTarget(): Vec3 | null { return this.effectiveTarget(); }


  /**
   * Procedural camera layer: az/pol offsets in degrees, distance multiplier and an optional world
   * focus target (weighted by mix 0..1), layered on the visitor's base camera. Target null clears.
   */
  setAutoCamera(offset: { az: number; pol: number; distMul: number; target?: Vec3 | null; mix?: number; zoomTarget?: number | null; roll?: number; truck?: number; pedestal?: number; dolly?: number }): void {
    if (this.disposed) return;
    const az = Number.isFinite(offset.az) ? offset.az : 0;
    const pol = Number.isFinite(offset.pol) ? offset.pol : 0;
    const distMul = Number.isFinite(offset.distMul) && offset.distMul > 0 ? offset.distMul : 1;
    const mix = Number.isFinite(offset.mix as number) ? Math.max(0, Math.min(1, offset.mix as number)) : 1;
    const roll = Number.isFinite(offset.roll as number) ? (offset.roll as number) : 0;
    const truck = Number.isFinite(offset.truck as number) ? (offset.truck as number) : 0;
    const pedestal = Number.isFinite(offset.pedestal as number) ? (offset.pedestal as number) : 0;
    const dolly = Number.isFinite(offset.dolly as number) ? (offset.dolly as number) : 0;
    let target: Vec3 | null = null;
    if (offset.target && offset.target.length === 3 && offset.target.every((v) => Number.isFinite(v))) {
      target = [offset.target[0], offset.target[1], offset.target[2]];
    }
    const zoomTarget = typeof offset.zoomTarget === 'number' && Number.isFinite(offset.zoomTarget) && offset.zoomTarget > 0
      ? Math.max(0.2, Math.min(8, offset.zoomTarget)) : null;
    const prev = this.autoCam;
    const near = Math.abs(az - prev.az) < 0.002 && Math.abs(pol - prev.pol) < 0.002
      && Math.abs(distMul - prev.distMul) < 0.0004 && Math.abs(mix - prev.mix) < 0.001
      && Math.abs(roll - prev.roll) < 0.004 && Math.abs(truck - prev.truck) < 0.0008
      && Math.abs(pedestal - prev.pedestal) < 0.0008 && Math.abs(dolly - prev.dolly) < 0.0008
      && ((zoomTarget === null && prev.zoomTarget === null)
        || (zoomTarget !== null && prev.zoomTarget !== null && Math.abs(zoomTarget - prev.zoomTarget) < 0.0008))
      && ((target === null && prev.target === null)
        || (target !== null && prev.target !== null && Math.abs(target[0] - prev.target[0]) < 0.0005
          && Math.abs(target[1] - prev.target[1]) < 0.0005 && Math.abs(target[2] - prev.target[2]) < 0.0005));
    if (near) return;
    this.autoCam = { az, pol, distMul, target, mix, zoomTarget, roll, truck, pedestal, dolly };
    this.applyCurrentCamera();
    this.dirty = true;
  }
  /** Zoom the camera actually has right now (fit or locked close-up, blended with autopilot). */
  getEffectiveZoom(): number {
    const fit = this.fitZoomBase();
    const zt = this.autoCam.zoomTarget;
    if (zt && this.autoCam.mix > 0) return fit + (zt - fit) * this.autoCam.mix;
    return this.baseZoom ?? fit;
  }
  /** Lock the current close-up zoom into the base camera (visitor takes over without a jump). */
  lockZoom(zoom?: number): void {
    this.baseZoom = typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0 ? zoom : this.getEffectiveZoom();
    this.applyFitZoom();
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }
  /** Drop any cinematic/locked zoom and return to the fitted full view. */
  clearZoomOverride(): void {
    this.baseZoom = null;
    this.autoCam = { ...this.autoCam, zoomTarget: null };
    this.applyCurrentCamera();
  }

  /** Style: palette, point glyph, wave character and shader texture. Applied to current layer(s). */
  setStyle(style: StyleInput): void {
    if (this.disposed) return;
    this.styleState = normalizeStyle(style);
    for (const layer of this.layers) {
      layer.style = this.styleState;
      this.applyLayerStyle(layer);
      if (layer.textLines.length > 0) this.redrawText(layer);
    }
    if (this.post) this.post.setStyleColors('#ECEAE4', this.styleState.accent);
    this.worldLayer?.setStyle('#ECEAE4', this.styleState.accent);
    this.dirty = true;
  }

  setMotionTime(seconds: number): void {
    if (this.disposed) return;
    const t = Number.isFinite(seconds) ? seconds : 0;
    if (Math.abs(t - this.motionTime) < 0.001) return;
    this.motionTime = t;
    for (const layer of this.layers) {
      if (layer.pointMat) layer.pointMat.uniforms.uTime.value = t;
      if (layer.lineMat) layer.lineMat.uniforms.uTime.value = t;
      if (layer.glyphMat) layer.glyphMat.uniforms.uTime.value = t;
    }
    if (this.noiseMat) this.noiseMat.uniforms.uTime.value = t;
    if (this.post) this.post.setWorldTime(t);
    this.updateWorld();
    this.dirty = true;
  }

  private applyLayerStyle(layer: Layer): void {
    const s = layer.style;
    for (const mat of [layer.pointMat, layer.lineMat, layer.glyphMat]) {
      if (!mat) continue;
      (mat.uniforms.uInk.value as Color).set(s.ink);
      (mat.uniforms.uAcid.value as Color).set(s.accent);
      if (mat.uniforms.uGlyph) mat.uniforms.uGlyph.value = s.glyph;
      if (mat.uniforms.uStyle) mat.uniforms.uStyle.value = s.index;
      if (mat.uniforms.uWaveAmp) mat.uniforms.uWaveAmp.value = s.waveAmp;
      if (mat.uniforms.uWaveSpeed) mat.uniforms.uWaveSpeed.value = s.waveSpeed;
      if (mat.uniforms.uPhase) mat.uniforms.uPhase.value = s.phase;
      if (mat.uniforms.uTex) mat.uniforms.uTex.value = s.texture;
    }
  }
  private applyLayerFade(layer: Layer): void {
    const on = layer.fadeOn ? 1 : 0;
    for (const mat of [layer.pointMat, layer.lineMat, layer.glyphMat]) {
      if (!mat) continue;
      if (mat.uniforms.uFade) mat.uniforms.uFade.value = on ? layer.fade : 1;
      if (mat.uniforms.uFadeOn) mat.uniforms.uFadeOn.value = on;
    }
    if (layer.textMat) layer.textMat.opacity = on ? layer.fade : 1;
  }

  /** World -> base screen point (no passive parallax; the caller adds the live shift). */
  project(v: Vec3): ScreenPoint | null {
    if (this.disposed) return null;
    return projectToScreen(v, this.camera, this.viewW, this.viewH);
  }

  setViewInset(top: number, bottom: number): void {
    if (this.disposed) return;
    const t = Math.max(0, Math.min(200, Math.round(Number.isFinite(top) ? top : 0)));
    const b = Math.max(0, Math.min(300, Math.round(Number.isFinite(bottom) ? bottom : 0)));
    if (t === this.insetTop && b === this.insetBottom) return;
    this.insetTop = t;
    this.insetBottom = b;
    this.applyViewOffset();
    this.applyFitZoom();
    this.camera.updateProjectionMatrix();
    this.requestFrame();
  }

  private applyViewOffset(): void {
    const w = this.viewW;
    const h = this.viewH;
    if (!(w > 0 && h > 0)) return;
    if (this.insetTop === 0 && this.insetBottom === 0) {
      this.camera.clearViewOffset();
      return;
    }
    const frameCentre = (this.insetTop + (h - this.insetBottom)) / 2;
    const shift = h / 2 - frameCentre;
    this.camera.setViewOffset(w, h, 0, shift, w, h);
  }

  setPassiveShift(x: number, y: number): void {
    if (x === this.passiveX && y === this.passiveY) return;
    this.passiveX = x;
    this.passiveY = y;
    this.applyResponseUniforms();
    this.requestFrame();
  }

  setParallaxMode(mode: 'roads' | 'city' | null): void {
    this.parallaxMode = mode;
    this.applyResponseUniforms();
    this.requestFrame();
  }

  private applyResponseUniforms(): void {
    const depthMode = this.parallaxMode === 'roads' ? 1 : this.parallaxMode === 'city' ? 2 : 0;
    for (const layer of this.layers) {
      for (const mat of [layer.pointMat, layer.lineMat, layer.glyphMat]) {
        if (!mat) continue;
        mat.uniforms.uShift.value.set(this.passiveX, this.passiveY);
        mat.uniforms.uResolution.value.set(this.viewW, this.viewH);
        mat.uniforms.uDepthMode.value = depthMode;
      }
    }
    this.applyPointScale();
  }

  private applyPointScale(): void {
    const pr = this.led ? this.basePr / 6 : this.basePr;
    for (const layer of this.layers) {
      if (layer.pointMat) layer.pointMat.uniforms.uScale.value = this.pointScale * pr;
    }
  }

  /** Lazily create and attach the world mesh (rendered first, under the marks and post). */
  private ensureWorld(): WorldLayer {
    if (!this.worldLayer) {
      this.worldLayer = new WorldLayer();
      this.worldLayer.mesh.visible = false;
      this.scene.add(this.worldLayer.mesh);
    }
    return this.worldLayer;
  }

  /** Apply a scene's world (or hide the world for legacy mark forms). */
  private applySceneWorld(scene: PresetScene): void {
    if (scene.world) {
      const wl = this.ensureWorld();
      wl.setWorld(scene.world.id, scene.world.params);
      wl.setStyle('#ECEAE4', this.styleState.accent);
      wl.setVisible(true);
      this.worldFxSeed = scene.world.params.seed;
      this.worldFxPalette = scene.world.params.palette;
      if (this.post) this.post.setWorldFx(this.worldFxSeed, this.worldFxPalette, this.worldFxPair[0], this.worldFxPair[1]);
      this.updateWorld();
    } else if (this.worldLayer) {
      this.worldLayer.setVisible(false);
    }
  }

  /** Feed time / audio / camera into the world shader (no-op for legacy forms). */
  private updateWorld(): void {
    if (!this.worldLayer) return;
    this.worldLayer.update(this.motionTime, {
      level: this.audioLevel, bass: this.audioBass, high: this.audioHigh, beat: this.audioBeat,
    }, { az: this.cam.az, pol: this.cam.pol });
  }

  renderFrame(): void {
    if (this.disposed) return;
    this.dirty = false;
    this.renderer.clear(true, true, true);
    const post = this.ensurePost();
    if (post && !post.bypass()) {
      // Phase-1 cinematic post path: scene -> composer (bloom / signal / grade / output) -> canvas.
      post.render(this.scene, this.camera);
    } else if (post) {
      // Bypassed (default material or reduced motion): plain scene render, bit-identical to v2.46.
      this.renderer.render(this.scene, this.camera);
    } else {
      // No post configured yet: legacy render path.
      this.renderer.render(this.scene, this.camera);
    }
    if (this.noiseMat) this.renderer.render(this.noiseScene, this.noiseCamera);
    if (this.overlayMat) this.renderer.render(this.overlayScene, this.noiseCamera);
  }

  /* ---- Phase 1: post pipeline control (called from actions) ---- */

  /** Configure the active register/material/reduced-motion for the cinematic post pass. */
  setPostConfig(register: PostRegister, material: PostMaterial, reducedMotion: boolean): void {
    this.postRegister = register;
    this.postMaterial = material;
    this.postReduced = reducedMotion;
    this.applyPostConfig();
  }

  /** Toggle the reduced-motion post bypass without changing the active register/material. */
  setPostReducedMotion(on: boolean): void {
    this.postReduced = on;
    this.applyPostConfig();
  }

  /** Feed the audio groove into the post pass (level/bass/high/beat, each 0..1). */
  setPostAudio(level: number, bass: number, high: number, beat: number): void {
    this.postAudio = [level, bass, high, beat];
    if (this.post) this.post.setAudioReactive(level, bass, high, beat);
  }

  /** Drive the post-pipeline quality rung (0..3) so the ladder can drop bloom first on weak GPUs. */
  setPostQuality(level: number): void {
    const lvl = Math.max(0, Math.min(3, Math.trunc(Number.isFinite(level) ? level : 3)));
    this.postQualityLevel = lvl;
    if (this.post) {
      const cur = this.post.quality.level();
      for (let i = cur; i > lvl; i--) this.post.quality.stepDown();
      for (let i = cur; i < lvl; i++) this.post.quality.stepUp();
    }
  }

  /** Whether the post pipeline is currently active (for tests/diagnostics). */
  postActive(): boolean {
    return !!this.post && !this.post.bypass();
  }

  private ensurePost(): PostPipeline | null {
    if (this.disposed) return null;
    if (!this.post) {
      try {
        this.post = new PostPipeline(this.renderer, { width: this.viewW, height: this.viewH });
        this.post.setSize(this.viewW, this.viewH);
        this.post.setWorldFx(this.worldFxSeed, this.worldFxPalette, this.worldFxPair[0], this.worldFxPair[1]);
        this.applyPostConfig();
      } catch {
        this.post = null;
      }
    }
    return this.post;
  }

  private applyPostConfig(): void {
    if (!this.post) return;
    this.post.setRegister(this.postRegister);
    this.post.setMaterial(this.postMaterial);
    this.post.setStyleColors('#ECEAE4', this.styleState.accent);
    this.post.setEventFx(this.eventFxOn);
    this.post.setFinishScale(this.isLogCard ? this.logFinish : 1);
    this.post.setReducedMotion(this.postReduced);
    this.post.setAudioReactive(...this.postAudio);
    const cur = this.post.quality.level();
    for (let i = cur; i > this.postQualityLevel; i--) this.post.quality.stepDown();
    for (let i = cur; i < this.postQualityLevel; i++) this.post.quality.stepUp();
  }

  /** Drive register + material from the active scene (legacy scenes default to growth/default). */
  private applyScenePost(scene: PresetScene): void {
    // FIELD LOG is a flat receipt card: no authored event moves over it, show it as-is.
    const isLogCard = !!(scene.text && scene.text.lines.length > 0);
    this.isLogCard = isLogCard;
    this.eventFxOn = !isLogCard;
    if (this.post) {
      this.post.setEventFx(this.eventFxOn);
      if (!isLogCard) this.post.setFinishScale(1);
    }
    const reg = scene.register ?? 'growth';
    this.postRegister = reg === 'signal' ? 'signal' : reg === 'place' ? 'place' : 'growth';
    this.postMaterial = (scene.material ?? 'classic') as PostMaterial;
    this.worldFxPair = scene.fx ?? [1, 2];
    if (this.post) this.post.setWorldFx(this.worldFxSeed, this.worldFxPalette, this.worldFxPair[0], this.worldFxPair[1]);
    this.applyPostConfig();
  }

  /** Create the HDR float targets and PQ grade pass on first use. Returns false when unsupported. */
  private ensureHdr(): boolean {
    if (this.hdrUnavailable || this.disposed) return false;
    if (this.hdrSceneRT && this.hdrPqRT && this.hdrGradeMat) return true;
    try {
      const gl = this.renderer.getContext();
      const ok = this.renderer.capabilities.isWebGL2
        && !!gl.getExtension('EXT_color_buffer_float')
        && !!gl.getExtension('EXT_float_blend');
      if (!ok) { this.hdrUnavailable = true; return false; }
      const opts = {
        type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false,
      };
      this.hdrSceneRT = new WebGLRenderTarget(1, 1, { ...opts, depthBuffer: true });
      this.hdrPqRT = new WebGLRenderTarget(1, 1, opts);
      this.hdrGradeGeo = new PlaneGeometry(2, 2);
      this.hdrGradeMat = new ShaderMaterial({
        depthTest: false, depthWrite: false, transparent: false,
        uniforms: {
          uScene: { value: this.hdrSceneRT.texture },
          uPeak: { value: HDR_PEAK_NITS },
          uKnee: { value: Math.atanh(HDR_SDR_WHITE_NITS / HDR_PEAK_NITS) },
        },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uScene; uniform float uPeak; uniform float uKnee;
          varying vec2 vUv;
          vec3 toLin(vec3 c){
            vec3 x = max(c, 0.0);
            return mix(x / 12.92, pow((x + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), x));
          }
          vec3 pq(vec3 y){
            y = clamp(y, 0.0, 1.0);
            float m1 = 0.1593017578125; float m2 = 78.84375;
            float c1 = 0.8359375; float c2 = 18.8515625; float c3 = 18.6875;
            vec3 ym = pow(y, vec3(m1));
            return pow((c1 + c2 * ym) / (1.0 + c3 * ym), vec3(m2));
          }
          void main(){
            vec3 lin = toLin(texture2D(uScene, vUv).rgb);
            // Linear Rec.709 -> linear Rec.2020 primaries (column-major mat3).
            vec3 b2020 = mat3(
              0.6274, 0.0691, 0.0164,
              0.3293, 0.9195, 0.0880,
              0.0433, 0.0114, 0.8956
            ) * lin;
            // SDR white at exactly 203 nits with a 1000-nit tanh highlight shoulder.
            // atanh precomputed in uKnee; exp(-2x) avoids overflow and keeps highlights finite.
            vec3 x = uKnee * b2020;
            vec3 t = exp(-2.0 * x);
            vec3 nits = uPeak * (1.0 - t) / (1.0 + t);
            float peak = max(nits.r, max(nits.g, nits.b)) / uPeak;
            gl_FragColor = vec4(pq(nits / 10000.0), peak);
          }
        `,
      });
      const mesh = new Mesh(this.hdrGradeGeo, this.hdrGradeMat);
      mesh.frustumCulled = false;
      this.hdrGradeScene.add(mesh);
      return true;
    } catch {
      this.disposeHdr();
      this.hdrUnavailable = true;
      return false;
    }
  }

  /** Whether this WebGL context can render the HDR master path. */
  supportsHdr(): boolean {
    return this.ensureHdr();
  }

  /**
   * Native HDR master frame: renders art + noise + overlay into a linear float target, runs the
   * Rec.2020/PQ HDR10 grade pass, and returns the bottom-up RGBA float readback. Live display
   * rendering (`renderFrame`) is untouched and stays SDR. Returns null if unsupported.
   */
  renderHdrFrame(): HdrFrame | null {
    if (this.disposed || !this.ensureHdr()) return null;
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const size = r.getDrawingBufferSize(new Vector2());
    const w = Math.max(1, Math.floor(size.x));
    const h = Math.max(1, Math.floor(size.y));
    if (!this.hdrSceneRT || !this.hdrPqRT || !this.hdrGradeMat) return null;
    if (w !== this.hdrW || h !== this.hdrH || !this.hdrReadBuf) {
      this.hdrW = w; this.hdrH = h;
      this.hdrSceneRT.setSize(w, h);
      this.hdrPqRT.setSize(w, h);
      this.hdrReadBuf = new Float32Array(w * h * 4);
    }
    try {
      r.setRenderTarget(this.hdrSceneRT);
      r.clear(true, true, true);
      r.render(this.scene, this.camera);
      if (this.noiseMat) r.render(this.noiseScene, this.noiseCamera);
      if (this.overlayMat) r.render(this.overlayScene, this.noiseCamera);
      this.hdrGradeMat.uniforms.uScene.value = this.hdrSceneRT.texture;
      r.setRenderTarget(this.hdrPqRT);
      r.clear(true, true, true);
      r.render(this.hdrGradeScene, this.noiseCamera);
      r.readRenderTargetPixels(this.hdrPqRT, 0, 0, w, h, this.hdrReadBuf);
    } finally {
      r.setRenderTarget(prev);
    }
    return { pixels: this.hdrReadBuf, width: w, height: h };
  }

  private disposeHdr(): void {
    this.hdrSceneRT?.dispose();
    this.hdrPqRT?.dispose();
    this.hdrGradeMat?.dispose();
    this.hdrGradeGeo?.dispose();
    this.hdrGradeScene.clear();
    this.hdrSceneRT = null;
    this.hdrPqRT = null;
    this.hdrGradeMat = null;
    this.hdrGradeGeo = null;
    this.hdrReadBuf = null;
    this.hdrW = 0;
    this.hdrH = 0;
  }

  private resize(w: number, h: number): void {
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    this.viewW = w;
    this.viewH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.applyFitZoom();
    this.applyViewOffset();
    this.camera.updateProjectionMatrix();
    this.applyResponseUniforms();
    if (this.noiseMat) this.noiseMat.uniforms.uRes.value.set(Math.max(1, w / 1.35), Math.max(1, h / 1.35));
    if (this.post) this.post.setSize(w, h);
    this.requestFrame();
  }

  private fitZoomBase(): number {
    const aspect = this.camera.aspect;
    const base = this.fitMode === 'text' ? fitZoomText(aspect) : fitZoom(aspect);
    const fh = this.viewH > 0 ? (this.viewH - this.insetTop - this.insetBottom) / this.viewH : 1;
    const heightFit = fh > 0.1 && fh < 1 ? fh * 0.94 : 1;
    return Math.min(base, heightFit);
  }
  private applyFitZoom(): void {
    this.camera.zoom = this.getEffectiveZoom();
  }

  private applyCurrentCamera(): void {
    const base = this.getEffectiveCamera();
    // Camera motion is purely cinematic and data-led (build tracking plus chosen shot
    // movements). Sound still drives the artwork shaders but no longer moves the camera.
    const target = this.effectiveTarget() ?? undefined;
    applyCameraAt(this.camera, this.bounds, base, target);
    const a = this.autoCam;
    const m = Math.max(0, Math.min(1, a.mix));
    if (m > 0) {
      const unit = radius(this.bounds) * m;
      if (a.truck) this.camera.translateX(a.truck * unit);
      if (a.pedestal) this.camera.translateY(a.pedestal * unit);
      if (a.dolly) this.camera.translateZ(a.dolly * unit);
      if (a.roll) this.camera.rotateZ(a.roll * 0.017453292519943295);
      if (a.truck || a.pedestal || a.dolly || a.roll) this.camera.updateMatrixWorld();
    }
    this.applyFitZoom();
    this.updateWorld();
    if (this.viewW > 0 && this.viewH > 0) {
      // setViewOffset/clearViewOffset already recompute the projection matrix with the new zoom.
      this.applyViewOffset();
    } else {
      this.camera.updateProjectionMatrix();
    }
    const bounds = this.bounds;
    const fx = target ? target[0] : (bounds.min[0] + bounds.max[0]) / 2;
    const fy = target ? target[1] : (bounds.min[1] + bounds.max[1]) / 2;
    const fz = target ? target[2] : (bounds.min[2] + bounds.max[2]) / 2;
    const camDist = Math.hypot(
      this.camera.position.x - fx,
      this.camera.position.y - fy,
      this.camera.position.z - fz,
    );
    const sceneRange = radius(this.bounds);
    // Phase 1H: FIELD LOG readability is adaptive to camera distance. Compute the card's
    // on-screen height fraction; close = full filmic finish + grain, zoomed out/small = crisp
    // (finish + noise fade to zero so the small text stays legible).
    if (this.isLogCard) {
      const sceneH = Math.max(0.001, this.bounds.max[1] - this.bounds.min[1]);
      const visH = Math.max(0.001, 2 * camDist * Math.tan(21 * Math.PI / 180) / Math.max(0.2, this.camera.zoom));
      const cardFrac = sceneH / visH;
      const t = Math.max(0, Math.min(1, (cardFrac - 0.40) / 0.30));
      const adapt = t * t * (3 - 2 * t);
      if (this.noiseMat) this.noiseMat.uniforms.uNoiseAmt.value = adapt;
      this.logFinish = adapt;
      if (this.post) this.post.setFinishScale(adapt);
    } else {
      if (this.noiseMat && this.noiseMat.uniforms.uNoiseAmt.value !== 1) this.noiseMat.uniforms.uNoiseAmt.value = 1;
    }
    for (const layer of this.layers) {
      if (layer.textMesh) layer.textMesh.quaternion.copy(this.camera.quaternion);
      if (layer.pointMat) { layer.pointMat.uniforms.uCamDist.value = camDist; layer.pointMat.uniforms.uRange.value = sceneRange; }
      if (layer.lineMat) { layer.lineMat.uniforms.uCamDist.value = camDist; layer.lineMat.uniforms.uRange.value = sceneRange; }
      if (layer.glyphMat) { layer.glyphMat.uniforms.uCamDist.value = camDist; layer.glyphMat.uniforms.uRange.value = sceneRange; }
    }
  }

  private disposeLayer(layer: Layer): void {
    if (layer.points) {
      this.scene.remove(layer.points);
      layer.points.geometry.dispose();
      (layer.points.material as Material).dispose();
    }
    if (layer.lines) {
      this.scene.remove(layer.lines);
      layer.lines.geometry.dispose();
      (layer.lines.material as Material).dispose();
    }
    if (layer.glyphs) {
      this.scene.remove(layer.glyphs);
      layer.glyphs.geometry.dispose();
      (layer.glyphs.material as Material).dispose();
    }
    if (layer.textMesh) {
      this.scene.remove(layer.textMesh);
      layer.textMesh.geometry.dispose();
    }
    layer.textMat?.dispose();
    layer.textTexture?.dispose();
    layer.points = null; layer.lines = null; layer.pointMat = null; layer.lineMat = null;
    layer.glyphs = null; layer.glyphMat = null;
    layer.textMesh = null; layer.textMat = null; layer.textTexture = null;
  }
  private clearLayers(): void {
    for (const l of this.layers) this.disposeLayer(l);
    this.layers = [];
    this.transition = null;
  }

  private ensureGlyphAtlas(): CanvasTexture {
    if (this.glyphAtlas) return this.glyphAtlas;
    const canvas = drawGlyphAtlas();
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.minFilter = LinearFilter;
    tex.magFilter = LinearFilter;
    tex.generateMipmaps = false;
    this.glyphAtlas = tex;
    if (typeof document !== 'undefined') {
      const fonts = (document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts;
      fonts?.ready?.then(() => {
        if (this.disposed || !this.glyphAtlas) return;
        drawGlyphAtlas(this.glyphAtlas.image as HTMLCanvasElement);
        this.glyphAtlas.needsUpdate = true;
        this.requestFrame();
      }).catch(() => { /* best effort */ });
    }
    return tex;
  }

  private makeLayer(scene: PresetScene, style: StyleState, fade: number, fadeOn: boolean): Layer {
    const layer: Layer = {
      points: null, lines: null, pointMat: null, lineMat: null, glyphs: null, glyphMat: null,
      textMesh: null, textMat: null, textTexture: null, textLines: scene.text?.lines ?? [],
      fade, fadeOn, style, aggregate: scene.aggregate,
    };
    const mo = scene.motion ?? { spin: 0, grow: 0, drift: 0, bob: 0 };
    const applyMotion = (mat: ShaderMaterial): void => {
      if (mat.uniforms.uSpin) mat.uniforms.uSpin.value = mo.spin;
      if (mat.uniforms.uGrow) mat.uniforms.uGrow.value = mo.grow;
      if (mat.uniforms.uDrift) mat.uniforms.uDrift.value = mo.drift;
      if (mat.uniforms.uBob) mat.uniforms.uBob.value = mo.bob;
    };
    if (scene.points && scene.points.bright.length > 0) {
      const p = scene.points;
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(p.positions, 3));
      geo.setAttribute('aBright', new BufferAttribute(p.bright, 1));
      geo.setAttribute('aAccent', new BufferAttribute(p.accent, 1));
      geo.setAttribute('aTime', new BufferAttribute(p.times, 1));
      const pn = p.bright.length;
      const pOrder = new Float32Array(pn);
      for (let i = 0; i < pn; i++) pOrder[i] = pn > 1 ? i / (pn - 1) : 0;
      geo.setAttribute('aOrder', new BufferAttribute(pOrder, 1));
      geo.setAttribute('aPivot', new BufferAttribute(pointPivots(p.times, p.positions), 3));
      const mat = makePointMaterial();
      applyMotion(mat);
      mat.uniforms.uReveal.value = scene.aggregate ? 0 : 1;
      mat.uniforms.uCutoff.value = this.cutoff;
      mat.uniforms.uTime.value = this.motionTime;
      mat.uniforms.uBuild.value = this.buildProgress;
      layer.pointMat = mat;
      layer.points = new Points(geo, mat);
      layer.points.frustumCulled = false;
      this.scene.add(layer.points);
    }
    if (scene.lines && scene.lines.bright.length > 0) {
      const l = scene.lines;
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(l.ends, 3));
      geo.setAttribute('aBright', new BufferAttribute(duplicatePerVertex(l.bright), 1));
      geo.setAttribute('aAccent', new BufferAttribute(duplicatePerVertex(l.accent), 1));
      geo.setAttribute('aTime', new BufferAttribute(duplicatePerVertex(l.times), 1));
      // Procedural build attributes: segment order, an end-vertex flag and each segment's start
      // point so the shader can draw every line from A to B in buffer order.
      const lm = l.bright.length;
      const lOrder = new Float32Array(lm * 2);
      const lU = new Float32Array(lm * 2);
      const lStart = new Float32Array(lm * 6);
      for (let i = 0; i < lm; i++) {
        const o = lm > 1 ? i / (lm - 1) : 0;
        lOrder[i * 2] = o; lOrder[i * 2 + 1] = o;
        lU[i * 2] = 0; lU[i * 2 + 1] = 1;
        const ax = l.ends[i * 6], ay = l.ends[i * 6 + 1], az = l.ends[i * 6 + 2];
        lStart[i * 6] = ax; lStart[i * 6 + 1] = ay; lStart[i * 6 + 2] = az;
        lStart[i * 6 + 3] = ax; lStart[i * 6 + 4] = ay; lStart[i * 6 + 5] = az;
      }
      geo.setAttribute('aOrder', new BufferAttribute(lOrder, 1));
      geo.setAttribute('aU', new BufferAttribute(lU, 1));
      geo.setAttribute('aStart', new BufferAttribute(lStart, 3));
      geo.setAttribute('aPivot', new BufferAttribute(linePivots(l.times, l.ends), 3));
      const mat = makeLineMaterial();
      applyMotion(mat);
      mat.uniforms.uReveal.value = scene.aggregate ? 0 : 1;
      mat.uniforms.uCutoff.value = this.cutoff;
      mat.uniforms.uTime.value = this.motionTime;
      mat.uniforms.uBuild.value = this.buildProgress;
      layer.lineMat = mat;
      layer.lines = new LineSegments(geo, mat);
      layer.lines.frustumCulled = false;
      this.scene.add(layer.lines);
    }
    if (scene.glyphs && scene.glyphs.chars.length > 0) {
      const g = scene.glyphs;
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(g.centers, 3));
      geo.setAttribute('aCorner', new BufferAttribute(g.corners, 2));
      geo.setAttribute('aSize', new BufferAttribute(g.sizes, 1));
      geo.setAttribute('aChar', new BufferAttribute(g.chars, 1));
      geo.setAttribute('aAlt', new BufferAttribute(g.alts, 1));
      geo.setAttribute('aBright', new BufferAttribute(g.bright, 1));
      geo.setAttribute('aAccent', new BufferAttribute(g.accent, 1));
      geo.setAttribute('aTime', new BufferAttribute(g.times, 1));
      const gn = g.chars.length / 6;
      const gOrder = new Float32Array(g.chars.length);
      for (let i = 0; i < gn; i++) {
        const o = gn > 1 ? i / (gn - 1) : 0;
        for (let k = 0; k < 6; k++) gOrder[i * 6 + k] = o;
      }
      geo.setAttribute('aOrder', new BufferAttribute(gOrder, 1));
      geo.setAttribute('aPivot', new BufferAttribute(glyphPivots(g.times, g.centers), 3));
      const mat = makeGlyphMaterial(this.ensureGlyphAtlas());
      applyMotion(mat);
      mat.uniforms.uReveal.value = scene.aggregate ? 0 : 1;
      mat.uniforms.uCutoff.value = this.cutoff;
      mat.uniforms.uTime.value = this.motionTime;
      mat.uniforms.uBuild.value = this.buildProgress;
      layer.glyphMat = mat;
      layer.glyphs = new Mesh(geo, mat);
      layer.glyphs.frustumCulled = false;
      this.scene.add(layer.glyphs);
    }
    this.applyLayerStyle(layer);
    this.applyLayerFade(layer);
    if (layer.textLines.length > 0) this.buildText(layer);
    return layer;
  }

  private buildText(layer: Layer): void {
    const lines = layer.textLines;
    if (lines.length === 0) return;
    if (layer.textMesh && layer.textMat && layer.textTexture) {
      this.redrawText(layer);
      return;
    }
    this.textToken++;
    const colors = { ink: layer.style.ink, accent: layer.style.accent };
    const texture = new CanvasTexture(drawReceiptCard(lines, undefined, colors));
    texture.colorSpace = SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    const mat = new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
    const mesh = new Mesh(new PlaneGeometry(1, 2), mat);
    mesh.position.set(0, 0, 0);
    mesh.quaternion.copy(this.camera.quaternion);
    layer.textMesh = mesh; layer.textMat = mat; layer.textTexture = texture;
    this.scene.add(mesh);
    const token = this.textToken;
    if (typeof document !== 'undefined') {
      const fonts = (document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts;
      fonts?.ready?.then(() => {
        if (this.disposed || token !== this.textToken || !this.layers.includes(layer) || !layer.textTexture) return;
        this.redrawText(layer);
      }).catch(() => { /* fonts.ready is best-effort */ });
    }
  }
  private redrawText(layer: Layer): void {
    if (!layer.textTexture || layer.textLines.length === 0) return;
    drawReceiptCard(layer.textLines, layer.textTexture.image as HTMLCanvasElement, { ink: layer.style.ink, accent: layer.style.accent });
    layer.textTexture.needsUpdate = true;
    this.requestFrame();
  }

  /** Replace the scene geometry instantly (manual preset switch / export). */
  setScene(scene: PresetScene): void {
    if (this.disposed) return;
    this.clearLayers();
    this.baseZoom = null;
    this.bounds = scene.bounds;
    this.fitMode = scene.text && scene.text.lines.length > 0 ? 'text' : 'geo';
    this.applyScenePost(scene);
    this.applySceneWorld(scene);
    const layer = this.makeLayer(scene, this.styleState, 1, false);
    this.layers = [layer];
    this.applyCurrentCamera();
    this.applyResponseUniforms();
    this.applyAudioUniforms();
    this.requestFrame();
  }

  /**
   * Cross-dissolve to a new scene + style in the same data space: the outgoing layer breaks up
   * into particles while the incoming one crystallises (shared bounds interpolated), so art
   * changes never blank the screen.
   */
  transitionTo(scene: PresetScene, style: StyleInput, durationMs = 3400, startMs?: number): void {
    if (this.disposed) return;
    if (this.transition) this.finishTransition();
    const outgoing = this.layers[this.layers.length - 1];
    if (!outgoing) {
      this.styleState = normalizeStyle(style);
      this.setScene(scene);
      return;
    }
    // Drop older layers, keep the visible one as outgoing.
    for (const l of this.layers) if (l !== outgoing) this.disposeLayer(l);
    this.layers = [outgoing];
    this.styleState = normalizeStyle(style);
    this.fitMode = scene.text && scene.text.lines.length > 0 ? 'text' : 'geo';
    this.applyScenePost(scene);
    this.applySceneWorld(scene);
    outgoing.fade = 1;
    outgoing.fadeOn = true;
    this.applyLayerFade(outgoing);
    const incoming = this.makeLayer(scene, this.styleState, 0, true);
    this.applyLayerFade(incoming);
    this.layers = [outgoing, incoming];
    this.transition = {
      start: typeof startMs === 'number' && Number.isFinite(startMs) ? startMs : nowMs(),
      duration: Math.max(120, durationMs),
      outgoing,
      incoming,
      boundsFrom: this.bounds,
      boundsTo: scene.bounds,
    };
    this.applyCurrentCamera();
    this.dirty = true;
    this.requestFrame();
  }

  setCutoff(ms: number): void {
    this.cutoff = ms;
    for (const layer of this.layers) {
      if (layer.pointMat) layer.pointMat.uniforms.uCutoff.value = ms;
      if (layer.lineMat) layer.lineMat.uniforms.uCutoff.value = ms;
      if (layer.glyphMat) layer.glyphMat.uniforms.uCutoff.value = ms;
    }
    this.requestFrame();
  }

  /** Procedural build progress 0..1 for the newest layer (older outgoing layers stay complete). */
  setBuildProgress(p: number): void {
    const v = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 1));
    if (v === this.buildProgress) return;
    this.buildProgress = v;
    const layer = this.layers[this.layers.length - 1];
    if (layer) {
      if (layer.pointMat) layer.pointMat.uniforms.uBuild.value = v;
      if (layer.lineMat) layer.lineMat.uniforms.uBuild.value = v;
      if (layer.glyphMat) layer.glyphMat.uniforms.uBuild.value = v;
    }
    this.requestFrame();
  }

  setCamera(cam: CamState): void {
    this.cam = clampCam(cam);
    this.driftAz = 0;
    this.applyCurrentCamera();
    this.requestFrame();
  }

  setLed(on: boolean): void {
    this.led = on;
    this.canvas.classList.toggle('led', on);
    this.renderer.setPixelRatio(on ? this.basePr / 6 : this.basePr);
    this.applyPointScale();
    this.requestFrame();
  }

  setPixelRatio(n: number): void {
    if (!Number.isFinite(n) || n <= 0) return;
    this.basePr = n;
    this.renderer.setPixelRatio(this.led ? n / 6 : n);
    this.applyPointScale();
    this.requestFrame();
  }

  /** Story exports keep shader/audio pulses but hold the camera completely still (no audio shake). */
  setAudioCameraReactive(on: boolean): void {
    if (this.audioCamReactive === on) return;
    this.audioCamReactive = on;
    this.applyCurrentCamera();
    this.dirty = true;
  }

  setAudioReactive(level: number, bass: number, high = 0, beat = 0): void {
    let l = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
    let b = Math.max(0, Math.min(1, Number.isFinite(bass) ? bass : 0));
    let h = Math.max(0, Math.min(1, Number.isFinite(high) ? high : 0));
    let bt = Math.max(0, Math.min(1, Number.isFinite(beat) ? beat : 0));
    if (l <= 0.002) l = 0;
    if (b <= 0.002) b = 0;
    if (h <= 0.002) h = 0;
    if (bt <= 0.004) bt = 0;
    const curH = this.audioHigh ?? 0;
    const curBt = this.audioBeat ?? 0;
    if (l === this.audioLevel && b === this.audioBass && h === curH && bt === curBt) return;
    this.audioLevel = l;
    this.audioBass = b;
    this.audioHigh = h;
    this.audioBeat = bt;
    this.applyAudioUniforms();
    if (this.post) this.post.setAudioReactive(l, b, h, bt);
    this.updateWorld();
    this.requestFrame();
  }

  private applyAudioUniforms(): void {
    const k = 1 + 0.45 * this.audioLevel + 0.4 * this.audioBass + 0.28 * this.audioHigh + 0.65 * this.audioBeat;
    const setMat = (mat: ShaderMaterial): void => {
      mat.uniforms.uAudio.value = this.audioLevel;
      mat.uniforms.uBass.value = this.audioBass;
      if (mat.uniforms.uHigh) mat.uniforms.uHigh.value = this.audioHigh;
      if (mat.uniforms.uBeat) mat.uniforms.uBeat.value = this.audioBeat;
    };
    const layers = this.layers ?? [];
    for (const layer of layers) {
      if (layer.pointMat) setMat(layer.pointMat);
      if (layer.lineMat) setMat(layer.lineMat);
      if (layer.glyphMat) setMat(layer.glyphMat);
      if (layer.textMat) layer.textMat.color.setRGB(k, k, k);
    }
    if (this.noiseMat) setMat(this.noiseMat);
    if (layers.length === 0) {
      // Test doubles call this method on Object.create(FieldRenderer.prototype) with bare materials.
      const self = this as unknown as {
        pointMat?: ShaderMaterial; lineMat?: ShaderMaterial;
        textMat?: { color: { setRGB(r: number, g: number, b: number): void } };
      };
      if (self.pointMat) setMat(self.pointMat);
      if (self.lineMat) setMat(self.lineMat);
      if (self.textMat) self.textMat.color.setRGB(k, k, k);
    }
  }

  setDrift(on: boolean): void {
    this.driftOn = on;
    if (!on) this.driftAz = 0;
    this.applyCurrentCamera();
    this.requestFrame();
  }

  dispose(loseContext = false): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ro?.disconnect();
    this.ro = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.frameHandler = null;
    this.clearLayers();
    this.glyphAtlas?.dispose();
    this.glyphAtlas = null;
    this.noiseMat?.dispose();
    this.noiseGeo?.dispose();
    this.noiseMat = null;
    this.noiseGeo = null;
    this.overlayMat?.dispose();
    this.overlayGeo?.dispose();
    this.overlayTex?.dispose();
    this.disposeHdr();
    if (this.post) this.post.dispose();
    this.post = null;
    this.worldLayer?.dispose();
    this.worldLayer = null;
    this.overlayMat = null; this.overlayGeo = null; this.overlayTex = null;
    this.renderer.dispose();
    if (loseContext) this.renderer.forceContextLoss();
  }
}

/** Per-object pivots grouped by ride/object time (aTime): all geometry with the same time
 *  belongs to one object, so spin/grow transforms pivot on its own centre and never tear it. */
function pointPivots(times: Float32Array, pos: Float32Array): Float32Array {
  const n = times.length;
  const map = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < n; i++) {
    const t = times[i];
    let s = map.get(t);
    if (!s) { s = [0, 0, 0, 0]; map.set(t, s); }
    s[0] += pos[i * 3]; s[1] += pos[i * 3 + 1]; s[2] += pos[i * 3 + 2]; s[3]++;
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const s = map.get(times[i])!;
    out[i * 3] = s[0] / s[3]; out[i * 3 + 1] = s[1] / s[3]; out[i * 3 + 2] = s[2] / s[3];
  }
  return out;
}

function linePivots(times: Float32Array, ends: Float32Array): Float32Array {
  const m = times.length;
  const map = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < m; i++) {
    const t = times[i];
    let s = map.get(t);
    if (!s) { s = [0, 0, 0, 0]; map.set(t, s); }
    s[0] += ends[i * 6] + ends[i * 6 + 3];
    s[1] += ends[i * 6 + 1] + ends[i * 6 + 4];
    s[2] += ends[i * 6 + 2] + ends[i * 6 + 5];
    s[3] += 2;
  }
  const out = new Float32Array(m * 6);
  for (let i = 0; i < m; i++) {
    const s = map.get(times[i])!;
    const px = s[0] / s[3], py = s[1] / s[3], pz = s[2] / s[3];
    for (let k = 0; k < 2; k++) {
      out[i * 6 + k * 3] = px; out[i * 6 + k * 3 + 1] = py; out[i * 6 + k * 3 + 2] = pz;
    }
  }
  return out;
}

function glyphPivots(times: Float32Array, centers: Float32Array): Float32Array {
  const gn = Math.floor(times.length / 6);
  const map = new Map<number, [number, number, number, number]>();
  for (let g = 0; g < gn; g++) {
    const t = times[g * 6];
    let s = map.get(t);
    if (!s) { s = [0, 0, 0, 0]; map.set(t, s); }
    s[0] += centers[g * 18]; s[1] += centers[g * 18 + 1]; s[2] += centers[g * 18 + 2]; s[3]++;
  }
  const out = new Float32Array(gn * 6 * 3);
  for (let g = 0; g < gn; g++) {
    const s = map.get(times[g * 6])!;
    const px = s[0] / s[3], py = s[1] / s[3], pz = s[2] / s[3];
    for (let k = 0; k < 6; k++) {
      const o = (g * 6 + k) * 3;
      out[o] = px; out[o + 1] = py; out[o + 2] = pz;
    }
  }
  return out;
}
