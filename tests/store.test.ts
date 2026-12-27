import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import type { Trip } from '../src/data/types';
import { createInitialState, createStore, presetCamera, reduce } from '../src/app/store';
import type { AppState } from '../src/app/store';

const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const tMax = Math.max(...trips.map((t) => t.t0));
const tMin = Math.min(...trips.map((t) => t.t0));

describe('M4 store', () => {
  it('createInitialState has the B.6 defaults and keeps the seed', () => {
    const s = createInitialState(123456789);
    expect(s).toEqual({
      phase: 'boot', trips: [], presetId: 'roads', cutoff: 0, camera: { az: 0, pol: 0, dist: 1 },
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
