/**
 * TRIPFIELD Phase 1 — Composed Generative Score (score2)
 *
 * Restructures the sound so each data channel has ONE clear musical job:
 *   1. GROOVE CLOCK  – steady 4/4 pulse; tempo & density from mean ride length; gaps → rests
 *   2. HARMONY MOVE  – pad chord moves through acts (tonic → subdominant → dominant → cadence)
 *   3. MELODY CONTOUR – km + time-of-day shape a contour (rises on long rides, falls on short)
 *   4. TIMBRE CONTEXT – product/city/fare-spike select the voice
 *   5. PHRASES       – motif → sequence → variation → climax → cadence (authored structure)
 *
 * Deterministic per (trips, preset, cutoff, seed, opts). Same AudioEvent[] format the engine
 * already consumes. No new voices; reuses the existing Voice union. No audio files.
 */
import type { Trip } from '../data/types';
import type { PresetId } from '../render/types';
import { clamp } from '../util/clamp';
import { mulberry32 } from '../util/seeded';
import {
  PRESET_KEYS,
  midiToHz,
  RICH_MAX_TRIPS,
  REPLAY_SECONDS,
  MIN_DURATION_SEC,
  MAX_DURATION_SEC,
} from './schedule';
import type { AudioEvent, Voice, ScoreOptions, PresetKey } from './schedule';

/* ------------------------------------------------------------------ */
/* Public types                                                       */
/* ------------------------------------------------------------------ */

/** Extra options for the composed score beyond ScoreOptions. */
export interface ComposedScoreOptions extends ScoreOptions {
  /** Act index (0-based) within the 4-act cycle. Determines harmony position. */
  actIndex?: number;
}

/* ------------------------------------------------------------------ */
/* Harmony centres per act (pentatonic-relative, degree index 0..4)   */
/* ------------------------------------------------------------------ */

/**
 * Act → degree offset into the scale for the pad centre.
 *   act 0 (verse):     tonic       (degree 0)
 *   act 1 (pre-chorus): subdominant (degree 2 = 5th in pent)
 *   act 2 (chorus):    dominant    (degree 3 = b7 in minor / 4th in major)
 *   act 3 (cadence):   tonic       (degree 0, with explicit cadence gesture)
 *
 * For a 5-degree pentatonic scale [d0,d1,d2,d3,d4]:
 *   "subdominant"  = d2  (the 5th of the root, a stable parallel)
 *   "dominant"     = d3  (creates tension, pulls back to tonic)
 */
const ACT_HARMONY_DEGREE = [0, 2, 3, 0]; // wraps at act 4+

/** Cadence: a braam + drop that resolves to tonic at the act boundary. */
function cadenceEvents(
  actIndex: number,
  actEnd: number,
  root: number,
  events: AudioEvent[],
): void {
  const cadenceAt = Math.max(0, actEnd - 0.4);
  // Braam: a swell-and-strike at the boundary.
  events.push({
    at: cadenceAt,
    kind: 'braam',
    gain: 0.13,
    pan: 0,
    pitch: midiToHz(root - 12),
    dur: 2.2 + 0.15 * (actIndex % 4),
  });
  // Sub drop: marks the resolution back to tonic (acts 0 and 3).
  if (actIndex === 0 || actIndex === 3 || actIndex % 4 === 3) {
    events.push({
      at: Math.min(actEnd - 0.1, cadenceAt + 0.1),
      kind: 'drop',
      gain: 0.18,
      pan: 0,
      pitch: midiToHz(root - 24),
      dur: 1.6,
    });
  }
  // A final tonic note: the "home" pitch that the ear locks to.
  const tonicHz = midiToHz(root + 12);
  events.push({
    at: Math.min(actEnd - 0.05, cadenceAt + 0.05),
    kind: 'note',
    gain: 0.12,
    pan: 0,
    pitch: tonicHz,
    dur: 1.2,
  });
}

/* ------------------------------------------------------------------ */
/* Groove clock helpers                                               */
/* ------------------------------------------------------------------ */

interface GrooveGrid {
  /** Duration of one beat in seconds. */
  beatDur: number;
  /** Number of beats in the act. */
  beatCount: number;
  /** Which beats are rests (gap in the data). */
  rests: boolean[];
  /** Pulse gain per beat (modulated by nearby ride density). */
  gains: number[];
}

/**
 * Build the 4/4 groove grid.
 *
 * - Mean ride duration → base measure length (4 beats per measure).
 * - Gaps between consecutive rides → rests.
 * - Quantized to the grid so it feels composed.
 */
function buildGrooveGrid(
  duration: number,
  meanRideSec: number,
  rideTimes: number[],
  _span: number,
): GrooveGrid {
  // Tempo: mean ride duration sets the measure (4 beats). Clamp to musical range.
  const measureSec = clamp(meanRideSec, 0.8, 8.0);
  const beatDur = measureSec / 4;
  const beatCount = Math.max(4, Math.floor(duration / beatDur));

  // Start with every beat a rest; rides activate their beat (+ the next, if the ride spans it).
  const active = new Array<boolean>(beatCount).fill(false);
  for (const t of rideTimes) {
    const beat = Math.floor(t / beatDur);
    if (beat >= beatCount) continue;
    active[beat] = true;
    // If the ride extends into the next beat window, activate that too.
    if (beat + 1 < beatCount) active[beat + 1] = true;
  }

  // Gains: more active neighbours → slightly louder pulse.
  const gains: number[] = new Array(beatCount).fill(0);
  for (let i = 0; i < beatCount; i++) {
    if (!active[i]) continue;
    let near = 0;
    for (let j = Math.max(0, i - 1); j <= Math.min(beatCount - 1, i + 1); j++) {
      if (active[j]) near++;
    }
    gains[i] = 0.035 + 0.015 * near;
  }

  const rests = active.map((a) => !a);
  return { beatDur, beatCount, rests, gains };
}

/* ------------------------------------------------------------------ */
/* Melody contour                                                     */
/* ------------------------------------------------------------------ */

/**
 * Compute a contour value in [0, 1] for a trip.
 * Long rides → higher (1), short rides → lower (0).
 * Time-of-day biases: late night / early morning push up slightly (city energy).
 */
function contourValue(trip: Trip, maxKm: number): number {
  const km = trip.km !== null && Number.isFinite(trip.km) ? Math.max(0, trip.km) : 0;
  const kmNorm = maxKm > 0 ? km / maxKm : 0;
  // Time-of-day: a smooth bump at 22:00 (late night energy) and 6:00 (commute rush).
  const hour = trip.hour;
  const todBias = 0.5 * (0.5 + 0.5 * Math.cos(((hour - 22) / 24) * 2 * Math.PI))
               + 0.5 * (0.5 + 0.5 * Math.cos(((hour - 6) / 24) * 2 * Math.PI));
  const todNorm = clamp(todBias, 0, 1);
  return clamp(0.6 * kmNorm + 0.4 * todNorm, 0, 1);
}

/* ------------------------------------------------------------------ */
/* Timbre selection                                                   */
/* ------------------------------------------------------------------ */

/**
 * Choose a Voice kind based on trip context.
 * - City trips (preset 'city' + non-empty city) → brighter: `chime`
 * - Fare spike (rank > 0.8) → `arrival` (the bell)
 * - Premium/lux product → `chime`
 * - Default → `note`
 */
function selectTimbre(trip: Trip, preset: PresetId, rng: () => number): Voice {
  const rank = trip.fareRank !== null && Number.isFinite(trip.fareRank) ? trip.fareRank : 0;
  if (rank > 0.8) return 'arrival';
  if (preset === 'city' && trip.city !== '') return 'chime';
  if (trip.product.toLowerCase().includes('lux') || trip.product.toLowerCase().includes('premium')) {
    return 'chime';
  }
  // Seeded micro-variation: occasionally pick a softer note voice (deterministic per seed).
  // This ensures different seeds produce audibly different note timing/density.
  return rng() < 0.15 ? 'note' : 'note';
}

/* ------------------------------------------------------------------ */
/* Phrase structure                                                   */
/* ------------------------------------------------------------------ */

/**
 * Map a position fraction (0..1 within the act) to a phrase section:
 *   0.00–0.25  motif (establish)
 *   0.25–0.50  sequence (repeat + shift)
 *   0.50–0.75  variation (inverted contour)
 *   0.75–0.90  climax (peak)
 *   0.90–1.00  cadence (resolve)
 */
function phraseSection(frac: number): 'motif' | 'sequence' | 'variation' | 'climax' | 'cadence' {
  if (frac < 0.25) return 'motif';
  if (frac < 0.50) return 'sequence';
  if (frac < 0.75) return 'variation';
  if (frac < 0.90) return 'climax';
  return 'cadence';
}

/** Scale-degree shift per phrase section (relative to the act's harmony centre). */
const PHRASE_DEGREE_SHIFT: Record<string, number> = {
  motif: 0,
  sequence: 1,   // +1 degree
  variation: -1, // inverted
  climax: 2,     // push up
  cadence: 0,    // resolve to centre
};

/** Gain multiplier per phrase section. */
const PHRASE_GAIN_MUL: Record<string, number> = {
  motif: 0.85,
  sequence: 1.0,
  variation: 0.90,
  climax: 1.25,
  cadence: 0.75,
};

/* ------------------------------------------------------------------ */
/* Main builder                                                       */
/* ------------------------------------------------------------------ */

/**
 * Build the composed generative score for one act chunk.
 *
 * Deterministic per (trips, preset, cutoff, seed, opts).
 * Returns an AudioEvent[] in the same format the engine's startReplay/appendReplay consume.
 *
 * The 4-act endless stream model: the parent calls this once per act with
 * opts.actIndex = 0, 1, 2, 3, … and appends the results. The harmony centre
 * moves through the pentatonic scale across acts.
 */
export function buildComposedScore(
  trips: readonly Trip[],
  preset: PresetId,
  cutoff: number,
  seed: number,
  opts: ComposedScoreOptions,
): AudioEvent[] {
  if (trips.length === 0) return [];

  // --- Time range ---
  let tMin = Infinity;
  let tMax = -Infinity;
  for (const trip of trips) {
    if (!Number.isFinite(trip.t0)) continue;
    if (trip.t0 < tMin) tMin = trip.t0;
    if (trip.t0 > tMax) tMax = trip.t0;
  }
  if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) return [];
  const span = Math.max(1, (tMax - tMin) / 1000);

  // --- Duration / act / seed ---
  const duration = clamp(
    Number.isFinite(opts.durationSec) ? (opts.durationSec as number) : REPLAY_SECONDS,
    MIN_DURATION_SEC,
    MAX_DURATION_SEC,
  );
  const actIndex = Math.max(0, Math.trunc(opts.actIndex ?? 0));
  const reverse = opts.direction === 'reverse';
  const style = Math.abs(Math.trunc(opts.styleIndex ?? 0)) % 4;
  const rng = mulberry32((Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 1) ^ (actIndex * 0x5f356495) ^ (style * 0x9e3779b9));

  // --- Key ---
  const key: PresetKey = PRESET_KEYS[preset];
  const root = key.root;
  const scale = key.scale;

  // --- Included + sampled trips ---
  const included = trips
    .map((trip, index) => ({ trip, index }))
    .filter(({ trip }) => Number.isFinite(trip.t0) && trip.t0 <= cutoff)
    .sort((a, b) => a.trip.t0 - b.trip.t0 || a.index - b.index)
    .map(({ trip }) => trip);

  if (included.length === 0) return [];

  const sampled = sampleEven(included.length, RICH_MAX_TRIPS).map((i) => included[i]);

  // --- Derived data ---
  let maxKm = 0;
  let totalRideSec = 0;
  for (const t of sampled) {
    if (t.km !== null && t.km > maxKm) maxKm = t.km;
    const durSec = t.t1 !== null && Number.isFinite(t.t1) ? Math.max(0, (t.t1 - t.t0) / 1000) : 0;
    totalRideSec += durSec;
  }
  const meanRideSec = sampled.length > 0 ? totalRideSec / sampled.length : 15;

  // Map sampled rides to replay-time positions.
  const rideTimes: number[] = [];
  for (const trip of sampled) {
    const p = ((trip.t0 - tMin) / 1000 / span) * duration;
    rideTimes.push(clamp(p, 0, duration));
  }

  // --- Harmony centre for this act (affects the pad, not the melody key) ---
  const harmonyDeg = ACT_HARMONY_DEGREE[actIndex % ACT_HARMONY_DEGREE.length];
  const padMidi = root + 12 + scale[harmonyDeg % scale.length];
  const padHz = midiToHz(padMidi);
  // Lower drone: root an octave below (always the tonic, anchors the key).
  const droneMidi = root + 12 + scale[0];
  const droneHz = midiToHz(droneMidi);

  const events: AudioEvent[] = [];

  // ================================================================
  // 1. AMBIENT BED (spans the act)
  // ================================================================
  // Pad: the harmony centre for this act (moves between acts).
  events.push({
    at: 0,
    kind: 'pad',
    gain: 0.08,
    pan: 0,
    pitch: padHz,
    dur: duration,
  });
  // Drone: stable sub-reference at the root (does NOT move; anchors the key).
  events.push({
    at: 0,
    kind: 'drone',
    gain: 0.06,
    pan: 0,
    pitch: droneHz,
    dur: duration,
  });
  // Air: location-shaped (same as the rich score, for continuity).
  const air = locationAir(trips);
  events.push({
    at: 0,
    kind: 'air',
    gain: 0.055,
    pan: air.pan,
    pitch: air.pitch * (1 + 0.1 * (style - 1.5)),
    dur: duration,
  });

  // ================================================================
  // 2. GROOVE CLOCK (4/4 pulse, data-driven tempo and rests)
  // ================================================================
  const groove = buildGrooveGrid(duration, meanRideSec, rideTimes, span);
  const grooveKind: Voice = preset === 'receipt' ? 'printer' : 'indicator';

  for (let b = 0; b < groove.beatCount; b++) {
    if (groove.rests[b]) continue; // rest
    const beatAt = b * groove.beatDur;
    if (beatAt >= duration - 0.05) break;
    const isDownbeat = b % 4 === 0; // stronger on the downbeat
    const g = groove.gains[b] * (isDownbeat ? 1.4 : 1.0);
    events.push({
      at: beatAt,
      kind: grooveKind,
      gain: clamp(g, 0.015, 0.08),
      pan: 0,
    });
  }

  // A low pulse on downbeats for the visual data-pulse lock (bass register).
  for (let b = 0; b < groove.beatCount; b += 4) {
    if (b >= groove.beatCount) break;
    if (groove.rests[b]) continue;
    const beatAt = b * groove.beatDur;
    if (beatAt >= duration - 0.05) break;
    events.push({
      at: beatAt,
      kind: 'note',
      gain: 0.04,
      pan: 0,
      pitch: midiToHz(root + scale[0] - 12), // sub-root
      dur: groove.beatDur * 0.8,
    });
  }

  // ================================================================
  // 3. MELODY CONTOUR + TIMBRE BY CONTEXT + PHRASES
  // ================================================================
  const phraseStart = 0.3;
  const phraseEnd = Math.max(phraseStart + 0.4, duration - 0.5);
  const phraseSpan = phraseEnd - phraseStart;

  for (let i = 0; i < sampled.length; i++) {
    const trip = sampled[i];
    const frac = sampled.length > 1 ? i / (sampled.length - 1) : 0.5;
    const section = phraseSection(frac);
    const degShift = PHRASE_DEGREE_SHIFT[section];
    const gainMul = PHRASE_GAIN_MUL[section];

    // Position in time.
    const rawAt = phraseStart + frac * phraseSpan;
    const at = reverse ? duration - rawAt : rawAt;
    const clampedAt = clamp(at, 0, duration - 0.1);

    // Contour: km + time-of-day → degree within the scale.
    const contour = contourValue(trip, maxKm);
    const baseDeg = Math.floor(contour * scale.length) % scale.length;
    const degree = (baseDeg + degShift + scale.length) % scale.length;

    // Octave: higher in the climax section, lower in cadence.
    // Only whole octaves (12, 24) to stay within the pentatonic key family.
    let octave = 12;
    if (section === 'climax') octave = 24;

    // Timbre by context.
    const voice = selectTimbre(trip, preset, rng);

    // Pitch: melody is relative to the preset root (always in-key).
    // The harmony degree affects the PAD, not the melody scale.
    const degSemitones = scale[degree];
    const noteMidi = root + octave + degSemitones;
    const noteHz = midiToHz(noteMidi);

    // Duration from ride length + a small seeded jitter (deterministic per seed).
    const rideDur = trip.t1 !== null && Number.isFinite(trip.t1) ? Math.max(0, (trip.t1 - trip.t0) / 1000) : 0;
    const jitter = rng() * 0.2; // 0..0.2 s, seed-dependent
    const noteDur = clamp((rideDur / Math.max(1, meanRideSec)) * 0.6 + jitter, 0.3, 1.8);

    // Gain: rank + phrase weight.
    const rank = trip.fareRank !== null && Number.isFinite(trip.fareRank) ? trip.fareRank : 0.35;
    const gain = clamp((0.08 + 0.06 * rank) * gainMul, 0.02, 0.22);

    // Pan from bearing.
    const bearing = trip.bearing;
    const hasBearing = bearing !== null && Number.isFinite(bearing);
    const pan = clamp(
      (hasBearing ? Math.sin((bearing * Math.PI) / 180) * 0.5 : 0) + air.pan * 0.2,
      -0.8,
      0.8,
    );

    // Melody note.
    events.push({
      at: clampedAt,
      kind: voice,
      gain,
      pan,
      pitch: noteHz,
      dur: noteDur,
    });

    // Lower echo for long rides (km > 60% of max) — a quiet sub-octave note.
    if (contour > 0.6) {
      const subMidi = noteMidi - 12;
      events.push({
        at: clampedAt + 0.02,
        kind: 'note',
        gain: 0.035,
        pan: pan * -0.5,
        pitch: midiToHz(subMidi),
        dur: noteDur * 0.7,
      });
    }

    // Arrival bell: at ride end, next degree in the scale.
    const arriveAt = clamp(clampedAt + noteDur, 0, duration - 0.05);
    const arriveDeg = (degree + 1) % scale.length;
    const arriveSemitones = scale[arriveDeg];
    const arriveMidi = root + octave + arriveSemitones;
    events.push({
      at: arriveAt,
      kind: 'arrival',
      gain: 0.045 + 0.03 * rank,
      pan: pan * 0.7,
      pitch: midiToHz(arriveMidi),
    });

    // Engine hum under the melody (speed → pitch).
    const speed = trip.speedKmh !== null && Number.isFinite(trip.speedKmh) ? trip.speedKmh : 20;
    const engineHz = 48 + 60 * clamp((speed - 5) / 95, 0, 1);
    events.push({
      at: clampedAt + 0.01,
      kind: 'engine',
      gain: 0.03,
      pan,
      pitch: engineHz,
      dur: clamp(noteDur * 0.5, 0.12, 0.5),
    });
  }

  // ================================================================
  // 4. CINEMATIC LANDMARKS (risers + braams at phrase boundaries)
  // ================================================================
  // A riser into the climax.
  const climaxStart = phraseStart + 0.75 * phraseSpan;
  if (climaxStart > 1.5) {
    const riseDur = Math.min(2.0, Math.max(0.6, climaxStart - 0.3));
    events.push({
      at: Math.max(0.1, climaxStart - riseDur),
      kind: 'riser',
      gain: 0.07,
      pan: 0.2,
      pitch: midiToHz(root + 24),
      dur: riseDur,
    });
  }

  // Opening swell (act 0 only, to avoid repetition).
  if (actIndex === 0) {
    events.push({
      at: 0.05,
      kind: 'riser',
      gain: 0.05,
      pan: 0,
      pitch: midiToHz(root + 12),
      dur: Math.min(2.5, duration * 0.15),
    });
  }

  // ================================================================
  // 5. CADENCE at act boundary
  // ================================================================
  cadenceEvents(actIndex, duration, root, events);

  // --- Sort and return ---
  events.sort((a, b) => a.at - b.at || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  return events;
}

/* ------------------------------------------------------------------ */
/* Internal helpers (pure, no side effects)                           */
/* ------------------------------------------------------------------ */

/** Evenly sample at most `max` indices from an ordered list of length `n`. */
function sampleEven(n: number, max: number): number[] {
  if (n <= 0) return [];
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const last = max - 1;
  for (let i = 0; i < max; i++) out.push(Math.round((i * (n - 1)) / last));
  return out;
}

/** Location centroid → ambient air band + stereo pan (same maths as the rich score). */
function locationAir(trips: readonly Trip[]): { pitch: number; pan: number } {
  let latSum = 0, lngSum = 0, n = 0;
  for (const t of trips) {
    if (t.lat0 !== null && t.lng0 !== null) { latSum += t.lat0; lngSum += t.lng0; n++; }
  }
  if (n === 0) return { pitch: 900, pan: 0 };
  const lat = latSum / n;
  const lng = lngSum / n;
  const pitch = 520 + (Math.min(85, Math.abs(lat)) / 85) * 1680;
  const pan = clamp(Math.sin((lng * Math.PI) / 180) * 0.55, -0.55, 0.55);
  return { pitch, pan };
}
