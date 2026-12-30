import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import { buildComposedScore, type ComposedScoreOptions } from '../src/audio/score2';
import { PRESET_KEYS } from '../src/audio/schedule';
import type { PresetId } from '../src/render/types';
import type { Trip } from '../src/data/types';

const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const tMax = Math.max(...trips.map((t) => t.t0));
const PRESETS: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];
const DUR = 20; // seconds per act

/** All valid Voice kinds the engine accepts (from the Voice union in schedule.ts). */
const VALID_VOICES: ReadonlySet<string> = new Set([
  'chime', 'engine', 'indicator', 'meter', 'arrival', 'whoosh', 'printer', 'hum',
  'note', 'pad', 'drone', 'air', 'riser', 'braam', 'drop',
]);

function makeOpts(overrides?: Partial<ComposedScoreOptions>): ComposedScoreOptions {
  return { durationSec: DUR, actIndex: 0, direction: 'forward', styleIndex: 0, ...overrides };
}

describe('composed score (buildComposedScore)', () => {
  /* ---------------------------------------------------------------- */
  /* 1. Determinism                                                   */
  /* ---------------------------------------------------------------- */
  it('is deterministic: same inputs → same event list', () => {
    const a = buildComposedScore(trips, 'roads', tMax, 42, makeOpts());
    const b = buildComposedScore(trips, 'roads', tMax, 42, makeOpts());
    expect(a).toEqual(b);
  });

  it('different seed → different events (still valid shape)', () => {
    const a = buildComposedScore(trips, 'roads', tMax, 42, makeOpts());
    const b = buildComposedScore(trips, 'roads', tMax, 99, makeOpts());
    expect(a).not.toEqual(b);
  });

  it('different preset → different harmony centre (pad pitch differs)', () => {
    const roads = buildComposedScore(trips, 'roads', tMax, 1, makeOpts());
    const city = buildComposedScore(trips, 'city', tMax, 1, makeOpts());
    const padR = roads.find((e) => e.kind === 'pad')!;
    const padC = city.find((e) => e.kind === 'pad')!;
    expect(padR.pitch).not.toEqual(padC.pitch);
  });

  /* ---------------------------------------------------------------- */
  /* 2. Moves: harmony changes across acts + cadence at boundary      */
  /* ---------------------------------------------------------------- */
  it('the pad chord differs across acts (harmony movement)', () => {
    const act0 = buildComposedScore(trips, 'roads', tMax, 7, makeOpts({ actIndex: 0 }));
    const act1 = buildComposedScore(trips, 'roads', tMax, 7, makeOpts({ actIndex: 1 }));
    const act2 = buildComposedScore(trips, 'roads', tMax, 7, makeOpts({ actIndex: 2 }));
    const act3 = buildComposedScore(trips, 'roads', tMax, 7, makeOpts({ actIndex: 3 }));

    const padPitches = [act0, act1, act2, act3].map(
      (evts) => evts.find((e) => e.kind === 'pad')!.pitch,
    );
    // At least two distinct pitch values across 4 acts.
    const unique = new Set(padPitches);
    expect(unique.size).toBeGreaterThanOrEqual(2);
    // Act 0 and act 3 should share the tonic centre.
    expect(padPitches[0]).toBe(padPitches[3]);
  });

  it('a cadence (braam + drop) sits at the act boundary', () => {
    for (const actIdx of [0, 1, 2, 3]) {
      const evts = buildComposedScore(trips, 'clock', tMax, 5, makeOpts({ actIndex: actIdx }));
      const braams = evts.filter((e) => e.kind === 'braam');
      const drops = evts.filter((e) => e.kind === 'drop');
      expect(braams.length).toBeGreaterThanOrEqual(1);
      // The cadence braam is within the last 1 s of the act.
      const lastBraam = braams[braams.length - 1];
      expect(lastBraam.at).toBeGreaterThan(DUR - 1.5);
      // Acts 0 and 3 (tonic resolution) carry a sub drop.
      if (actIdx === 0 || actIdx === 3) {
        expect(drops.length).toBeGreaterThanOrEqual(1);
        const lastDrop = drops[drops.length - 1];
        expect(lastDrop.at).toBeGreaterThan(DUR - 1.5);
      }
    }
  });

  /* ---------------------------------------------------------------- */
  /* 3. Groove clock: pulse period from mean ride length, gaps→rests  */
  /* ---------------------------------------------------------------- */
  it('groove pulse period derives from mean ride length', () => {
    const base = Date.UTC(2025, 0, 1);
    // 8 rides, each 4 s long, evenly spaced over 17.5 s.
    // meanRideSec = 4 → measureSec = 4 → beatDur = 1 s.
    const evenTrips: Trip[] = Array.from({ length: 8 }, (_, i) => ({
      t0: base + i * 2500,
      t1: base + i * 2500 + 4000,
      lat0: 51.5, lng0: -0.1, lat1: 51.5, lng1: -0.2,
      km: 5, fare: 10, currency: 'GBP', provider: 'uber' as const,
      product: 'UberX', city: 'London', status: 'completed', cancelled: false,
      hour: 14, weekday: 2, month: 1, minutes: 4,
      speedKmh: 25, bearing: 90, fareRank: 0.5,
    }));

    const tMaxE = Math.max(...evenTrips.map((t) => t.t0));
    const evts = buildComposedScore(evenTrips, 'roads', tMaxE, 1, makeOpts());
    const indicators = evts.filter((e) => e.kind === 'indicator');
    expect(indicators.length).toBeGreaterThanOrEqual(8);

    // With beatDur ≈ 1 s and 20 s duration, expect roughly 15–18 indicator events.
    expect(indicators.length).toBeLessThanOrEqual(20);

    // Average gap: the 15 active beats are spread across ~20 s → avg ≈ 1.3 s.
    const times = indicators.map((e) => e.at).sort((a, b) => a - b);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    const avgGap = gaps.reduce((s, g) => s + g, 0) / Math.max(1, gaps.length);
    expect(avgGap).toBeGreaterThanOrEqual(0.8);
    expect(avgGap).toBeLessThanOrEqual(2.5);
  });

  it('groove rests: a gap between rides produces rest beats', () => {
    const base = Date.UTC(2025, 0, 1);
    // 2 rides at start, 2 rides at end, big gap in the middle.
    // Rides are 4 s each → meanRideSec = 4 → beatDur = 1 s → beatCount = 20.
    const gappyTrips: Trip[] = [
      { t0: base, t1: base + 4000 },
      { t0: base + 2500, t1: base + 6500 },
      { t0: base + 15000, t1: base + 19000 },
      { t0: base + 17500, t1: base + 21500 },
    ].map((r) => ({
      t0: r.t0, t1: r.t1,
      lat0: 51.5, lng0: -0.1, lat1: 51.5, lng1: -0.2,
      km: 5, fare: 10, currency: 'GBP', provider: 'uber' as const,
      product: 'UberX', city: 'London', status: 'completed', cancelled: false,
      hour: 14, weekday: 2, month: 1, minutes: 4,
      speedKmh: 25, bearing: 90, fareRank: 0.5,
    }));

    const tMaxG = Math.max(...gappyTrips.map((t) => t.t0));
    const evts = buildComposedScore(gappyTrips, 'roads', tMaxG, 1, makeOpts());
    const indicators = evts.filter((e) => e.kind === 'indicator');
    const times = indicators.map((e) => e.at).sort((a, b) => a - b);

    // There should be a gap in the middle: no indicators between roughly t=7 and t=13.
    // (Rides 0-1 map to t≈0-1.4 s, rides 2-3 map to t≈17.1-19.5 s.)
    // Find the largest gap.
    let maxGap = 0;
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - times[i - 1];
      if (gap > maxGap) maxGap = gap;
    }
    // The gap between the two clusters should be > 8 s.
    expect(maxGap).toBeGreaterThan(8);
  });

  /* ---------------------------------------------------------------- */
  /* 4. Voice / event shape contract                                   */
  /* ---------------------------------------------------------------- */
  it('emits only valid Voice kinds and the engine-compatible event shape', () => {
    for (const preset of PRESETS) {
      const evts = buildComposedScore(trips, preset, tMax, 11, makeOpts({ actIndex: 2 }));
      expect(evts.length).toBeGreaterThan(10);
      for (const e of evts) {
        expect(VALID_VOICES.has(e.kind), `${preset}: kind "${e.kind}" is valid`).toBe(true);
        expect(Number.isFinite(e.at)).toBe(true);
        expect(e.at).toBeGreaterThanOrEqual(0);
        expect(e.at).toBeLessThanOrEqual(DUR + 0.01);
        expect(e.gain).toBeGreaterThan(0);
        expect(e.gain).toBeLessThanOrEqual(0.3);
        expect(Math.abs(e.pan)).toBeLessThanOrEqual(1);
        if (e.pitch !== undefined) expect(Number.isFinite(e.pitch)).toBe(true);
      }
      // Required bed voices.
      const kinds = new Set(evts.map((e) => e.kind));
      for (const k of ['pad', 'drone', 'air', 'note', 'arrival'] as const) {
        expect(kinds.has(k), `${preset}: has ${k}`).toBe(true);
      }
    }
  });

  it('is sorted by time (non-decreasing .at)', () => {
    const evts = buildComposedScore(trips, 'roads', tMax, 3, makeOpts());
    for (let i = 1; i < evts.length; i++) {
      expect(evts[i].at).toBeGreaterThanOrEqual(evts[i - 1].at);
    }
  });

  it('all melodic notes stay inside the preset pentatonic family', () => {
    for (const preset of PRESETS) {
      const key = PRESET_KEYS[preset];
      const evts = buildComposedScore(trips, preset, tMax, 3, makeOpts({ actIndex: 1 }));
      const notes = evts.filter((e) => e.kind === 'note');
      expect(notes.length).toBeGreaterThan(5);
      for (const n of notes) {
        const midi = 69 + 12 * Math.log2((n.pitch as number) / 440);
        // Find the nearest allowed scale degree across a wide octave range.
        let best = Infinity;
        for (let oct = -3; oct <= 5; oct++) {
          for (const s of key.scale) {
            const allowed = key.root + oct * 12 + s;
            best = Math.min(best, Math.abs(allowed - midi));
          }
        }
        expect(best).toBeLessThan(0.01);
      }
    }
  });

  /* ---------------------------------------------------------------- */
  /* 5. Edge cases                                                    */
  /* ---------------------------------------------------------------- */
  it('handles empty export', () => {
    expect(buildComposedScore([], 'roads', 0, 1, makeOpts())).toEqual([]);
  });

  it('handles a single-trip export without NaN', () => {
    const one = [trips[0]];
    const evts = buildComposedScore(one, 'compass', one[0].t0, 1, { ...makeOpts(), durationSec: 8 });
    expect(evts.length).toBeGreaterThan(3);
    for (const e of evts) {
      expect(Number.isFinite(e.at)).toBe(true);
      expect(e.at).toBeGreaterThanOrEqual(0);
      expect(e.at).toBeLessThanOrEqual(8 + 0.01);
      expect(Number.isFinite(e.gain)).toBe(true);
    }
  });

  it('timbre context: city preset + city field → chime voice appears', () => {
    // Force a city field on the trips.
    const cityTrips = trips.map((t) => ({ ...t, city: 'Berlin', product: 'UberX' }));
    const evts = buildComposedScore(cityTrips, 'city', tMax, 1, makeOpts());
    const chimes = evts.filter((e) => e.kind === 'chime');
    expect(chimes.length).toBeGreaterThan(0);
  });

  it('timbre context: fare spike → arrival voice', () => {
    const spikeTrips = trips.map((t) => ({ ...t, fareRank: 0.95 }));
    const evts = buildComposedScore(spikeTrips, 'roads', tMax, 1, makeOpts());
    const arrivals = evts.filter((e) => e.kind === 'arrival');
    expect(arrivals.length).toBeGreaterThan(5);
  });
});
