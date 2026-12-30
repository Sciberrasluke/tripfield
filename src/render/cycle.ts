import { mulberry32 } from '../util/seeded';
import type { PresetId } from './types';

/**
 * Endless procedural sequence. Each act = (art type, style) pair; every art type cycles through
 * the twelve coherent finishes of the catalogue (`ART_STYLES`: ink/accent palette, glyph, texture,
 * wave character). Acts are data-sized (6–32 s via actMsForPoints; 16 s reference) and
 * cross-dissolve over 3.4 s straddling the boundary, so the artwork is never empty and never visibly stops. Time -> state is pure; actions.ts builds the incoming scene and drives audio.
 */
export type TextureMode = 'none' | 'grain' | 'scan' | 'dither';

export interface ArtStyle {
  id: string;
  /** Ink (primary mark) and accent (fare-ranked mark) colours. */
  ink: string;
  accent: string;
  /** Point glyph 0..3: disc, ring, diamond, plus. */
  glyph: number;
  /** Full-frame CSS texture overlay + shader grain strength. */
  texture: TextureMode;
  /** Travelling wave amplitude / speed on marks (0..0.35). */
  waveAmp: number;
  waveSpeed: number;
  /** Slight per-style variation of shader wave number. */
  phase: number;
}

export const ART_STYLES: readonly ArtStyle[] = [
  { id: 'CHLOROPHYLL', ink: '#B9DFA0', accent: '#B6FF3C', glyph: 0, texture: 'grain', waveAmp: 0.16, waveSpeed: 1.15, phase: 0.0 },
  { id: 'SPORE', ink: '#A4D6DE', accent: '#4FE7FF', glyph: 1, texture: 'scan', waveAmp: 0.22, waveSpeed: 1.45, phase: 1.3 },
  { id: 'NECTAR', ink: '#EACB9C', accent: '#FFAA45', glyph: 2, texture: 'grain', waveAmp: 0.18, waveSpeed: 0.95, phase: 2.4 },
  { id: 'BONE', ink: '#D2CCBC', accent: '#EBE3CE', glyph: 3, texture: 'dither', waveAmp: 0.12, waveSpeed: 0.8, phase: 3.6 },
  { id: 'PETAL', ink: '#EAB0CC', accent: '#FF5FA2', glyph: 1, texture: 'scan', waveAmp: 0.24, waveSpeed: 1.6, phase: 4.7 },
  { id: 'IRIS', ink: '#BEB0F2', accent: '#9A7BFF', glyph: 2, texture: 'none', waveAmp: 0.28, waveSpeed: 1.25, phase: 5.2 },
  { id: 'RAIN', ink: '#9EBDE8', accent: '#4C8DFF', glyph: 3, texture: 'dither', waveAmp: 0.2, waveSpeed: 1.05, phase: 0.9 },
  { id: 'MOSS', ink: '#A2DDB4', accent: '#4FE08A', glyph: 0, texture: 'scan', waveAmp: 0.15, waveSpeed: 1.35, phase: 2.9 },
  { id: 'LUNAR', ink: '#C9D6F2', accent: '#8FB8FF', glyph: 1, texture: 'none', waveAmp: 0.13, waveSpeed: 0.92, phase: 4.1 },
  { id: 'EMBER', ink: '#F0B08A', accent: '#FF6B3D', glyph: 2, texture: 'grain', waveAmp: 0.21, waveSpeed: 1.28, phase: 1.8 },
  { id: 'SOLAR', ink: '#F2E39A', accent: '#FFE34D', glyph: 3, texture: 'dither', waveAmp: 0.19, waveSpeed: 1.12, phase: 5.5 },
  { id: 'GHOST', ink: '#AEB4BE', accent: '#C7CBD1', glyph: 0, texture: 'scan', waveAmp: 0.11, waveSpeed: 0.84, phase: 3.1 },
];

/**
 * Fallback finish when no personalised programme is loaded (intro / empty state). Each finish is
 * a complete coherent style from the catalogue; styles are never mixed component-wise.
 */
export function styleForAct(act: number, seed = 0): ArtStyle {
  const a = Math.max(0, Math.trunc(Number.isFinite(act) ? act : 0));
  const s = Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 0;
  const n = ART_STYLES.length;
  const idx = (((a * 5 + s * 3) % n) + n) % n;
  return { ...ART_STYLES[idx] };
}

export const ACT_MS = 16000;
/** Act length bounds: tiny exports get brisk acts, huge exports get long, unhurried ones. */
export const ACT_MIN_MS = 6000;
export const ACT_MAX_MS = 32000;
/**
 * Act duration from the amount of data in the export. `points` counts populated data fields
 * across trips, so a richer export (more trips, fares, distances, timestamps) earns a longer act
 * while a handful of rides moves through short acts. Reference point: ~1,700 data points gives
 * about 17.6 s, close to the original 16 s pacing.
 */
export function actMsForPoints(points: number): number {
  const n = Number.isFinite(points) ? Math.max(0, points) : 0;
  const sec = 6 + 2.6 * Math.log2(1 + n / 80);
  return Math.round(Math.max(ACT_MIN_MS, Math.min(ACT_MAX_MS, sec * 1000)));
}
/** Cross-dissolve starts this long before an act boundary... */
export const CROSS_PRE_MS = 1200;
/** ...and finishes this long after it. Total = 3.4 s, straddling the boundary. */
export const CROSS_POST_MS = 2200;
export const CROSS_MS = CROSS_PRE_MS + CROSS_POST_MS;
export const REVEAL_MS = 9000;

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

export interface ActRef {
  act: number;
  presetId?: PresetId;
  artTypeIndex: number;
  /** Palette cue (0..ART_STYLES.length-1) used by audio colour and cinematics. */
  styleIndex: number;
  style: ArtStyle;
}

/** One work in a personalised programme: a specific art type rendered in a specific finish. */
export interface AssignedWork {
  artIndex: number;
  style: ArtStyle;
  presetId?: PresetId;
}

export function styleIndexOf(style: ArtStyle): number {
  const i = ART_STYLES.findIndex((s) => s.id === style.id);
  return i >= 0 ? i : 0;
}

// Deterministic per-(type count, seed) art-type sequences: act 0 is the canonical form, then each
// act picks a random art type that differs from both the current and the previous one.
const ACT_TYPE_SEQ = new Map<string, number[]>();

/** Art type for an act: canonical at act 0, then randomised without repeating current/previous. */
export function artTypeForAct(act: number, artTypeCount: number, seed = 0): number {
  const count = Math.max(1, Math.trunc(artTypeCount));
  const a = Math.max(0, Math.trunc(act));
  if (a === 0 || count === 1) return 0;
  const s = Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 0;
  const key = `${count}:${s}`;
  let seq = ACT_TYPE_SEQ.get(key);
  if (!seq) { seq = [0]; ACT_TYPE_SEQ.set(key, seq); }
  // If this key was previously used for a different count (not possible in the key) guard anyway.
  if (seq.length > 1 && seq[0] !== 0) seq = [0];
  while (seq.length <= a) {
    const i = seq.length;
    const rng = mulberry32((Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(s + 11, 0x85ebca6b) ^ Math.imul(count, 0xc2b2ae35)) >>> 0);
    let cand = Math.floor(rng() * count) % count;
    const prev1 = seq[i - 1];
    const prev2 = i >= 2 ? seq[i - 2] : -1;
    let guard = 0;
    while ((cand === prev1 || cand === prev2) && guard < count) {
      cand = (cand + 1) % count;
      guard++;
    }
    if (cand === prev1 || cand === prev2) {
      // Two-type categories cannot avoid both; alternate away from the immediate previous type.
      for (let k = 0; k < count; k++) if (k !== prev1) { cand = k; break; }
    }
    seq.push(cand);
  }
  return seq[a];
}

/** Map an act number to (art type, mixed style): the whole art type changes every data-sized act. */
export function actRef(act: number, artTypeCount: number, seed = 0, works?: readonly AssignedWork[]): ActRef {
  const a = Math.max(0, Math.trunc(Number.isFinite(act) ? act : 0));
  if (works && works.length > 0) {
    const w = works[a % works.length];
    return { act: a, presetId: w.presetId, artTypeIndex: w.artIndex, styleIndex: styleIndexOf(w.style), style: { ...w.style } };
  }
  const artTypeIndex = artTypeForAct(a, artTypeCount, seed);
  const style = styleForAct(a, seed);
  return { act: a, artTypeIndex, styleIndex: styleIndexOf(style), style };
}

export interface CycleFrame {
  /** Floor(elapsed / ACT_MS): the act currently sounding (after a boundary this is the new act). */
  act: number;
  artTypeIndex: number;
  styleIndex: number;
  /** Incoming act while the pre-boundary dissolve is running, else null. */
  incomingAct: number | null;
  /** 0..1 through the dissolve window (0 outside it). */
  cross: number;
  /** 0..1 progress through the whole act. */
  progress: number;
  /** Reveal cutoff: ramps tMin→tMax during the first REVEAL_MS of act 0, then full history. */
  cutoff: number;
  reveal: number;
  /** ms since the act boundary (0..ACT_MS). */
  localMs: number;
  /** Fully resolved mixed style for this act (palette, glyph, texture, wave). */
  style: ArtStyle;
  /** True when the next incoming act differs from the current one in art type (not just style). */
  incomingNewType: boolean;
}

/** Pure endless clock. artTypeCount = how many whole art types the current category owns.
 *  actMs can vary per user data (see actMsForPoints); it defaults to the classic 16 s act. */
export function cycleAt(elapsedMs: number, tMin: number, tMax: number, artTypeCount: number, seed = 0, actMs = ACT_MS, works?: readonly AssignedWork[]): CycleFrame {
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const dur = Number.isFinite(actMs) && actMs > 0 ? Math.max(2000, actMs) : ACT_MS;
  const act = Math.floor(elapsed / dur);
  const localMs = elapsed - act * dur;
  const cur = actRef(act, artTypeCount, seed, works);
  const next = actRef(act + 1, artTypeCount, seed, works);
  let incomingAct: number | null = null;
  let cross = 0;
  if (localMs >= dur - CROSS_PRE_MS) {
    incomingAct = act + 1;
    cross = (localMs - (dur - CROSS_PRE_MS)) / CROSS_MS;
  } else if (localMs < CROSS_POST_MS && act > 0) {
    cross = (CROSS_PRE_MS + localMs) / CROSS_MS;
  }
  // The history reveal fills the first act; shorter acts scale the reveal window down with them.
  const revealMs = Math.min(REVEAL_MS, Math.max(1200, dur * 0.6));
  const still = !(tMax > tMin);
  let cutoff = tMax;
  let reveal = 1;
  if (act === 0 && elapsed < revealMs && !still) {
    reveal = Math.min(1, elapsed / revealMs);
    cutoff = tMin + (tMax - tMin) * easeOutCubic(reveal);
  } else if (act === 0 && still) {
    reveal = Math.min(1, elapsed / revealMs);
  }
  return {
    act,
    artTypeIndex: cur.artTypeIndex,
    styleIndex: cur.styleIndex,
    incomingAct,
    cross: Math.max(0, Math.min(1, cross)),
    progress: localMs / dur,
    cutoff,
    reveal,
    localMs,
    style: cur.style,
    incomingNewType: next.artTypeIndex !== cur.artTypeIndex,
  };
}

export interface CineOrbit { az: number; pol: number; distMul: number; zoom: number; }

/**
 * Close-up cinematic camera choreography for a style and shot time (seconds since the last shot
 * cut). The camera stays near the data (distance 0.42–0.72 of the fitted view) and drifts around
 * the chosen focus point with different rhythms per style.
 */
export function cinematics(styleIndex: number, shotTimeSec: number, shotSeed = 0): CineOrbit {
  const s = Math.abs(Math.trunc(styleIndex)) % ART_STYLES.length;
  const t = Number.isFinite(shotTimeSec) ? Math.max(0, shotTimeSec) : 0;
  const p = s * 1.37 + shotSeed * 0.61;
  const azSpeed = [0.16, 0.22, 0.13, 0.19, 0.25, 0.11, 0.2, 0.15, 0.14, 0.18, 0.12, 0.17][s];
  const polSpeed = [0.12, 0.18, 0.1, 0.15, 0.2, 0.09, 0.16, 0.13, 0.11, 0.14, 0.12, 0.17][s];
  const az = 34 * Math.sin(t * azSpeed + p) + 14 * Math.sin(t * azSpeed * 2.1 + p * 0.7);
  const pol = 13 * Math.sin(t * polSpeed + p * 0.8);
  const distMul = 0.44 + 0.055 * Math.sin(t * 0.17 + p) + 0.025 * Math.sin(t * 0.41 + p * 1.9);
  // Absolute camera zoom target for the close-up: independent of the fitted HUD frame zoom so the
  // artwork fills the frame on both portrait phones and desktop. Very close to the data point.
  const zoom = 2.05 + 0.16 * Math.sin(t * 0.23 + p * 1.3);
  return { az, pol, distMul, zoom };
}

/** Human label for the rail: a continuous live line, no act numbering: "THREADFALL · CYAN". */
export function actLabel(artTypeName: string, style: ArtStyle): string {
  return `${artTypeName.toUpperCase()} · ${style.id}`;
}
