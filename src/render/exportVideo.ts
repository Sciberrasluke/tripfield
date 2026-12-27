/**
 * Story video export: a 9:16, 15 s, 1080x1920 story clip recorded entirely in-tab.
 * Three 5 s acts, each a different art type + mixed style, cross-dissolved around the 5 s / 10 s
 * boundaries. Camera is composed for 9:16: it holds the artwork's bounds centre at ~2.55x the
 * fitted overview with a gentle orbit, easing the target between acts across the dissolve.
 *
 * Cross-device strategy:
 *  1. Offline WebCodecs (preferred): 450 deterministic 30 fps frames rendered one by one (no
 *     dropped-frame duration drift on slow GPUs), encoded with HEVC/H.265 where the platform
 *     supports it (else H.264), with the procedural score rendered through OfflineAudioContext
 *     and encoded as AAC, muxed into MP4 by mp4-muxer. Exact 15 s, no realtime pressure.
 *  2. MediaRecorder fallback (older browsers): canvas.captureStream + capture-only AudioEngine,
 *     HEVC mux candidates first, then H.264 MP4, generic MP4, then WebM (VP9/VP8) so the feature
 *     still works on other phones/browsers.
 * No frame is uploaded or stored; the clip is a Blob download like the PNG.
 */
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { Trip } from '../data/types';
import { buildReplayEvents, type AudioEvent } from '../audio/schedule';
import { AudioEngine } from '../audio/engine';
import { createNoiseBuffer, noiseSeed, playVoice } from '../audio/voices';
import { centre, clampCam, fitZoom, fitZoomText, radius } from './camera';
import { styleForAct, type ArtStyle } from './cycle';
import { FieldRenderer, type StyleInput } from './engine';
import { detectHdrEncoder, packHdrPqToYuv420p10 } from './hdr';
import { patchHdr10Mp4 } from './hdrMp4';
import { artMetaCount } from './artRegistry';
import { buildArtScene } from './arttypes';
import { PRESETS } from './presetCatalog';
import type { PresetId, PresetScene, Vec3 } from './types';
import { clamp } from '../util/clamp';

export const STORY_W = 1080;
export const STORY_H = 1920;
export const STORY_FPS = 30;
export const STORY_SEGMENTS = 3;
export const STORY_CROSS_PRE = 0.85;
export const STORY_CROSS_MS = 1800;
export const STORY_BITRATE = 10_000_000;
/** Instagram Story safe zone (1080x1920): 60 px sides, 250 px top, 340 px bottom. */
export const STORY_SAFE = { x: 60, y: 250, w: 960, h: 1330 } as const;
const STORY_FADE_IN = 0.9;
const STORY_FADE_OUT = 1.0;

/** Eased fade-to-black alpha covering the whole clip (1 = black). Smoothstep in and out. */
export function storyFadeAlpha(sec: number, total = STORY_SEC): number {
  if (!Number.isFinite(sec) || sec <= 0) return 1;
  if (sec < STORY_FADE_IN) {
    const u = 1 - sec / STORY_FADE_IN;
    return u * u * (3 - 2 * u);
  }
  const outStart = total - STORY_FADE_OUT;
  if (sec > outStart) {
    const u = Math.max(0, Math.min(1, (sec - outStart) / STORY_FADE_OUT));
    return u * u * (3 - 2 * u);
  }
  return 0;
}

/** Text layer content supplied by the app (copy lives in ui/copy.ts). */
export type StoryExportPhase = 'preparing' | 'audio' | 'frames' | 'recording' | 'finishing';

export interface StoryOverlay {
  brand: string;
  data: string;
}

export interface StoryFormat {
  mime: string;
  ext: 'mp4' | 'webm';
  codec: 'HEVC' | 'H.264' | 'MP4' | 'VP9' | 'VP8' | 'WebM';
  hevc: boolean;
  method?: 'webcodecs' | 'mediarecorder';
  /** True when the track is a native HDR10 HEVC Main10 master (Rec.2020/PQ). */
  hdr?: boolean;
}

/** HEVC MP4 first (primary ask), then H.264 MP4 / generic MP4, then WebM fallbacks. */
export const STORY_FORMATS: readonly StoryFormat[] = [
  { mime: 'video/mp4;codecs=hvc1.1.6.L120.B0,mp4a.40.2', ext: 'mp4', codec: 'HEVC', hevc: true },
  { mime: 'video/mp4;codecs=hvc1.1.6.L120.B0', ext: 'mp4', codec: 'HEVC', hevc: true },
  { mime: 'video/mp4;codecs=hvc1.1.6.L93.B0,mp4a.40.2', ext: 'mp4', codec: 'HEVC', hevc: true },
  { mime: 'video/mp4;codecs=hvc1.1.6.L93.B0', ext: 'mp4', codec: 'HEVC', hevc: true },
  { mime: 'video/mp4;codecs=hvc1', ext: 'mp4', codec: 'HEVC', hevc: true },
  { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4', codec: 'H.264', hevc: false },
  { mime: 'video/mp4;codecs=avc1.640028', ext: 'mp4', codec: 'H.264', hevc: false },
  { mime: 'video/mp4', ext: 'mp4', codec: 'MP4', hevc: false },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm', codec: 'VP9', hevc: false },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm', codec: 'VP8', hevc: false },
  { mime: 'video/webm', ext: 'webm', codec: 'WebM', hevc: false },
];

/** HEVC-only MediaRecorder mime list (tests/diagnostics). */
export const STORY_MIME_CANDIDATES: readonly string[] = STORY_FORMATS.filter((f) => f.hevc).map((f) => f.mime);

export interface StoryWebCodecFormat {
  encoderCodec: string;
  muxCodec: 'hevc' | 'avc';
  codec: 'HEVC' | 'H.264';
  hevc: boolean;
}

/** WebCodecs encoder candidates: HEVC (H.265) first, then H.264 AVC. */
export const STORY_WEBCODEC_FORMATS: readonly StoryWebCodecFormat[] = [
  { encoderCodec: 'hvc1.1.6.L120.B0', muxCodec: 'hevc', codec: 'HEVC', hevc: true },
  { encoderCodec: 'hvc1.1.6.L93.B0', muxCodec: 'hevc', codec: 'HEVC', hevc: true },
  { encoderCodec: 'avc1.640028', muxCodec: 'avc', codec: 'H.264', hevc: false },
  { encoderCodec: 'avc1.4D4028', muxCodec: 'avc', codec: 'H.264', hevc: false },
  { encoderCodec: 'avc1.42E01E', muxCodec: 'avc', codec: 'H.264', hevc: false },
];

/** Pick the best supported MediaRecorder format, or null when MediaRecorder can't record video. */
export function pickStoryFormat(isSupported?: (mime: string) => boolean): StoryFormat | null {
  const check = isSupported ?? (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
    ? (m: string) => MediaRecorder.isTypeSupported(m)
    : null);
  if (!check) return null;
  for (const fmt of STORY_FORMATS) {
    try {
      if (check(fmt.mime)) return fmt;
    } catch { /* try next */ }
  }
  return null;
}

/** Best supported MediaRecorder mime (HEVC preferred, then MP4/H.264, then WebM), or null. */
export function pickStoryMime(isSupported?: (mime: string) => boolean): string | null {
  return pickStoryFormat(isSupported)?.mime ?? null;
}

/**
 * Async: pick a supported WebCodecs video encoder format (HEVC first, then H.264).
 * Cached: the first hardware probe can take many seconds on Windows (HEVC init), so it runs in
 * parallel with audio preparation and later exports reuse the cached decision.
 */
let webFmtPromise: Promise<StoryWebCodecFormat | null> | null = null;
async function detectWebCodecFormat(): Promise<StoryWebCodecFormat | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  // Probe H.264 first: it resolves in well under a second and plays everywhere. The HEVC
  // isConfigSupported check can block for 10+ seconds on Windows (hardware encoder init),
  // which stalled the start of every story export; HEVC remains the fallback if AVC is absent.
  const order = [
    ...STORY_WEBCODEC_FORMATS.filter((f) => f.muxCodec === 'avc'),
    ...STORY_WEBCODEC_FORMATS.filter((f) => f.muxCodec === 'hevc'),
  ];
  for (const fmt of order) {
    try {
      const sup = await VideoEncoder.isConfigSupported({
        codec: fmt.encoderCodec, width: STORY_W, height: STORY_H, bitrate: STORY_BITRATE, framerate: STORY_FPS,
      });
      if (sup.supported) return fmt;
    } catch { /* try next */ }
  }
  return null;
}
export function pickWebCodecFormat(): Promise<StoryWebCodecFormat | null> {
  if (!webFmtPromise) webFmtPromise = detectWebCodecFormat();
  return webFmtPromise;
}

import { clampStoryDuration, STORY_SEC, type StoryDuration } from './storyConfig';
export { clampStoryDuration, STORY_DURATIONS, STORY_SEC, storyVideoReady, type StoryDuration } from './storyConfig';

/** Legacy alias: best MediaRecorder format available (or null). */
export function storyVideoFormat(): StoryFormat | null {
  if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') return null;
  if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  return pickStoryFormat();
}

export interface StorySegment {
  artIndex: number;
  style?: StyleInput;
  styleIndex?: number;
}

export interface StoryExportRequest {
  presetId: PresetId;
  trips: Trip[];
  cutoff: number;
  seed: number;
  /** Clip length: 10, 15 or 20 seconds (default 15). The three acts split it evenly. */
  seconds?: StoryDuration;
  artIndex?: number;
  style?: StyleInput;
  styleIndex?: number;
  /** Three acts supplied by the app (current +/- cycle progression). Falls back to a seeded build. */
  segments?: StorySegment[];
  /** Brand + view-specific data insight burned over the top of the clip inside the Story safe zone. */
  overlay?: StoryOverlay;
  /** Optional prebuilt live scene for segment 0 (identical data/cutoff/seed), avoiding a rebuild. */
  firstScene?: PresetScene;
  /** Progress phase so the UI never sits at 0.0 s while audio or geometry is prepared. */
  onPhase?: (phase: StoryExportPhase) => void;
  /** Live display width, used for the mark point-scale (same convention as the PNG export). */
  viewW?: number;
  onProgress?: (fraction: number, sec: number) => void;
}

export interface StoryExportResult {
  blob: Blob;
  mime: string;
  format: StoryFormat;
  width: number;
  height: number;
  seconds: number;
  hdr?: boolean;
}

interface Reactive { level: number; bass: number; high: number; }

function toStyleInput(style: ArtStyle): StyleInput {
  return {
    accent: style.accent, ink: style.ink, glyph: style.glyph,
    waveAmp: style.waveAmp, waveSpeed: style.waveSpeed, phase: style.phase,
    texture: style.texture, index: style.phase,
  };
}

function isAmbient(kind: string): boolean {
  return kind === 'pad' || kind === 'drone' || kind === 'air';
}

function buildStoryAudio(req: StoryExportRequest, styleIndices: number[], dur: StoryDuration): AudioEvent[] {
  let tMax = -Infinity;
  for (const trip of req.trips) if (Number.isFinite(trip.t0) && trip.t0 > tMax) tMax = trip.t0;
  if (!Number.isFinite(tMax)) return [];
  const events: AudioEvent[] = [];
  const actSec = dur / STORY_SEGMENTS;
  const cutoff = Number.isFinite(req.cutoff) ? req.cutoff : tMax;
  const bed = buildReplayEvents(req.trips, req.presetId, cutoff, req.seed, {
    durationSec: dur + 1, direction: 'forward', styleIndex: styleIndices[0] ?? 0,
  });
  for (const ev of bed) if (isAmbient(ev.kind)) events.push(ev);
  for (let j = 0; j < STORY_SEGMENTS; j++) {
    const part = buildReplayEvents(req.trips, req.presetId, cutoff, req.seed, {
      durationSec: actSec, direction: 'forward', styleIndex: styleIndices[j] ?? 0,
    });
    const shift = j * actSec;
    for (const ev of part) {
      if (isAmbient(ev.kind)) continue;
      const at = ev.at + shift;
      if (at < dur - 0.01) events.push({ ...ev, at });
    }
  }
  events.sort((a, b) => a.at - b.at);
  return events;
}

interface StorySetup {
  segStyles: StyleInput[];
  segStyleIdx: number[];
  scenes: PresetScene[];
}

function buildStorySetup(req: StoryExportRequest): StorySetup {
  const count = artMetaCount(req.presetId);
  const segs: StorySegment[] = req.segments && req.segments.length >= STORY_SEGMENTS
    ? req.segments.slice(0, STORY_SEGMENTS)
    : Array.from({ length: STORY_SEGMENTS }, (_, k) => {
      const st = styleForAct(k, req.seed);
      return { artIndex: k === 0 ? (req.artIndex ?? 0) : ((req.artIndex ?? 0) + k) % count, style: toStyleInput(st), styleIndex: st.phase };
    });
  const segStyles: StyleInput[] = segs.map((seg, k) => seg.style ?? toStyleInput(styleForAct(k, req.seed)));
  const segStyleIdx: number[] = segs.map((seg, k) => seg.styleIndex ?? styleForAct(k, req.seed).phase);
  const sliceReveal = !PRESETS[req.presetId].aggregate && req.presetId !== 'receipt';
  const built = new Map<number, PresetScene>();
  if (req.firstScene) built.set(segs[0].artIndex, req.firstScene);
  const get = (artIndex: number): PresetScene => {
    let sc = built.get(artIndex);
    if (!sc) {
      sc = buildArtScene(req.presetId, artIndex, req.trips, sliceReveal ? Infinity : req.cutoff, req.seed);
      built.set(artIndex, sc);
    }
    return sc;
  };
  const scenes: PresetScene[] = segs.map((seg) => get(seg.artIndex));
  // A 15 s story has no time for a sparse wireframe alternate (a thin VINE with hardly any
  // marks leaves two thirds of the frame empty). If an act is far sparser than the richest one,
  // restage it with the richest art type and its own palette (reusing the cached scene object).
  const density = (sc: PresetScene): number =>
    (sc.points?.bright.length ?? 0) * 2 + (sc.lines?.bright.length ?? 0) + sc.hits.length * 2;
  const scores = scenes.map(density);
  const best = Math.max(...scores);
  if (req.presetId !== 'receipt' && best > 0) {
    let richest = 0;
    for (let k = 1; k < STORY_SEGMENTS; k++) if (scores[k] > scores[richest]) richest = k;
    for (let k = 0; k < STORY_SEGMENTS; k++) {
      if (scores[k] < best * 0.55) {
        scenes[k] = get(segs[richest].artIndex);
      }
    }
  }
  return { segStyles, segStyleIdx, scenes };
}

/** Shared camera/act director: a composed overview framing of each act, with gentle orbit. */
function createDirector(req: StoryExportRequest, setup: StorySetup, manual: boolean, dur: StoryDuration) {
  const { scenes, segStyles } = setup;
  const actSec = dur / STORY_SEGMENTS;
  const transitionsFired = [true, false, false];
  let activeSeg = 0;
  let prevBass = 0;
  let prevHigh = 0;
  let prevLevel = 0;
  let lastBeatAt = -1e9;
  let beat = 0;
  const aspect = STORY_W / STORY_H;
  const fitBase = req.presetId === 'receipt' ? fitZoomText(aspect) : fitZoom(aspect);
  // Frame each act by its rendered marks (not its raw bounds): project a sample of the bright
  // points onto the scene camera's view plane, take the 12-88th percentile core, and pick the
  // largest zoom that keeps that core filling the portrait frame. Sparse botanical views (a thin
  // climbing vine) zoom in; wide flowering fields zoom out; no act is left as a speck in black.
  const quant = (arr: number[], q: number): number => {
    // Non-destructive: xs/ys/zs are paired samples and must keep their original indices.
    const sorted = arr.slice().sort((a, b) => a - b);
    return sorted[Math.max(0, Math.min(sorted.length - 1, Math.round((sorted.length - 1) * q)))];
  };
  const frameInfo = (sc: PresetScene): { centre: Vec3; zoom: number } => {
    const xs: number[] = []; const ys: number[] = []; const zs: number[] = [];
    const p = sc.points?.positions;
    if (p && p.length >= 24) {
      const step = Math.max(1, Math.floor((p.length / 3) / 600));
      for (let i = 0; i < p.length; i += 3 * step) { xs.push(p[i]); ys.push(p[i + 1]); zs.push(p[i + 2]); }
    }
    if (xs.length < 8 && sc.lines?.ends) {
      const e = sc.lines.ends;
      const step = Math.max(1, Math.floor((e.length / 6) / 600));
      for (let i = 0; i + 5 < e.length; i += 6 * step) {
        xs.push((e[i] + e[i + 3]) / 2); ys.push((e[i + 1] + e[i + 4]) / 2); zs.push((e[i + 2] + e[i + 5]) / 2);
      }
    }
    if (xs.length < 4) {
      for (const h of sc.hits) {
        xs.push(h.b ? (h.a[0] + h.b[0]) / 2 : h.a[0]);
        ys.push(h.b ? (h.a[1] + h.b[1]) / 2 : h.a[1]);
        zs.push(h.b ? (h.a[2] + h.b[2]) / 2 : h.a[2]);
      }
    }
    if (xs.length === 0) return { centre: centre(sc.bounds), zoom: fitBase * 2.55 };
    const cx = quant(xs, 0.5); const cy = quant(ys, 0.5); const cz = quant(zs, 0.5);
    if (req.presetId === 'receipt') return { centre: [cx, cy, cz], zoom: fitBase * 0.86 };
    // Camera basis from the scene's own default az/pol.
    const az = sc.camera.azimuthDeg * Math.PI / 180;
    const pol = sc.camera.polarDeg * Math.PI / 180;
    const dir: Vec3 = [Math.sin(pol) * Math.sin(az), Math.cos(pol), Math.sin(pol) * Math.cos(az)];
    const fwd: Vec3 = [-dir[0], -dir[1], -dir[2]];
    // right = normalize(cross(fwd, up(0,1,0)))
    let rx = fwd[2] * 1 - fwd[1] * 0; let ry = fwd[0] * 0 - fwd[2] * 0; let rz = fwd[1] * 0 - fwd[0] * 1;
    // cross((fx,fy,fz),(0,1,0)) = (fz*1 - fy*0, fx*0 - fz*0, fy*0 - fx*1) = (fz, 0, -fx)
    rx = fwd[2]; ry = 0; rz = -fwd[0];
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; rz /= rl;
    // up = cross(right, fwd)
    const ux = ry * fwd[2] - rz * fwd[1];
    const uy = rz * fwd[0] - rx * fwd[2];
    const uz = rx * fwd[1] - ry * fwd[0];
    const us: number[] = []; const vs: number[] = [];
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - cx; const dy = ys[i] - cy; const dz = zs[i] - cz;
      us.push(dx * rx + dy * ry + dz * rz);
      vs.push(dx * ux + dy * uy + dz * uz);
    }
    const coreW = Math.max(0.05, quant(us, 0.8) - quant(us, 0.2));
    const coreH = Math.max(0.05, quant(vs, 0.8) - quant(vs, 0.2));
    const d = radius(sc.bounds) * clamp(sc.camera.distanceMul, 0.35, 4);
    const tanHalf = Math.tan(21 * Math.PI / 180);
    const zW = (2 * d * tanHalf * aspect) / (coreW / 0.78);
    const zH = (2 * d * tanHalf) / (coreH / 0.6);
    const z = Math.min(zW, zH);
    const zoom = clamp(z, fitBase * 1.5, fitBase * 6.2);
    return { centre: [cx, cy, cz], zoom };
  };
  const frames = scenes.map((sc) => frameInfo(sc));
  const centres: Vec3[] = frames.map((f) => f.centre);
  const zooms: number[] = frames.map((f) => f.zoom);
  const crossHalf = STORY_CROSS_MS / 2000 + 0.15;

  const apply = (engine: FieldRenderer, sec: number, dt: number, levels: Reactive): void => {
    const segNow = Math.min(STORY_SEGMENTS - 1, Math.floor(Math.max(0, sec) / actSec));
    for (let j = 1; j < STORY_SEGMENTS; j++) {
      if (!transitionsFired[j] && sec >= j * actSec - STORY_CROSS_PRE) {
        transitionsFired[j] = true;
        if (manual) engine.transitionTo(scenes[j], segStyles[j], STORY_CROSS_MS, (j * actSec - STORY_CROSS_PRE) * 1000);
        else engine.transitionTo(scenes[j], segStyles[j], STORY_CROSS_MS);
      }
    }
    activeSeg = segNow;
    const sdt = Math.max(0.001, dt);
    const flux = Math.max(0, (levels.bass - prevBass) * 1.6 + (levels.high - prevHigh) * 0.9 + (levels.level - prevLevel));
    prevBass = levels.bass; prevHigh = levels.high; prevLevel = levels.level;
    beat *= Math.exp(-sdt / 0.235);
    if (beat < 0.004) beat = 0;
    if (flux > 0.055 && sec - lastBeatAt > 0.17) {
      lastBeatAt = sec;
      beat = Math.min(1, Math.max(beat, 0.5 + flux * 1.8));
    }
    engine.setMotionTime(sec);
    engine.setAudioReactive(levels.level, levels.bass, levels.high, beat);

    // Centre of the active act, eased between acts across the cross-dissolve window.
    const c = centres[activeSeg];
    let cx = c[0]; let cy = c[1]; let cz = c[2];
    let zoomNow = zooms[activeSeg];
    for (let k = 1; k < STORY_SEGMENTS; k++) {
      const boundary = k * actSec;
      if (sec > boundary - crossHalf && sec < boundary + crossHalf) {
        const u = Math.min(1, Math.max(0, (sec - (boundary - crossHalf)) / (2 * crossHalf)));
        const e = u * u * (3 - 2 * u);
        const a = centres[k - 1]; const b = centres[k];
        cx = a[0] + (b[0] - a[0]) * e;
        cy = a[1] + (b[1] - a[1]) * e;
        cz = a[2] + (b[2] - a[2]) * e;
        zoomNow = zooms[k - 1] + (zooms[k] - zooms[k - 1]) * e;
      }
    }
    const bnd = scenes[activeSeg].bounds;
    const rad = Math.max(0.4, 0.5 * Math.hypot(bnd.max[0] - bnd.min[0], bnd.max[1] - bnd.min[1], bnd.max[2] - bnd.min[2]));
    const t = sec + activeSeg * 2.1;
    const target: Vec3 = [
      cx + rad * 0.045 * Math.sin(t * 0.34),
      cy + rad * 0.025 * Math.sin(t * 0.23 + 1.1),
      cz + rad * 0.04 * Math.cos(t * 0.29 + 0.5),
    ];
    // Gentle deliberate orbit around the composition, never a random close-up flight.
    const az = 13 * Math.sin(sec * 0.33 + activeSeg * 0.9) + 3 * Math.sin(sec * 0.7 + 1.3);
    const pol = 3.2 * Math.sin(sec * 0.27 + activeSeg * 0.7);
    const distMul = 1 + 0.035 * Math.sin(sec * 0.31 + activeSeg);
    engine.setAutoCamera({ az, pol, distMul, target, mix: 1, zoomTarget: Math.max(0.2, zoomNow) });
    if (manual) engine.advanceTransitionAt(sec * 1000);
  };
  return { apply };
}

/** Render the score with OfflineAudioContext and analyse per-frame reactive levels (30 fps). */
async function renderStoryAudio(req: StoryExportRequest, segStyleIdx: number[], dur: StoryDuration): Promise<{ buffer: AudioBuffer; env: Reactive[] } | null> {
  try {
    const OC = (window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext
      ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!OC) return null;
    const sr = 48000;
    const oc = new OC(2, Math.ceil(sr * dur), sr);
    const master = oc.createGain();
    master.gain.value = 0.8;
    let out: AudioNode = master;
    try {
      const comp = oc.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4;
      comp.attack.value = 0.003; comp.release.value = 0.25;
      master.connect(comp);
      out = comp;
    } catch { /* compressor optional */ }
    out.connect(oc.destination);
    const events = buildStoryAudio(req, segStyleIdx, dur);
    const noise = createNoiseBuffer(oc as unknown as BaseAudioContext, noiseSeed(req.seed));
    for (const ev of events) {
      if (!(ev.at >= 0) || ev.at >= dur) continue;
      try { playVoice(oc as unknown as AudioContext, master, ev.kind, ev, noise, ev.at); } catch { /* skip bad voice */ }
    }
    try {
      const g = master.gain;
      g.setValueAtTime(0.0001, 0);
      g.linearRampToValueAtTime(0.8, 0.35);
      g.setValueAtTime(0.8, Math.max(0.35, dur - STORY_FADE_OUT));
      g.linearRampToValueAtTime(0.0001, dur);
    } catch { /* ignore */ }
    const buffer = await oc.startRendering();
    const L = buffer.getChannelData(0);
    const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
    const per = Math.max(1, Math.floor(sr / STORY_FPS));
    const frames = dur * STORY_FPS;
    const env: Reactive[] = [];
    const lpA = 1 - Math.exp((-2 * Math.PI * 160) / sr);
    let lp = 0;
    let sLevel = 0; let sBass = 0; let sHigh = 0;
    const fdt = 1 / STORY_FPS;
    const kL = 1 - Math.exp(-fdt / 0.10);
    const kB = 1 - Math.exp(-fdt / 0.20);
    const kH = 1 - Math.exp(-fdt / 0.12);
    for (let f = 0; f < frames; f++) {
      const start = f * per;
      let sq = 0; let bq = 0; let hq = 0;
      for (let j = 0; j < per; j++) {
        const idx = start + j;
        const x = idx < L.length ? (L[idx] + (idx < R.length ? R[idx] : L[idx])) * 0.5 : 0;
        lp += lpA * (x - lp);
        const hi = x - lp;
        sq += x * x; bq += lp * lp; hq += hi * hi;
      }
      const rms = Math.sqrt(sq / per);
      // Heavy one-pole smoothing mirrors the live AnalyserNode/readReactive behaviour.
      sLevel += (clamp(rms * 2.6, 0, 1) - sLevel) * kL;
      sBass += (clamp(Math.sqrt(bq / per) * 3.6, 0, 1) - sBass) * kB;
      sHigh += (clamp(Math.sqrt(hq / per) * 2.0, 0, 1) - sHigh) * kH;
      env.push({ level: sLevel, bass: sBass, high: sHigh });
    }
    return { buffer, env };
  } catch { return null; }
}

/** Make sure the bundled display fonts are ready before painting the text overlay. */
async function ensureStoryFonts(): Promise<void> {
  try {
    const fonts = (document as unknown as { fonts?: { ready?: Promise<unknown>; load?: (f: string) => Promise<unknown> } }).fonts;
    if (!fonts) return;
    if (typeof fonts.load === 'function') {
      await Promise.all([
        fonts.load('600 32px "JetBrains Mono"'),
        fonts.load('400 20px "JetBrains Mono"'),
        fonts.load('400 22px "JetBrains Mono"'),
        fonts.load('italic 400 124px "Instrument Serif"'),
        fonts.load('400 124px "Instrument Serif"'),
      ]);
    }
    if (fonts.ready) await fonts.ready;
  } catch { /* fall back to system fonts */ }
}

function tracked(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number): void {
  let cx = x;
  for (const ch of text) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + spacing;
  }
}

/**
 * Pre-render the static text + scrim layer (1080x1920, transparent outside the top band).
 * Brand and the view-specific insight sit inside the Instagram safe zone (60 px sides, 250 px top);
 * there is no view title or byline, and nothing is drawn under IG's top 250 px / bottom 340 px UI.
 */
function buildStoryOverlay(overlay: StoryOverlay): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = STORY_W; c.height = STORY_H;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const S = STORY_SAFE;
  // Art stays full-bleed; only the top band gets a scrim behind the brand and insight.
  const top = ctx.createLinearGradient(0, 0, 0, S.y + 200);
  top.addColorStop(0, 'rgba(5,5,6,0.64)');
  top.addColorStop(0.5, 'rgba(5,5,6,0.34)');
  top.addColorStop(1, 'rgba(5,5,6,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, STORY_W, S.y + 200);

  const ink = '#ECEAE4';
  const acid = '#C8FF1E';
  const padX = S.x + 36;
  ctx.textBaseline = 'alphabetic';
  // Small acid mark + wordmark (inside safe zone: below the top 250 px IG UI).
  ctx.fillStyle = acid;
  ctx.fillRect(padX, S.y + 58, 12, 12);
  ctx.fillStyle = ink;
  ctx.font = '600 32px "JetBrains Mono", monospace';
  tracked(ctx, overlay.brand, padX + 28, S.y + 74, 9);
  // View-specific insight from the visitor's own data (largest text, carries the clip).
  // Shrink to fit the safe width for long city names or small screens of data.
  if (overlay.data) {
    ctx.fillStyle = ink;
    const maxW = STORY_W - padX * 2;
    let fontPx = 25;
    let spacing = 1.4;
    const widthAt = (px: number, sp: number): number => {
      ctx.font = `500 ${px}px "JetBrains Mono", monospace`;
      let w = 0;
      for (const ch of overlay.data) w += ctx.measureText(ch).width + sp;
      return w;
    };
    while (fontPx > 16 && widthAt(fontPx, spacing) > maxW) {
      fontPx -= 1;
      spacing = Math.max(0.6, spacing - 0.08);
    }
    ctx.font = `500 ${fontPx}px "JetBrains Mono", monospace`;
    tracked(ctx, overlay.data, padX, S.y + 142, spacing);
  }
  return c;
}

const ZERO_REACTIVE: Reactive = { level: 0, bass: 0, high: 0 };

/** Offline deterministic WebCodecs path: exact 15 s, 450 frames, HEVC preferred / H.264 fallback. */
async function exportOffline(req: StoryExportRequest, fmtP: Promise<StoryWebCodecFormat | null>, setup: StorySetup): Promise<StoryExportResult> {
  const dur = clampStoryDuration(req.seconds);
  const W = STORY_W; const H = STORY_H;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = `position:fixed;left:-10000px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  document.body.append(canvas);
  // Fixed story-scale marks: 2.35x makes points read at 1080px regardless of the live viewport.
  const pointScale = 2.35;
  const engine = new FieldRenderer(canvas, { preserveDrawingBuffer: true, pixelRatio: 1, pointScale, manual: true });
  engine.setAudioCameraReactive(false);
  await ensureStoryFonts();
  engine.setStoryOverlay(req.overlay ? buildStoryOverlay(req.overlay) : null);
  let venc: VideoEncoder | null = null;
  let aenc: AudioEncoder | null = null;
  try {
    engine.setScene(setup.scenes[0]);
    engine.setParallaxMode(null);
    engine.setStyle(setup.segStyles[0]);
    engine.setCutoff(req.cutoff);
    engine.setCamera(clampCam({
      az: setup.scenes[0].camera.azimuthDeg,
      pol: setup.scenes[0].camera.polarDeg,
      dist: setup.scenes[0].camera.distanceMul,
    }));

    // Kick off the offline audio render immediately; it runs on the audio thread while the
    // first-use hardware encoder probe (HEVC can take 10+ s) finishes in parallel.
    req.onPhase?.('audio');
    const audioP = renderStoryAudio(req, setup.segStyleIdx, dur);
    const fmt = await fmtP;
    if (!fmt) throw new Error('story video: no WebCodecs encoder');
    const audio = await audioP;
    req.onPhase?.('frames');
    let audioOn = false;
    if (audio && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
      try {
        const sup = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: audio.buffer.sampleRate, numberOfChannels: 2, bitrate: 192_000 });
        audioOn = sup.supported === true;
      } catch { audioOn = false; }
    }

    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: fmt.muxCodec, width: W, height: H, frameRate: STORY_FPS },
      ...(audioOn ? { audio: { codec: 'aac' as const, numberOfChannels: 2, sampleRate: audio ? audio.buffer.sampleRate : 48000 } } : {}),
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    let encError: Error | null = null;
    const failEnc = (e: unknown): void => { if (!encError) encError = e instanceof Error ? e : new Error(String(e)); };
    venc = new VideoEncoder({
      output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (e) { failEnc(e); } },
      error: (e) => failEnc(e),
    });
    venc.configure({ codec: fmt.encoderCodec, width: W, height: H, bitrate: STORY_BITRATE, framerate: STORY_FPS });

    const director = createDirector(req, setup, true, dur);
    const total = dur * STORY_FPS;
    const frameDurUs = Math.round(1e6 / STORY_FPS);
    const checkErr = (): void => { if (encError) throw encError; };
    for (let i = 0; i < total; i++) {
      const sec = i / STORY_FPS;
      director.apply(engine, sec, 1 / STORY_FPS, audio ? (audio.env[i] ?? ZERO_REACTIVE) : ZERO_REACTIVE);
      engine.setStoryFade(storyFadeAlpha(sec, dur));
      engine.renderFrame();
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / STORY_FPS), duration: frameDurUs });
      venc.encode(frame, { keyFrame: i % 60 === 0 });
      frame.close();
      checkErr();
      let guard = 0;
      while (venc.encodeQueueSize > 6 && guard++ < 2000) {
        await new Promise<void>((r) => window.setTimeout(r, 0));
        checkErr();
      }
      req.onProgress?.((i + 1) / total, sec + 1 / STORY_FPS);
      // Yield every few frames so the sheet progress repaints and the page stays responsive.
      if (i % 4 === 3) await new Promise<void>((r) => window.setTimeout(r, 0));
    }
    await venc.flush();
    checkErr();
    req.onPhase?.('finishing');
    venc.close(); venc = null;

    if (audioOn && audio) {
      aenc = new AudioEncoder({
        output: (chunk, meta) => { try { muxer.addAudioChunk(chunk, meta); } catch (e) { failEnc(e); } },
        error: (e) => failEnc(e),
      });
      aenc.configure({ codec: 'mp4a.40.2', sampleRate: audio.buffer.sampleRate, numberOfChannels: 2, bitrate: 192_000 });
      const ch0 = audio.buffer.getChannelData(0);
      const ch1 = audio.buffer.numberOfChannels > 1 ? audio.buffer.getChannelData(1) : ch0;
      const totalSamples = audio.buffer.length;
      const sr = audio.buffer.sampleRate;
      const block = 1024;
      for (let off = 0; off < totalSamples; off += block) {
        const n = Math.min(block, totalSamples - off);
        const planar = new Float32Array(n * 2);
        planar.set(ch0.subarray(off, off + n), 0);
        planar.set(ch1.subarray(off, off + n), n);
        const ad = new AudioData({
          format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2,
          timestamp: Math.round((off / sr) * 1e6), data: planar,
        });
        aenc.encode(ad);
        ad.close();
        checkErr();
      }
      await aenc.flush();
      checkErr();
      aenc.close(); aenc = null;
    }
    muxer.finalize();
    const buffer = zeroMp4CreationTimes(muxer.target.buffer as ArrayBuffer);
    const blob = new Blob([buffer], { type: 'video/mp4' });
    if (blob.size < 1024) throw new Error('story video: empty offline recording');
    const format: StoryFormat = { mime: 'video/mp4', ext: 'mp4', codec: fmt.codec, hevc: fmt.hevc, method: 'webcodecs' };
    return { blob, mime: 'video/mp4', format, width: W, height: H, seconds: dur };
  } finally {
    try { venc?.close(); } catch { /* ignore */ }
    try { aenc?.close(); } catch { /* ignore */ }
    canvas.remove();
    canvas.width = 0; canvas.height = 0;
    engine.dispose(true);
  }
}

/**
 * mp4-muxer stamps the wall clock into mvhd/tkhd/mdhd creation and modification times. A shared
 * artwork clip should not leak its exact export time, so zero those fields in the final buffer
 * (version 0: two uint32; version 1: two uint64), leaving every other byte intact.
 */
export function zeroMp4CreationTimes(buffer: ArrayBuffer): ArrayBuffer {
  const view = new DataView(buffer);
  const fourcc = (off: number): string =>
    String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3));
  const zero = (off: number, len: number): void => {
    for (let i = 0; i < len; i++) view.setUint8(off + i, 0);
  };
  const walk = (start: number, end: number, depth: number): void => {
    if (depth > 6) return;
    let p = start;
    while (p + 8 <= end) {
      let size = view.getUint32(p);
      const type = fourcc(p + 4);
      let header = 8;
      if (size === 1) {
        if (p + 16 > end) return;
        const hi = view.getUint32(p + 8);
        const lo = view.getUint32(p + 12);
        size = hi * 4294967296 + lo;
        header = 16;
      } else if (size === 0) {
        size = end - p;
      }
      if (size < header || p + size > end || !Number.isFinite(size)) return;
      const payload = p + header;
      if (type === 'moov' || type === 'trak' || type === 'mdia') {
        walk(payload, p + size, depth + 1);
      } else if (type === 'mvhd' || type === 'tkhd' || type === 'mdhd') {
        if (payload + 4 <= p + size) {
          const version = view.getUint8(payload);
          if (version === 1 && payload + 20 <= p + size) {
            zero(payload + 4, 8);
            zero(payload + 12, 8);
          } else if (payload + 12 <= p + size) {
            zero(payload + 4, 4);
            zero(payload + 8, 4);
          }
        }
      }
      p += size;
    }
  };
  walk(0, buffer.byteLength, 0);
  return buffer;
}

/** MediaRecorder fallback: realtime capture, HEVC MP4 -> H.264 MP4 -> WebM by capability. */
async function exportRealtime(req: StoryExportRequest, captureAudio: AudioEngine, audioReady: Promise<boolean> | null, setup: StorySetup): Promise<StoryExportResult> {
  const dur = clampStoryDuration(req.seconds);
  const format = pickStoryFormat();
  if (!format) throw new Error('story video: MediaRecorder MP4/WebM recording is not supported');
  const W = STORY_W; const H = STORY_H;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = `position:fixed;left:-10000px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  document.body.append(canvas);
  // Fixed story-scale marks: 2.35x makes points read at 1080px regardless of the live viewport.
  const pointScale = 2.35;
  const engine = new FieldRenderer(canvas, { preserveDrawingBuffer: true, pixelRatio: 1, pointScale });
  engine.setAudioCameraReactive(false);
  await ensureStoryFonts();
  engine.setStoryOverlay(req.overlay ? buildStoryOverlay(req.overlay) : null);
  let rec: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let raf = 0;
  let hardStop = 0;
  let audioOk = false;
  try {
    engine.setScene(setup.scenes[0]);
    engine.setParallaxMode(null);
    engine.setStyle(setup.segStyles[0]);
    engine.setCutoff(req.cutoff);
    engine.setCamera(clampCam({
      az: setup.scenes[0].camera.azimuthDeg,
      pol: setup.scenes[0].camera.polarDeg,
      dist: setup.scenes[0].camera.distanceMul,
    }));
    if (audioReady) {
      try {
        audioOk = await Promise.race([
          audioReady,
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500)),
        ]);
      } catch { audioOk = false; }
    }
    const audioStream = audioOk ? captureAudio.getCaptureStream() : null;
    stream = canvas.captureStream(STORY_FPS);
    if (audioStream) for (const track of audioStream.getAudioTracks()) stream.addTrack(track);
    const chunks: Blob[] = [];
    try {
      rec = new MediaRecorder(stream, { mimeType: format.mime, videoBitsPerSecond: STORY_BITRATE, audioBitsPerSecond: 192_000 });
    } catch {
      rec = new MediaRecorder(stream, { mimeType: format.mime });
    }
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };

    const director = createDirector(req, setup, false, dur);
    let lastSec = 0;
    let faded = false;
    const applyAt = (sec: number, dt: number): void => {
      const levels = audioOk ? captureAudio.readReactive(Math.max(0.001, dt)) : ZERO_REACTIVE;
      director.apply(engine, sec, dt, levels);
      engine.setStoryFade(storyFadeAlpha(sec, dur));
      engine.renderFrame();
    };
    req.onPhase?.('recording');
    applyAt(0, 1 / STORY_FPS);
    rec.start(250);
    if (audioOk) {
      try {
        captureAudio.setPreset(req.presetId);
        captureAudio.startReplay(buildStoryAudio(req, setup.segStyleIdx, dur), (dur + 1) * 1000, 0);
      } catch { audioOk = false; }
    }
    await new Promise<void>((resolve, reject) => {
      if (!rec) { reject(new Error('story video: no recorder')); return; }
      let settled = false;
      let stopping = false;
      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(hardStop);
        if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { /* ignore */ } }
        reject(err);
      };
      const finish = (): void => {
        if (settled || stopping) return;
        stopping = true;
        window.clearTimeout(hardStop);
        if (rec && rec.state !== 'inactive') {
          try { rec.stop(); } catch { fail(new Error('story video: recorder stop failed')); }
        } else if (!settled) { settled = true; resolve(); }
      };
      rec.onerror = () => fail(new Error('story video: recorder error'));
      rec.onstop = () => { if (settled) return; settled = true; window.clearTimeout(hardStop); resolve(); };
      let t0 = 0; let started = false;
      hardStop = window.setTimeout(() => fail(new Error('story video: recording timed out')), (dur + 12) * 1000);
      const loop = (): void => {
        if (settled || stopping) return;
        const now = performance.now();
        if (!started) { started = true; t0 = now; }
        const elapsed = (now - t0) / 1000;
        const sec = Math.min(dur, elapsed);
        const dt = Math.max(0.001, Math.min(0.25, sec - lastSec));
        lastSec = sec;
        try { applyAt(sec, dt); } catch { /* best effort */ }
        req.onProgress?.(sec / dur, sec);
        if (audioOk && !faded && sec >= dur - STORY_FADE_OUT) { faded = true; captureAudio.fadeOut(STORY_FADE_OUT); }
        if (elapsed >= dur) { finish(); return; }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    });
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { /* ignore */ } }
    req.onPhase?.('finishing');
    await new Promise<void>((r) => window.setTimeout(r, 60));
    let blob = new Blob(chunks, { type: format.mime.split(';')[0] });
    if (blob.size < 1024) throw new Error('story video: empty recording');
    if (/mp4/i.test(format.mime)) {
      try {
        const bytes = await blob.arrayBuffer();
        blob = new Blob([zeroMp4CreationTimes(bytes)], { type: 'video/mp4' });
      } catch { /* keep the original recording if the box scan fails */ }
    }
    return { blob, mime: format.mime, format: { ...format, method: 'mediarecorder' }, width: W, height: H, seconds: dur };
  } finally {
    cancelAnimationFrame(raf);
    window.clearTimeout(hardStop);
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { /* ignore */ } }
    if (stream) for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
    canvas.remove();
    canvas.width = 0; canvas.height = 0;
    engine.dispose(true);
  }
}

/**
 * True only when this browser has the full HDR10 export path: WebGL2 float render targets with
 * blending, a real HEVC Main10 encoder that accepts a 1080x1920 I420P10 frame, and AAC audio
 * encoding. Anything less hides the HDR row and keeps the SDR path as the automatic fallback.
 */
export async function hdrVideoReady(): Promise<boolean> {
  try {
    if (typeof document === 'undefined' || typeof VideoEncoder === 'undefined'
      || typeof VideoFrame === 'undefined' || typeof AudioEncoder === 'undefined') return false;
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return false;
    const floatOk = !!gl.getExtension('EXT_color_buffer_float') && !!gl.getExtension('EXT_float_blend');
    try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* best effort */ }
    if (!floatOk) return false;
    const fmt = await detectHdrEncoder();
    if (!fmt) return false;
    const aac = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192_000,
    });
    if (aac.supported !== true) return false;
    const W = STORY_W, H = STORY_H;
    const samples = new Uint16Array(W * H + 2 * (W / 2) * (H / 2));
    samples.fill(64, 0, W * H);
    samples.fill(512, W * H);
    let produced = false;
    const enc = new VideoEncoder({
      output: () => { produced = true; },
      error: () => { produced = false; },
    });
    try {
      enc.configure({ codec: fmt.codec, width: W, height: H, bitrate: 2_000_000, framerate: 30 });
      const vf = new VideoFrame(new Uint8Array(samples.buffer), {
        format: 'I420P10' as VideoPixelFormat, codedWidth: W, codedHeight: H, timestamp: 0,
        colorSpace: { primaries: 'bt2020', transfer: 'pq', matrix: 'bt2020-ncl', fullRange: false } as unknown as VideoColorSpaceInit,
      });
      enc.encode(vf, { keyFrame: true });
      vf.close();
      await enc.flush();
    } finally {
      try { enc.close(); } catch { /* ignore */ }
    }
    return produced;
  } catch {
    return false;
  }
}

const HDR_BITRATE = 12_000_000;

/**
 * Native HDR10 story export (HEVC Main10, Rec.2020 / PQ, BT.2020 primaries). Renders each frame
 * through the renderer's float HDR master path, packs to 10-bit I420, encodes with WebCodecs,
 * and injects HDR10 metadata boxes into the MP4. Callers fall back to `exportStoryVideo` (SDR)
 * when this rejects (unsupported WebGL float targets, Main10 encoder, or audio encoder).
 */
export async function exportHdrStoryVideo(req: StoryExportRequest): Promise<StoryExportResult> {
  req.onPhase?.('preparing');
  const fmt = await detectHdrEncoder();
  if (!fmt) throw new Error('HDR export: HEVC Main10 encoder unavailable');
  const dur = clampStoryDuration(req.seconds);
  const setup = buildStorySetup(req);
  const W = STORY_W, H = STORY_H;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = `position:fixed;left:-10000px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  document.body.append(canvas);
  const engine = new FieldRenderer(canvas, { preserveDrawingBuffer: false, pixelRatio: 1, pointScale: 2.35, manual: true });
  engine.setAudioCameraReactive(false);
  let venc: VideoEncoder | null = null;
  let aenc: AudioEncoder | null = null;
  try {
    await ensureStoryFonts();
    engine.setStoryOverlay(req.overlay ? buildStoryOverlay(req.overlay) : null);
    engine.setScene(setup.scenes[0]);
    engine.setParallaxMode(null);
    engine.setStyle(setup.segStyles[0]);
    engine.setCutoff(req.cutoff);
    engine.setCamera(clampCam({
      az: setup.scenes[0].camera.azimuthDeg,
      pol: setup.scenes[0].camera.polarDeg,
      dist: setup.scenes[0].camera.distanceMul,
    }));
    if (!engine.supportsHdr()) throw new Error('HDR export: float render target unavailable');

    req.onPhase?.('audio');
    const audioP = renderStoryAudio(req, setup.segStyleIdx, dur);
    const audio = await audioP;
    let audioOn = false;
    if (audio && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
      try {
        const sup = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2', sampleRate: audio.buffer.sampleRate, numberOfChannels: 2, bitrate: 192_000,
        });
        audioOn = sup.supported === true;
      } catch { audioOn = false; }
    }
    if (!audio || !audioOn) throw new Error('HDR export: AAC audio encoder unavailable');

    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: 'hevc', width: W, height: H, frameRate: STORY_FPS },
      audio: { codec: 'aac' as const, numberOfChannels: 2, sampleRate: audio.buffer.sampleRate },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    let encError: Error | null = null;
    const failEnc = (e: unknown): void => { if (!encError) encError = e instanceof Error ? e : new Error(String(e)); };
    venc = new VideoEncoder({
      output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (e) { failEnc(e); } },
      error: (e) => failEnc(e),
    });
    venc.configure({ codec: fmt.codec, width: W, height: H, bitrate: HDR_BITRATE, framerate: STORY_FPS });
    const director = createDirector(req, setup, true, dur);
    const total = dur * STORY_FPS;
    const frameDurUs = Math.round(1e6 / STORY_FPS);
    const checkErr = (): void => { if (encError) throw encError; };
    req.onPhase?.('frames');
    let yuvBuf: Uint16Array | undefined;
    let maxCll = 0;
    let maxFall = 0;
    for (let i = 0; i < total; i++) {
      const sec = i / STORY_FPS;
      director.apply(engine, sec, 1 / STORY_FPS, audio.env[i] ?? ZERO_REACTIVE);
      engine.setStoryFade(storyFadeAlpha(sec, dur));
      const hdr = engine.renderHdrFrame();
      if (!hdr) throw new Error('HDR export: render target failed');
      const packed = packHdrPqToYuv420p10(hdr.pixels, hdr.width, hdr.height, yuvBuf);
      yuvBuf = packed.yuv;
      if (packed.maxNits > maxCll) maxCll = packed.maxNits;
      if (packed.avgNits > maxFall) maxFall = packed.avgNits;
      const frame = new VideoFrame(new Uint8Array(packed.yuv.buffer, packed.yuv.byteOffset, packed.yuv.byteLength), {
        format: 'I420P10' as VideoPixelFormat, codedWidth: W, codedHeight: H,
        timestamp: Math.round((i * 1e6) / STORY_FPS), duration: frameDurUs,
        colorSpace: { primaries: 'bt2020', transfer: 'pq', matrix: 'bt2020-ncl', fullRange: false } as unknown as VideoColorSpaceInit,
      });
      venc.encode(frame, { keyFrame: i % 60 === 0 });
      frame.close();
      checkErr();
      let guard = 0;
      while (venc.encodeQueueSize > 6 && guard++ < 4000) {
        await new Promise<void>((r) => window.setTimeout(r, 0));
        checkErr();
      }
      if (guard >= 4000) throw new Error('HDR export: video encoder stalled');
      req.onProgress?.((i + 1) / total, sec + 1 / STORY_FPS);
      await new Promise<void>((r) => window.setTimeout(r, 0));
    }
    await venc.flush();
    checkErr();
    req.onPhase?.('finishing');
    venc.close(); venc = null;

    aenc = new AudioEncoder({
      output: (chunk, meta) => { try { muxer.addAudioChunk(chunk, meta); } catch (e) { failEnc(e); } },
      error: (e) => failEnc(e),
    });
    aenc.configure({ codec: 'mp4a.40.2', sampleRate: audio.buffer.sampleRate, numberOfChannels: 2, bitrate: 192_000 });
    {
      const ch0 = audio.buffer.getChannelData(0);
      const ch1 = audio.buffer.numberOfChannels > 1 ? audio.buffer.getChannelData(1) : ch0;
      const totalSamples = audio.buffer.length;
      const sr = audio.buffer.sampleRate;
      const block = 1024;
      for (let off = 0; off < totalSamples; off += block) {
        const n = Math.min(block, totalSamples - off);
        const planar = new Float32Array(n * 2);
        planar.set(ch0.subarray(off, off + n), 0);
        planar.set(ch1.subarray(off, off + n), n);
        const ad = new AudioData({
          format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2,
          timestamp: Math.round((off / sr) * 1e6), data: planar,
        });
        aenc.encode(ad);
        ad.close();
        checkErr();
      }
      await aenc.flush();
      checkErr();
      aenc.close(); aenc = null;
    }
    muxer.finalize();
    const meta = {
      maxCll: Math.max(1, Math.min(65535, Math.round(maxCll))),
      maxFall: Math.max(1, Math.min(65535, Math.round(maxFall))),
    };
    const patched = patchHdr10Mp4(muxer.target.buffer as ArrayBuffer, meta);
    const buffer = zeroMp4CreationTimes(patched);
    const blob = new Blob([buffer], { type: 'video/mp4' });
    if (blob.size < 1024) throw new Error('HDR export: empty recording');
    const format: StoryFormat = { mime: 'video/mp4', ext: 'mp4', codec: 'HEVC', hevc: true, method: 'webcodecs', hdr: true };
    return { blob, mime: 'video/mp4', format, width: W, height: H, seconds: dur, hdr: true };
  } finally {
    try { venc?.close(); } catch { /* ignore */ }
    try { aenc?.close(); } catch { /* ignore */ }
    canvas.remove();
    canvas.width = 0; canvas.height = 0;
    engine.dispose(true);
  }
}

/**
 * Export the 10/15/20 s story clip. Prefers offline WebCodecs (exact length; H.264 then HEVC), falls
 * back to realtime MediaRecorder (HEVC -> H.264 MP4 -> WebM) when WebCodecs/muxing is unavailable.
 * Audio capture for the fallback is created synchronously inside the caller's click gesture.
 */
export async function exportStoryVideo(req: StoryExportRequest): Promise<StoryExportResult> {
  // Always open the capture-only AudioContext synchronously before any await so a later fallback
  // to MediaRecorder still has a live context created inside the caller's click activation.
  // The offline WebCodecs path ignores it and disposes it in finally; actions.ts preloads this
  // module when the More sheet opens so exportStoryVideo starts in the tap's task.
  const canTryOffline = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const capture: { audio: AudioEngine | null; ready: Promise<boolean> | null } = { audio: null, ready: null };
  const openCapture = (): void => {
    if (capture.audio) return;
    const engine = new AudioEngine(req.seed, undefined, { captureOnly: true });
    capture.audio = engine;
    try { capture.ready = engine.enable(); } catch { capture.ready = null; }
  };
  openCapture();
  try {
    req.onPhase?.('preparing');
    const setup = buildStorySetup(req);
    if (canTryOffline) {
      const fmtP = pickWebCodecFormat();
      try {
        return await exportOffline(req, fmtP, setup);
      } catch { /* fall through to MediaRecorder */ }
    }
    req.onPhase?.('preparing');
    return await exportRealtime(req, capture.audio!, capture.ready, setup);
  } finally {
    try { capture.audio?.dispose(); } catch { /* ignore */ }
  }
}

/** Story download: `tripfield-<preset>-story-9x16-<seconds>s-<codec>.<mp4|webm>` via anchor + object URL. */
export function downloadStoryVideo(blob: Blob, presetId: string, format?: StoryFormat, seconds = STORY_SEC): void {
  const ext = format?.ext ?? (blob.type.includes('webm') ? 'webm' : 'mp4');
  const tag = format ? format.codec.toLowerCase().replace(/[^a-z0-9]/g, '') : 'video';
  const durTag = `${clampStoryDuration(seconds)}s${format?.hdr ? '-hdr10' : ''}`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tripfield-${presetId}-story-9x16-${durTag}-${tag}.${ext}`;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
