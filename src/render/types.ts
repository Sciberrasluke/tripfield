/**
 * Preset contract (plan B.10): every view in src/render/presets/*.ts is a pure builder returning
 * a PresetScene (points/lines/text/bounds/camera/aggregate/hits); PresetDef carries legend/readout/voice. Keep this contract stable; presets must
 * not import three/DOM. Change a view's art in its preset file (docs/ART_GUIDE.md §B).
 */
import type { Trip } from '../data/types';
import type { WorldId, WorldParams } from './worlds/types';

export type PresetId = 'roads' | 'city' | 'compass' | 'clock' | 'odo' | 'receipt';
export type Vec3 = [number, number, number];

export interface PointBucket { positions: Float32Array; bright: Float32Array; accent: Float32Array; times: Float32Array; } // n = bright.length; positions 3n
export interface LineBucket  { ends: Float32Array; bright: Float32Array; accent: Float32Array; times: Float32Array; }      // m = bright.length; ends 6m = [ax,ay,az,bx,by,bz]
export interface TextBucket  { lines: string[]; }

/** B.10 hit record: world endpoints of the mark + reveal threshold + optional readout links. */
export interface Hit {
  key: number;
  t: number;
  a: Vec3;
  b?: Vec3;
  tripIndex?: number;
  text?: string;
  /** RECEIPT printed row rectangle in world coordinates (y0 is the top edge). */
  row?: { x0: number; x1: number; y0: number; y1: number };
  /** COMPASS ray: the origin is shared, so tip distance breaks ties instead of the origin. */
  ray?: boolean;
}

/** 3D billboard glyphs: one quad (6 vertices) per glyph, batched into a single draw call. */
export interface GlyphBucket {
  /** Quad centres, 6 duplicated vertices per glyph. */
  centers: Float32Array;
  /** Corner offsets (-1..1) per vertex. */
  corners: Float32Array;
  /** World-space glyph height per vertex. */
  sizes: Float32Array;
  /** Glyph charset index for each vertex. */
  chars: Float32Array;
  /** Alternate glyph charset index shown on strong audio beats. */
  alts: Float32Array;
  bright: Float32Array;
  accent: Float32Array;
  times: Float32Array;
}

/** The stratum a form sits in (docs/2026-12-29-phase1-registers-design.md §2). */
export type RegisterId = 'signal' | 'growth' | 'place';
/** Post-render treatment a form opts into; 'default' keeps the classic no-post look. */
export type SceneMaterial = 'default' | 'bloom' | 'volume' | 'field' | 'line' | 'macro' | 'world' | 'classic';

export interface PresetScene {
  points?: PointBucket;
  lines?: LineBucket;
  text?: TextBucket;
  /** 3D typographic layer (billboarded glyph quads). */
  glyphs?: GlyphBucket;
  bounds: { min: Vec3; max: Vec3 };          // x east, y up, z = −north
  camera: { azimuthDeg: number; polarDeg: number; distanceMul: number };
  aggregate: boolean;                         // true → caller rebuilds on cutoff; engine ignores uReveal
  hits: Hit[];
  /** Optional Phase-1 register/post hint. Absent = legacy GROWTH/default (no post) look. */
  register?: RegisterId;
  material?: SceneMaterial;
  /** Phase 1B: full-screen procedural shader world (replaces the marks layer when present). */
  world?: { id: WorldId; params: WorldParams };
  /** Phase 1D: the two authored event moves this art type alternates between. */
  fx?: [number, number];
  /** Phase 1I: per-art-type whole-object motion profile (anchored spin/grow vs free sway). */
  motion?: { spin: number; grow: number; drift: number; bob: number };
}

export interface Readout { date: string; time: string; km: string; minutes: string; fare: string; product: string; }

export interface PresetDef {
  id: PresetId;
  name: string;            // 'trips.roads' etc
  legend: string;          // exact F.4 string
  aggregate: boolean;
  build(trips: Trip[], cutoff: number, seed: number): PresetScene;
  readout(trip: Trip): Readout;
  voice: PresetId;
}
