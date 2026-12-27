import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { derive } from '../src/data/derive';
import { loadTrips } from '../src/data/index';
import { TIMEFRAME_IDS, selectTimeframe, timeframeCutoff } from '../src/data/timeframe';
import type { Trip, TripBase } from '../src/data/types';
import { initialPreset } from '../src/render/preset';
import { createInitialState, createStore, maxT0, presetCamera, reduce } from '../src/app/store';
import type { AppState } from '../src/app/store';

const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const tMax = Math.max(...trips.map((t) => t.t0));
const tMin = Math.min(...trips.map((t) => t.t0));

describe('M4 store', () => {
  it('createInitialState has the B.6 defaults and keeps the seed', () => {
    const s = createInitialState(123456789);
    expect(s).toEqual({
      phase: 'boot', trips: [], allTrips: [], timeframe: 'all', presetId: 'roads', restorePreset: null, cutoff: 0,
      camera: { az: 0, pol: 0, dist: 1 },
      seed: 123456789, sound: false, led: false, sheet: null, errorKind: null,
    });
  });

  it('LOADED enters piece, picks roads + tMax cutoff + the preset default camera', () => {
    const s0 = createInitialState(42);
    const s1 = reduce(s0, { type: 'LOADED', trips });
    expect(s1).not.toBe(s0);
    expect(s0.phase).toBe('boot');
    expect(s1.phase).toBe('piece');
    expect(s1.trips).toBe(trips);
    expect(s1.presetId).toBe('roads');
    expect(s1.cutoff).toBe(tMax);
    expect(s1.camera).toEqual(presetCamera(trips, 'roads', tMax, 42));
    expect(s1.errorKind).toBeNull();
    expect(s1.sheet).toBeNull();

    const pickupOnly: Trip[] = [{ ...trips[0], lat1: null, lng1: null }];
    const s2 = reduce(s1, { type: 'LOADED', trips: pickupOnly });
    expect(s2.presetId).toBe('city');
    expect(s2.camera).toEqual(presetCamera(pickupOnly, 'city', pickupOnly[0].t0, 42));

    const noCoords: Trip[] = [{ ...trips[0], lat0: null, lng0: null, lat1: null, lng1: null }];
    const s3 = reduce(s1, { type: 'LOADED', trips: noCoords });
    expect(s3.presetId).toBe('clock');
    expect(s3.camera).toEqual(presetCamera(noCoords, 'clock', noCoords[0].t0, 42));

    const datesOnly: Trip[] = [{ ...trips[0], lat0: null, lng0: null, lat1: null, lng1: null, km: null, fare: null }];
    const s4 = reduce(s1, { type: 'LOADED', trips: datesOnly });
    expect(s4.presetId).toBe('receipt');
    expect(s4.cutoff).toBe(datesOnly[0].t0);
  });

  it('LOADED refuses an empty trip list with no-trips; SET_PRESET ignores unavailable views', () => {
    const s0 = createInitialState(7);
    const empty = reduce(s0, { type: 'LOADED', trips: [] });
    expect(empty.phase).toBe('error');
    expect(empty.errorKind).toBe('no-trips');
    expect(empty.trips).toEqual([]);

    const datesOnly: Trip[] = [{ ...trips[0], lat0: null, lng0: null, lat1: null, lng1: null, km: null }];
    const loaded = reduce(s0, { type: 'LOADED', trips: datesOnly });
    expect(loaded.presetId).toBe('receipt');
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo'] as const) {
      expect(reduce(loaded, { type: 'SET_PRESET', id }).presetId).toBe('receipt');
    }
    expect(reduce(loaded, { type: 'SET_PRESET', id: 'receipt' }).presetId).toBe('receipt');
    expect(reduce(loaded, { type: 'SET_CUTOFF', ms: Number.NaN }).cutoff).toBe(loaded.cutoff);
  });

  it('RESTORE enters piece with shared preset, camera, cutoff, seed and falls back when unavailable', () => {
    const s0 = createInitialState(424242);
    const mid = Math.round((tMin + tMax) / 2);
    const cam = { az: 123.45, pol: 42, dist: 2.5 };
    const restored = reduce(s0, { type: 'RESTORE', trips, presetId: 'odo', camera: cam, cutoff: mid });
    expect(restored.phase).toBe('piece');
    expect(restored.presetId).toBe('odo');
    expect(restored.camera.az).toBeCloseTo(cam.az, 10);
    expect(restored.camera.pol).toBe(cam.pol);
    expect(restored.camera.dist).toBe(cam.dist);
    expect(restored.cutoff).toBe(mid);
    expect(restored.seed).toBe(424242);
    expect(restored.errorKind).toBeNull();

    expect(reduce(s0, { type: 'RESTORE', trips, presetId: 'receipt', camera: cam, cutoff: tMax + 9999 }).cutoff).toBe(tMax);
    expect(reduce(s0, { type: 'RESTORE', trips, presetId: 'receipt', camera: cam, cutoff: tMin - 9999 }).cutoff).toBe(tMin);

    const noCoords: Trip[] = [{ ...trips[0], lat0: null, lng0: null, lat1: null, lng1: null }];
    const fallback = reduce(s0, { type: 'RESTORE', trips: noCoords, presetId: 'roads', camera: cam, cutoff: noCoords[0].t0 });
    expect(fallback.presetId).toBe('clock');
    expect(fallback.camera).toEqual(presetCamera(noCoords, 'clock', noCoords[0].t0, 424242));

    const empty = reduce(s0, { type: 'RESTORE', trips: [], presetId: 'roads', camera: cam, cutoff: 0 });
    expect(empty.phase).toBe('error');
    expect(empty.errorKind).toBe('no-trips');
  });

  it('FAILED / PARSING switch phase and error kind', () => {
    const s0 = createInitialState(1);
    const p = reduce(s0, { type: 'PARSING' });
    expect(p.phase).toBe('parsing');
    const f = reduce(p, { type: 'FAILED', kind: 'not-uber' });
    expect(f.phase).toBe('error');
    expect(f.errorKind).toBe('not-uber');
    expect(f.sheet).toBeNull();
    const ok = reduce(f, { type: 'LOADED', trips });
    expect(ok.phase).toBe('piece');
    expect(ok.errorKind).toBeNull();
  });

  it('SET_PRESET updates presetId + default camera, keeps cutoff, and allows every available view', () => {
    const loaded = reduce(createInitialState(7), { type: 'LOADED', trips });
    for (const id of ['city', 'compass', 'clock', 'odo', 'receipt', 'roads'] as const) {
      const next = reduce(loaded, { type: 'SET_PRESET', id });
      expect(next.presetId).toBe(id);
      expect(next.cutoff).toBe(loaded.cutoff);
      expect(next.camera).toEqual(presetCamera(trips, id, loaded.cutoff, 7));
      expect(loaded.presetId).toBe('roads');
    }
  });

  it('SET_CUTOFF clamps to the trip time range', () => {
    const loaded = reduce(createInitialState(7), { type: 'LOADED', trips });
    const mid = Math.round((tMin + tMax) / 2);
    expect(reduce(loaded, { type: 'SET_CUTOFF', ms: mid }).cutoff).toBe(mid);
    expect(reduce(loaded, { type: 'SET_CUTOFF', ms: tMin - 999 }).cutoff).toBe(tMin);
    expect(reduce(loaded, { type: 'SET_CUTOFF', ms: tMax + 999 }).cutoff).toBe(tMax);
    const boot = reduce(createInitialState(7), { type: 'SET_CUTOFF', ms: 55 });
    expect(boot.cutoff).toBe(55);
  });

  it('SET_CAMERA clamps; sound/led/sheet actions behave', () => {
    const loaded = reduce(createInitialState(7), { type: 'LOADED', trips });
    expect(reduce(loaded, { type: 'SET_CAMERA', cam: { az: -10, pol: 120, dist: 9 } }).camera).toEqual({ az: 350, pol: 85, dist: 4 });
    expect(reduce(loaded, { type: 'SET_SOUND', on: true }).sound).toBe(true);
    expect(reduce(loaded, { type: 'SET_SOUND', on: true }).sound).toBe(true);
    expect(reduce(loaded, { type: 'SET_LED', on: true }).led).toBe(true);
    const opened = reduce(loaded, { type: 'OPEN_SHEET', name: 'more' });
    expect(opened.sheet).toBe('more');
    expect(reduce(opened, { type: 'CLOSE_SHEET' }).sheet).toBeNull();
  });

  it('RESET returns to boot with the same seed; reduce is pure', () => {
    const s0 = createInitialState(99);
    const loaded = reduce(s0, { type: 'LOADED', trips });
    const dirty = reduce(loaded, { type: 'SET_LED', on: true });
    const reset = reduce(dirty, { type: 'RESET' });
    expect(reset).toEqual(createInitialState(99));
    expect(reset.phase).toBe('boot');
    expect(reset.trips).toEqual([]);
    expect(s0.trips).toEqual([]);
  });

  it('createStore notifies subscribers, unsubscribes, and ignores no-op states', () => {
    const store = createStore(5);
    expect(store.get().seed).toBe(5);
    const seen: AppState[] = [];
    const off = store.subscribe((s) => seen.push(s));
    store.dispatch({ type: 'SET_SOUND', on: true });
    expect(seen).toHaveLength(1);
    expect(store.get().sound).toBe(true);
    store.dispatch({ type: 'LOADED', trips });
    expect(seen).toHaveLength(2);
    expect(store.get().phase).toBe('piece');
    off();
    store.dispatch({ type: 'SET_LED', on: true });
    expect(seen).toHaveLength(2);
    expect(store.get().led).toBe(true);
  });

  it('rejects prototype keys as preset ids in RESTORE and SET_PRESET', () => {
    const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
    const s0 = createInitialState(5);
    for (const bad of ['toString', '__proto__', 'constructor', 'hasOwnProperty']) {
      const r = reduce(s0, {
        type: 'RESTORE', trips, presetId: bad as never,
        camera: { az: 0, pol: 20, dist: 2 }, cutoff: trips[0].t0,
      });
      expect(r.phase).toBe('piece');
      expect(['roads', 'city', 'clock', 'odo', 'compass', 'receipt']).toContain(r.presetId);
      expect(r.presetId).not.toBe(bad);
    }
    const loaded = reduce(s0, { type: 'LOADED', trips });
    for (const bad of ['toString', '__proto__', 'constructor']) {
      expect(() => reduce(loaded, { type: 'SET_PRESET', id: bad as never })).not.toThrow();
      expect(reduce(loaded, { type: 'SET_PRESET', id: bad as never }).presetId).toBe(loaded.presetId);
    }
  });

  it('RESTORE resets sound and LED off', () => {
    const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
    let s = createInitialState(5);
    s = reduce(s, { type: 'LOADED', trips });
    s = reduce(s, { type: 'SET_SOUND', on: true });
    s = reduce(s, { type: 'SET_LED', on: true });
    const r = reduce(s, {
      type: 'RESTORE', trips, presetId: 'roads',
      camera: { az: 10, pol: 20, dist: 2.4 }, cutoff: trips[0].t0,
    });
    expect(r.sound).toBe(false);
    expect(r.led).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Timeframe controls: allTrips, timeframe, SET_TIMEFRAME              */
/* ------------------------------------------------------------------ */

const utc = (y: number, m: number, d: number, h = 0, min = 0): number => Date.UTC(y, m - 1, d, h, min);

function base(t0: number, overrides: Partial<TripBase> = {}): TripBase {
  return {
    t0, t1: t0 + 25 * 60_000,
    lat0: 3.1466, lng0: 101.695, lat1: 3.162, lng1: 101.712,
    km: 8.4, fare: 12, currency: 'MYR',
    provider: 'uber', product: 'UberX', city: 'Kuala Lumpur', status: 'completed', cancelled: false,
    ...overrides,
  };
}

/**
 * Spans more than 18 months, newest = 31 Aug 2024 12:00 UTC:
 * 6m cutoff = 29 Feb 2024 12:00 UTC, 1y cutoff = 31 Aug 2023 12:00 UTC.
 */
const wide: Trip[] = derive([
  base(utc(2023, 1, 10), { fare: 10 }), // older than 1y
  base(utc(2023, 9, 5), { fare: 20 }), // inside 1y, outside 6m
  base(utc(2024, 4, 2), { fare: 30 }), // inside 6m
  base(utc(2024, 8, 31, 12), { fare: 40 }), // newest
]);
const wideMax = maxT0(wide);
const WIDE_6M = [utc(2024, 4, 2), utc(2024, 8, 31, 12)];
const WIDE_1Y = [utc(2023, 9, 5), utc(2024, 4, 2), utc(2024, 8, 31, 12)];

describe('store timeframe', () => {
  it('LOADED/RESTORE set allTrips and reset to all time; FAILED/RESET/empty loads clear them', () => {
    const loaded = reduce(createInitialState(42), { type: 'LOADED', trips: wide });
    expect(loaded.timeframe).toBe('all');
    expect(loaded.allTrips).toBe(wide);
    expect(loaded.trips).toBe(wide);

    const six = reduce(loaded, { type: 'SET_TIMEFRAME', id: '6m' });
    expect(six.timeframe).toBe('6m');
    expect(six.allTrips).toBe(wide);
    expect(six.trips).not.toBe(wide);

    const reloaded = reduce(six, { type: 'LOADED', trips: wide });
    expect(reloaded.timeframe).toBe('all');
    expect(reloaded.trips).toBe(wide);
    expect(reloaded.allTrips).toBe(wide);

    const restored = reduce(six, {
      type: 'RESTORE', trips: wide, presetId: 'roads', camera: { az: 0, pol: 20, dist: 2 }, cutoff: wideMax,
    });
    expect(restored.timeframe).toBe('all');
    expect(restored.allTrips).toBe(wide);
    expect(restored.trips).toBe(wide);

    const failed = reduce(six, { type: 'FAILED', kind: 'not-uber' });
    expect(failed.timeframe).toBe('all');
    expect(failed.allTrips).toEqual([]);
    expect(failed.trips).toEqual([]);
    expect(failed.cutoff).toBe(0);
    expect(failed.camera).toEqual({ az: 0, pol: 0, dist: 1 });

    const contextRestored = reduce(six, {
      type: 'RESTORE', trips: six.trips, allTrips: wide, timeframe: '6m',
      presetId: six.presetId, camera: six.camera, cutoff: six.cutoff,
    });
    expect(contextRestored.timeframe).toBe('6m');
    expect(contextRestored.allTrips).toBe(wide);
    expect(contextRestored.trips).toBe(six.trips);
    expect(contextRestored.cutoff).toBe(six.cutoff);

    const reset = reduce(six, { type: 'RESET' });
    expect(reset.timeframe).toBe('all');
    expect(reset.allTrips).toEqual([]);

    const emptyLoad = reduce(six, { type: 'LOADED', trips: [] });
    expect(emptyLoad.phase).toBe('error');
    expect(emptyLoad.timeframe).toBe('all');
    expect(emptyLoad.allTrips).toEqual([]);

    const emptyRestore = reduce(six, {
      type: 'RESTORE', trips: [], presetId: 'roads', camera: { az: 0, pol: 20, dist: 2 }, cutoff: 0,
    });
    expect(emptyRestore.phase).toBe('error');
    expect(emptyRestore.timeframe).toBe('all');
    expect(emptyRestore.allTrips).toEqual([]);
  });

  it('SET_TIMEFRAME filters trips, keeps the current view, and resets cutoff/camera only', () => {
    let s = reduce(createInitialState(7), { type: 'LOADED', trips: wide });
    s = reduce(s, { type: 'SET_SOUND', on: true });
    s = reduce(s, { type: 'SET_LED', on: true });
    s = reduce(s, { type: 'OPEN_SHEET', name: 'more' });

    const six = reduce(s, { type: 'SET_TIMEFRAME', id: '6m' });
    expect(six.timeframe).toBe('6m');
    expect(six.allTrips).toBe(wide);
    expect(six.trips).toEqual(selectTimeframe(wide, '6m'));
    expect(six.trips.map((t) => t.t0)).toEqual(WIDE_6M);
    expect(six.cutoff).toBe(maxT0(six.trips));
    expect(six.cutoff).toBe(wideMax);
    expect(six.presetId).toBe('roads');
    expect(six.camera).toEqual(presetCamera(six.trips, 'roads', six.cutoff, 7));
    // sheet/sound/led are left untouched by the action itself
    expect(six.sheet).toBe('more');
    expect(six.sound).toBe(true);
    expect(six.led).toBe(true);
    // previous state is unchanged
    expect(s.timeframe).toBe('all');
    expect(s.trips).toBe(wide);

    const one = reduce(six, { type: 'SET_TIMEFRAME', id: '1y' });
    expect(one.timeframe).toBe('1y');
    expect(one.trips.map((t) => t.t0)).toEqual(WIDE_1Y);
    expect(one.cutoff).toBe(wideMax);
    expect(one.presetId).toBe('roads');
    expect(one.camera).toEqual(presetCamera(one.trips, 'roads', wideMax, 7));
    expect(one.sheet).toBe('more');
    expect(one.sound).toBe(true);
    expect(one.led).toBe(true);
  });

  it('SET_TIMEFRAME matches selectTimeframe, keeps cutoff at the active max, and recomputes fareRank', () => {
    const loaded = reduce(createInitialState(9), { type: 'LOADED', trips: wide });
    for (const id of TIMEFRAME_IDS) {
      const next = reduce(loaded, { type: 'SET_TIMEFRAME', id });
      const expected = selectTimeframe(wide, id) as Trip[];
      expect(next.timeframe).toBe(id);
      expect(next.trips).toEqual(expected);
      expect(next.cutoff).toBe(maxT0(next.trips));
      expect(next.cutoff).toBe(wideMax); // newest trip always survives
      expect(next.allTrips).toBe(wide);
      expect(next.camera).toEqual(presetCamera(next.trips, next.presetId, next.cutoff, 9));
      const cutoff = timeframeCutoff(wide, id);
      if (cutoff === null) {
        expect(id).toBe('all');
        expect(next.trips).toBe(wide);
      } else {
        expect(next.trips.every((t) => t.t0 >= cutoff)).toBe(true);
      }
    }
    const six = reduce(loaded, { type: 'SET_TIMEFRAME', id: '6m' });
    // Fares 30, 40 in the 6m subset: ranks recomputed inside the subset, not inherited.
    expect(six.trips.map((t) => t.fareRank)).toEqual([0.25, 0.75]);
    expect(loaded.trips.map((t) => t.fareRank)).toEqual([0.125, 0.375, 0.625, 0.875]);
  });

  it('SET_TIMEFRAME falls back to the initial view when the current view is unavailable in the subset', () => {
    // Older trip has full coordinates, so the full export opens on ROADS.
    const rowsNoCoords: Trip[] = derive([
      base(utc(2023, 1, 10)),
      base(utc(2024, 8, 31, 12), { lat0: null, lng0: null, lat1: null, lng1: null }),
    ]);
    const loadedA = reduce(createInitialState(13), { type: 'LOADED', trips: rowsNoCoords });
    expect(loadedA.presetId).toBe('roads');
    const sixA = reduce(loadedA, { type: 'SET_TIMEFRAME', id: '6m' });
    expect(sixA.trips).toHaveLength(1);
    expect(sixA.presetId).toBe(initialPreset(sixA.trips));
    expect(sixA.presetId).toBe('clock'); // km present, no coordinates
    expect(sixA.camera).toEqual(presetCamera(sixA.trips, sixA.presetId, sixA.cutoff, 13));
    // ROADS is not offered for the subset any more.
    expect(reduce(sixA, { type: 'SET_PRESET', id: 'roads' }).presetId).toBe('clock');

    // Returning to All time restores the view the timeframe had hidden.
    const backA = reduce(sixA, { type: 'SET_TIMEFRAME', id: 'all' });
    expect(backA.timeframe).toBe('all');
    expect(backA.presetId).toBe('roads');
    expect(backA.restorePreset).toBeNull();

    // A manual view choice while fallback is active replaces the remembered view.
    const manualA = reduce(sixA, { type: 'SET_PRESET', id: 'receipt' });
    expect(manualA.restorePreset).toBeNull();
    expect(reduce(manualA, { type: 'SET_TIMEFRAME', id: 'all' }).presetId).toBe('receipt');

    // Subset keeps only dates: falls back to RECEIPT and notifies nothing else.
    const rowsDatesOnly: Trip[] = derive([
      base(utc(2023, 1, 10)),
      base(utc(2024, 8, 31, 12), { lat0: null, lng0: null, lat1: null, lng1: null, km: null, fare: null }),
    ]);
    const loadedB = reduce(createInitialState(13), { type: 'LOADED', trips: rowsDatesOnly });
    expect(loadedB.presetId).toBe('roads');
    const sixB = reduce(loadedB, { type: 'SET_TIMEFRAME', id: '6m' });
    expect(sixB.presetId).toBe(initialPreset(sixB.trips));
    expect(sixB.presetId).toBe('receipt');
    expect(sixB.camera).toEqual(presetCamera(sixB.trips, 'receipt', sixB.cutoff, 13));
  });

  it('ignores invalid ids, the same id, and empty sources', () => {
    const boot = createInitialState(3);
    expect(reduce(boot, { type: 'SET_TIMEFRAME', id: '6m' })).toBe(boot);

    const loaded = reduce(boot, { type: 'LOADED', trips: wide });
    expect(reduce(loaded, { type: 'SET_TIMEFRAME', id: 'all' })).toBe(loaded);
    for (const bad of ['2y', '12m', '', 'ALL', ' all', 'toString', '__proto__', 'constructor', 'hasOwnProperty', null, undefined, 6, true]) {
      expect(reduce(loaded, { type: 'SET_TIMEFRAME', id: bad as never })).toBe(loaded);
    }
    expect(() => reduce(loaded, { type: 'SET_TIMEFRAME', id: '2y' as never })).not.toThrow();

    const six = reduce(loaded, { type: 'SET_TIMEFRAME', id: '6m' });
    expect(reduce(six, { type: 'SET_TIMEFRAME', id: '6m' })).toBe(six);

    const failed = reduce(loaded, { type: 'FAILED', kind: 'corrupt' });
    expect(reduce(failed, { type: 'SET_TIMEFRAME', id: '1y' })).toBe(failed);
    expect(() => reduce(boot, { type: 'SET_TIMEFRAME', id: '1y' })).not.toThrow();
  });

  it('round-trips all -> 6m -> 1y -> all losslessly and deterministically', () => {
    const loaded = reduce(createInitialState(11), { type: 'LOADED', trips: wide });
    const six = reduce(loaded, { type: 'SET_TIMEFRAME', id: '6m' });
    const one = reduce(six, { type: 'SET_TIMEFRAME', id: '1y' });
    const back = reduce(one, { type: 'SET_TIMEFRAME', id: 'all' });

    expect(back.timeframe).toBe('all');
    expect(back.trips).toBe(wide);
    expect(back.allTrips).toBe(wide);
    expect(back.cutoff).toBe(loaded.cutoff);
    expect(back.presetId).toBe(loaded.presetId);
    expect(back.camera).toEqual(loaded.camera);

    const sixAgain = reduce(back, { type: 'SET_TIMEFRAME', id: '6m' });
    expect(sixAgain.trips).toEqual(six.trips);
    expect(sixAgain.trips.map((t) => t.fareRank)).toEqual(six.trips.map((t) => t.fareRank));
    expect(sixAgain.cutoff).toBe(six.cutoff);
    expect(sixAgain.camera).toEqual(six.camera);
    expect(sixAgain.presetId).toBe(six.presetId);

    const fresh = reduce(reduce(createInitialState(11), { type: 'LOADED', trips: wide }), { type: 'SET_TIMEFRAME', id: '1y' });
    expect(fresh.trips).toEqual(one.trips);
    expect(fresh.cutoff).toBe(one.cutoff);
    expect(fresh.camera).toEqual(one.camera);
  });

  it('keeps every trip when the range covers the whole export', () => {
    const tight: Trip[] = derive([
      base(utc(2024, 7, 1), { fare: 5 }),
      base(utc(2024, 8, 31, 12), { fare: 15 }),
    ]);
    const loaded = reduce(createInitialState(5), { type: 'LOADED', trips: tight });
    const one = reduce(loaded, { type: 'SET_TIMEFRAME', id: '1y' });
    expect(one.timeframe).toBe('1y');
    expect(one.trips).toHaveLength(2);
    expect(one.trips.map((t) => t.t0)).toEqual(tight.map((t) => t.t0));
    expect(one.trips).toEqual(derive(tight));
    expect(one.trips.map((t) => t.fareRank)).toEqual(tight.map((t) => t.fareRank));
    expect(one.cutoff).toBe(maxT0(tight));

    const six = reduce(loaded, { type: 'SET_TIMEFRAME', id: '6m' });
    expect(six.trips).toHaveLength(2);
    expect(six.trips.map((t) => t.t0)).toEqual(tight.map((t) => t.t0));

    const back = reduce(six, { type: 'SET_TIMEFRAME', id: 'all' });
    expect(back.trips).toBe(tight);
  });

  it('notifies store subscribers on a real timeframe change and stays quiet on ignored ones', () => {
    const store = createStore(21);
    store.dispatch({ type: 'LOADED', trips: wide });
    const seen: AppState[] = [];
    store.subscribe((s) => seen.push(s));

    store.dispatch({ type: 'SET_TIMEFRAME', id: 'all' });
    expect(seen).toHaveLength(0);

    store.dispatch({ type: 'SET_TIMEFRAME', id: '6m' });
    expect(seen).toHaveLength(1);
    expect(store.get().timeframe).toBe('6m');
    expect(store.get().trips).toHaveLength(2);

    store.dispatch({ type: 'SET_TIMEFRAME', id: '6m' });
    expect(seen).toHaveLength(1);

    store.dispatch({ type: 'SET_TIMEFRAME', id: '1y' });
    expect(seen).toHaveLength(2);
    expect(store.get().trips).toHaveLength(3);
  });
});
