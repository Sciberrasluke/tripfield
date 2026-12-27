/**
 * Procedural score. Two paths share one event format:
 *
 * - `buildReplayEvents(trips, preset, cutoff, seed)` — the original D.1 event list (chime/engine/
 *   indicator/meter/arrival/hum), kept stable for the D.1 maths tests.
 * - `buildReplayEvents(..., { durationSec, direction, styleIndex })` — the v2 generative score:
 *   a sustained chord (pad + drone + location-shaped air), a melodic line whose notes are chosen
 *   from the ride's km/fare/speed/hour inside one pentatonic key per preset, plus risers, braams
 *   and a sub drop on the biggest rides. Direction flips the one-shots for the reverse movement.
 *
 * Pure and deterministic; no Web Audio here. Timbres live in voices.ts. See docs/ART_GUIDE.md §D.
 */
import type { Trip } from '../data/types';
import type { PresetId } from '../render/types';
import { clamp } from '../util/clamp';
import { mulberry32 } from '../util/seeded';

/** Voice families used by the procedural score. */
export type Voice =
  | 'chime'
  | 'engine'
  | 'indicator'
  | 'meter'
  | 'arrival'
  | 'whoosh'
  | 'printer'
  | 'hum'
  | 'note'
  | 'pad'
  | 'drone'
  | 'air'
  | 'riser'
  | 'braam'
  | 'drop';

export interface AudioEvent {
  /** Replay time in seconds from the start of the replay. */
  at: number;
  kind: Voice;
  gain: number;
  pan: number;
  /** Interpreted per voice: Hz for tonal voices, filter-centre Hz for `air`. */
  pitch?: number;
  dur?: number;
}

export const REPLAY_SECONDS = 20;
export const MAX_SAMPLED_TRIPS = 160;
export const RICH_MAX_TRIPS = 96;
export const MAX_DURATION_SEC = 80;
export const MIN_DURATION_SEC = 0.5;

export interface ScoreOptions {
  /** Movement duration in seconds (defaults to REPLAY_SECONDS). */
  durationSec?: number;
  direction?: 'forward' | 'reverse';
  /** Art style index, nudges voicing/filter colour only (the key stays tied to the preset). */
  styleIndex?: number;
}

/** One pentatonic key per view; the fifth + octave + ninth voice the ambient chord. */
export interface PresetKey {
  root: number;
  scale: readonly number[];
}
export const PRESET_KEYS: Record<PresetId, PresetKey> = {
  roads: { root: 50, scale: [0, 3, 5, 7, 10] },   // D minor pentatonic
  city: { root: 45, scale: [0, 3, 5, 7, 10] },    // A minor pentatonic
  compass: { root: 52, scale: [0, 2, 5, 7, 9] },  // E minor add9
  clock: { root: 48, scale: [0, 2, 4, 7, 9] },    // C major pentatonic
  odo: { root: 43, scale: [0, 2, 4, 7, 9] },      // G major pentatonic
  receipt: { root: 41, scale: [0, 2, 4, 7, 9] },  // F major pentatonic
};

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Evenly sample at most MAX_SAMPLED_TRIPS indices from an ordered list. */
function sampleIndices(n: number): number[] {
  if (n <= 0) return [];
  if (n <= MAX_SAMPLED_TRIPS) {
    return Array.from({ length: n }, (_, i) => i);
  }
  const out: number[] = [];
  const last = MAX_SAMPLED_TRIPS - 1;
  for (let i = 0; i < MAX_SAMPLED_TRIPS; i++) {
    out.push(Math.round((i * (n - 1)) / last));
  }
  return out;
}

function sampleEven(n: number, max: number): number[] {
  if (n <= 0) return [];
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const last = max - 1;
  for (let i = 0; i < max; i++) out.push(Math.round((i * (n - 1)) / last));
  return out;
}

/** Location centroid -> an ambient air band + stereo side, so the bed reflects where you rode. */
function locationAir(trips: readonly Trip[]): { pitch: number; pan: number } {
  let latSum = 0, lngSum = 0, n = 0;
  for (const t of trips) {
    if (t.lat0 !== null && t.lng0 !== null) { latSum += t.lat0; lngSum += t.lng0; n++; }
  }
  if (n === 0) return { pitch: 900, pan: 0 };
  const lat = latSum / n;
  const lng = lngSum / n;
  // Higher latitudes read colder/brighter; troposphere hiss 520..2200 Hz; longitude offsets stereo.
  const pitch = 520 + (Math.min(85, Math.abs(lat)) / 85) * 1680;
  const pan = clamp(Math.sin((lng * Math.PI) / 180) * 0.55, -0.55, 0.55);
  return { pitch, pan };
}

/**
 * D.1 pure replay score: trips → ordered synth events (legacy path, no options).
 *
 * - `included` is every trip with t0 <= cutoff, sorted ascending by t0 (stable).
 * - tMin/tMax (and the ODO total distance) come from ALL trips.
 * - At most 160 included trips are sampled evenly; visuals are not affected.
 * - Deterministic for the same (trips, preset, cutoff, seed).
 */
export function buildReplayEvents(
  trips: readonly Trip[],
  preset: PresetId,
  cutoff: number,
  seed: number,
  options?: ScoreOptions,
): AudioEvent[] {
  if (options) return buildRichScore(trips, preset, cutoff, seed, options);
  // Seed is part of the public signature so the event list remains reproducible
  // even if a later art pass adds seeded jitter. D.1 currently has no jitter.
  void seed;
  if (trips.length === 0) return [];

  let tMin = Infinity;
  let tMax = -Infinity;
  let totalKm = 0;
  for (const trip of trips) {
    if (Number.isFinite(trip.t0)) {
      if (trip.t0 < tMin) tMin = trip.t0;
      if (trip.t0 > tMax) tMax = trip.t0;
    }
    if (trip.km !== null && Number.isFinite(trip.km)) totalKm += trip.km;
  }
  if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) return [];

  const span = Math.max(1, (tMax - tMin) / 1000);
  const included = trips
    .map((trip, index) => ({ trip, index }))
    .filter(({ trip }) => Number.isFinite(trip.t0) && trip.t0 <= cutoff)
    .sort((a, b) => a.trip.t0 - b.trip.t0 || a.index - b.index)
    .map(({ trip }) => trip);
  const events: AudioEvent[] = [];
  const sampled = sampleIndices(included.length).map((i) => included[i]);

  for (const trip of sampled) {
    const p = ((trip.t0 - tMin) / 1000 / span) * REPLAY_SECONDS;
    const durSec = trip.t1 !== null && Number.isFinite(trip.t1) ? Math.max(0, (trip.t1 - trip.t0) / 1000) : 0;
    const d = clamp((durSec / span) * REPLAY_SECONDS, 0.08, 0.8);
    const bearing = trip.bearing;
    const hasBearing = bearing !== null && Number.isFinite(bearing);
    const pan = hasBearing ? clamp(Math.sin((bearing * Math.PI) / 180), -1, 1) * 0.7 : 0;
    const speed = trip.speedKmh !== null && Number.isFinite(trip.speedKmh) ? trip.speedKmh : 20;
    let pitch = 70 + 150 * clamp((speed - 5) / 95, 0, 1);
    if (preset === 'compass' && hasBearing) pitch = 55 + 2.2 * Math.abs(bearing - 180);

    events.push({ at: p, kind: 'chime', gain: 0.22, pan });
    events.push({ at: p + 0.01, kind: 'engine', gain: 0.12, pan, pitch, dur: d });
    const tickKind: Voice = preset === 'receipt' ? 'printer' : 'indicator';
    const tickGain = tickKind === 'printer' ? 0.06 : 0.05;
    events.push({ at: p + d * 0.55, kind: tickKind, gain: tickGain, pan });
    events.push({ at: Math.min(p + d * 0.55 + 0.12, p + d - 0.02), kind: tickKind, gain: tickGain, pan });
    const rankRaw = trip.fareRank;
    const rank = rankRaw !== null && Number.isFinite(rankRaw) ? clamp(rankRaw, 0, 1) : 0;
    const k = 1 + Math.round(3 * rank);
    for (let j = 0; j < k; j++) events.push({ at: p + (d * (j + 1)) / (k + 1), kind: 'meter', gain: 0.05, pan });
    events.push({ at: p + d, kind: 'arrival', gain: 0.18, pan, pitch: pitch * 1.5 });
  }

  if (preset === 'clock') events.push({ at: 0, kind: 'hum', gain: 0.06, pan: 0, pitch: 96, dur: REPLAY_SECONDS });
  if (preset === 'odo') {
    const pitch = 60 + 120 * clamp(totalKm / 2000, 0, 1);
    events.push({ at: 0, kind: 'hum', gain: 0.05, pan: 0, pitch, dur: REPLAY_SECONDS });
  }
  events.sort((a, b) => a.at - b.at);
  return events;
}

/**
 * v2 generative score: one movement of the endless loop. Same data, a different movement each
 * pass (direction flips; style shifts voicing/filter colour). Deterministic per (data, preset,
 * cutoff, seed, options). All tones stay inside the preset's pentatonic key.
 */
export function buildRichScore(
  trips: readonly Trip[],
  preset: PresetId,
  cutoff: number,
  seed: number,
  opts: ScoreOptions,
): AudioEvent[] {
  if (trips.length === 0) return [];
  let tMin = Infinity;
  let tMax = -Infinity;
  for (const trip of trips) {
    if (!Number.isFinite(trip.t0)) continue;
    if (trip.t0 < tMin) tMin = trip.t0;
    if (trip.t0 > tMax) tMax = trip.t0;
  }
  if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) return [];
  const span = Math.max(1, (tMax - tMin) / 1000);
  // Short story acts can be 3.33 s (10 s clip / 3); keep the floor small so events do not spill
  // past an act boundary. The default 20 s replay and long stream chunks are unaffected.
  const duration = clamp(Number.isFinite(opts.durationSec) ? opts.durationSec as number : REPLAY_SECONDS, MIN_DURATION_SEC, MAX_DURATION_SEC);
  const reverse = opts.direction === 'reverse';
  const style = Math.abs(Math.trunc(Number.isFinite(opts.styleIndex) ? opts.styleIndex as number : 0)) % 4;
  const key = PRESET_KEYS[preset];
  const scale = key.scale;
  const root = key.root;
  const rng = mulberry32((Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 1) ^ (style * 0x9e3779b9));

  const included = trips
    .map((trip, index) => ({ trip, index }))
    .filter(({ trip }) => Number.isFinite(trip.t0) && trip.t0 <= cutoff)
    .sort((a, b) => a.trip.t0 - b.trip.t0 || a.index - b.index)
    .map(({ trip }) => trip);
  const sampled = sampleEven(included.length, RICH_MAX_TRIPS).map((i) => included[i]);

  const events: AudioEvent[] = [];
  const bedGain = 1;
  // ---- ambient bed: pad chord + sub drone + location-shaped air ----
  const { pitch: airPitch, pan: airPan } = locationAir(trips);
  events.push({ at: 0, kind: 'pad', gain: 0.085 * bedGain, pan: 0, pitch: midiToHz(root), dur: duration });
  events.push({ at: 0, kind: 'drone', gain: 0.065 * bedGain, pan: airPan * 0.5, pitch: midiToHz(root - 12), dur: duration });
  events.push({ at: 0, kind: 'air', gain: 0.060 * bedGain, pan: airPan, pitch: airPitch * (1 + 0.12 * (style - 1.5)), dur: duration });

  // ---- one melodic figure per sampled ride ----
  const phraseStart = 0.45;
  const phraseEnd = Math.max(phraseStart + 0.5, duration - 0.8);
  const rides: { at: number; trip: Trip }[] = [];
  for (const trip of sampled) {
    const p = phraseStart + ((trip.t0 - tMin) / 1000 / span) * (phraseEnd - phraseStart);
    rides.push({ at: clamp(p, 0, duration), trip });
  }

  for (const { at, trip } of rides) {
    const durSec = trip.t1 !== null && Number.isFinite(trip.t1) ? Math.max(0, (trip.t1 - trip.t0) / 1000) : 0;
    const d = clamp((durSec / span) * duration * 1.4, 0.16, 1.6);
    const rankRaw = trip.fareRank;
    const rank = rankRaw !== null && Number.isFinite(rankRaw) ? clamp(rankRaw, 0, 1) : 0.35;
    const km = trip.km !== null && Number.isFinite(trip.km) ? Math.max(0, trip.km) : 0;
    const speed = trip.speedKmh !== null && Number.isFinite(trip.speedKmh) ? trip.speedKmh : 25;
    const bearing = trip.bearing;
    const hasBearing = bearing !== null && Number.isFinite(bearing);
    const pan = clamp((hasBearing ? Math.sin((bearing * Math.PI) / 180) * 0.55 : 0) + airPan * 0.25, -0.8, 0.8);
    // Note choice: hour + weekday index the scale, km nudges the degree, fare lifts the octave.
    const hour = ((trip.hour % 24) + 24) % 24;
    const degree = (hour + (trip.weekday * 2) + Math.round(km * 0.35) + Math.floor(rng() * 2)) % scale.length;
    const octave = 12 + (rank > 0.74 ? 12 : 0) + (style === 3 && rank > 0.5 ? 12 : 0);
    const noteHz = midiToHz(root + octave + scale[degree]);
    const moveAt = reverse ? duration - at : at;
    events.push({ at: moveAt, kind: 'note', gain: 0.105 + 0.075 * rank, pan, pitch: noteHz, dur: 0.55 + 0.45 * rank });
    if (rank > 0.62 || km > 18) {
      const lowHz = midiToHz(root + scale[degree] - 12);
      events.push({ at: Math.min(duration - 0.05, moveAt + 0.04), kind: 'note', gain: 0.055 + 0.03 * rank, pan: pan * -0.5, pitch: lowHz, dur: 0.8 + 0.5 * rank });
    }
    // Melodic arrival bell: a fifth above the note, marking drop-off.
    const arriveAt = reverse ? duration - clamp(at + d, 0, duration) : clamp(at + d, 0, duration);
    events.push({ at: arriveAt, kind: 'arrival', gain: 0.055 + 0.035 * rank, pan: pan * 0.8, pitch: midiToHz(root + octave + scale[(degree + 3) % scale.length]) });
    // A quiet pulse of the vehicle under the melody (speed -> pitch of a short filtered tone).
    events.push({
      at: clamp(moveAt + 0.015, 0, duration - 0.1), kind: 'engine', gain: 0.038, pan,
      pitch: 52 + 70 * clamp((speed - 5) / 95, 0, 1), dur: clamp(d * 0.6, 0.14, 0.65),
    });
    // Receipt chatter or indicator ticks hold the view's identity; every other ride keeps it airy.
    if (Math.abs(Math.floor(at * 10)) % 2 === 0) {
      const tickKind: Voice = preset === 'receipt' ? 'printer' : 'indicator';
      events.push({ at: arriveAt, kind: tickKind, gain: 0.032, pan });
    }
  }

  // ---- cinematic landmarks: riser -> braam (and a sub drop on the second) ----
  const cues: number[] = [];
  const byFare = [...included].filter((t) => t.fareRank !== null).sort((a, b) => (b.fareRank ?? 0) - (a.fareRank ?? 0));
  const byKm = [...included].filter((t) => t.km !== null).sort((a, b) => (b.km ?? 0) - (a.km ?? 0));
  const cueFrom = (trip: Trip | undefined, fallbackFrac: number): number => {
    if (!trip) return duration * fallbackFrac;
    const p = phraseStart + ((trip.t0 - tMin) / 1000 / span) * (phraseEnd - phraseStart);
    return clamp(p, phraseStart + 0.8, phraseEnd - 0.2);
  };
  const rawCues = [cueFrom(byFare[0], 0.36), cueFrom(byKm[0], 0.66), duration * 0.88];
  for (const c of rawCues) {
    const t = clamp(c, 1.5, duration - 0.4);
    if (cues.every((x) => Math.abs(x - t) > duration * 0.14)) cues.push(t);
  }
  cues.sort((a, b) => a - b);
  cues.forEach((cueAt, idx) => {
    const mAt = reverse ? clamp(duration - cueAt, 1.2, duration - 0.3) : cueAt;
    const rise = Math.min(2.6, Math.max(0.8, mAt - 0.2));
    if (mAt - rise >= 0) {
      events.push({ at: mAt - rise, kind: 'riser', gain: 0.075 + 0.01 * idx, pan: idx % 2 === 0 ? -0.25 : 0.25, pitch: midiToHz(root + 12), dur: rise });
    }
    events.push({ at: mAt, kind: 'braam', gain: 0.145 + 0.02 * style * 0.2, pan: 0, pitch: midiToHz(root - 12), dur: 2.6 + 0.3 * idx });
    if (idx === 1 || (cues.length === 1 && idx === 0)) {
      events.push({ at: Math.min(duration - 0.2, mAt + 0.12), kind: 'drop', gain: 0.20, pan: 0, pitch: midiToHz(root - 24), dur: 1.8 });
    }
  });
  // Gentle opening swell so a movement never starts dry, even before the first ride sounds.
  events.push({ at: 0.05, kind: 'riser', gain: 0.055, pan: 0, pitch: midiToHz(root + 12), dur: Math.min(3.2, duration * 0.18) });

  events.sort((a, b) => a.at - b.at || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  return events;
}
