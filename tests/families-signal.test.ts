/**
 * Phase 1B world-form tests (replaces the old chart-family tests).
 * SIGNAL forms now return full-screen world scenes (no marks); the world id/params are the payload.
 */
import { describe, expect, it } from 'vitest';
import type { Trip } from '../src/data/types';
import type { PresetScene } from '../src/render/types';
import { dataRain, luminousField, circuit } from '../src/render/families/signal';

function trip(over: Partial<Trip> = {}): Trip {
  return {
    t0: 1700000000000, t1: 1700000900000, lat0: 51.5, lng0: -0.1, lat1: 51.51, lng1: -0.09,
    km: 5.2, fare: 12.5, currency: 'GBP', provider: 'uber', product: 'UberX', city: 'London',
    status: 'completed', cancelled: false, hour: 9, weekday: 2, month: 6, minutes: 15,
    speedKmh: 20.8, bearing: 45, fareRank: 0.5, ...over,
  };
}

function checkWorld(s: PresetScene, id: string): void {
  expect(s.world, `${id}: world present`).toBeDefined();
  expect(s.world!.id, `${id}: world id`).toBe(id);
  expect(s.material).toBe('world');
  expect(s.register).toBe('signal');
  expect(s.points).toBeUndefined();
  expect(s.lines).toBeUndefined();
  expect(s.glyphs).toBeUndefined();
  expect(s.world!.params.energy).toBeGreaterThanOrEqual(0);
  expect(s.world!.params.energy).toBeLessThanOrEqual(1);
  expect(s.world!.params.density).toBeGreaterThanOrEqual(0);
  expect(s.world!.params.density).toBeLessThanOrEqual(1);
}

const CUT = 1700100000000;
const trips = [
  trip({ t0: 1700000000000, km: 3.2, city: 'London' }),
  trip({ t0: 1700036000000, km: 12.8, city: 'Manchester' }),
  trip({ t0: 1700072000000, km: 45.1, city: 'Edinburgh', hour: 22 }),
];

describe('SIGNAL world forms', () => {
  it('dataRain is the ASCII VOID world', () => {
    checkWorld(dataRain.build(trips, CUT, 42), 'asciiVoid');
    expect(dataRain.meta.material).toBe('world');
  });
  it('luminousField is the IKEDA TUNNEL world', () => {
    checkWorld(luminousField.build(trips, CUT, 42), 'ikedaTunnel');
  });
  it('circuit is the VECTOR STORM world', () => {
    checkWorld(circuit.build(trips, CUT, 42), 'vectorStorm');
  });
  it('is deterministic in seed and still returns a valid scene with zero trips', () => {
    const a = dataRain.build(trips, CUT, 99);
    const b = dataRain.build(trips, CUT, 99);
    expect(a.world).toEqual(b.world);
    const empty = luminousField.build([], CUT, 7);
    checkWorld(empty, 'ikedaTunnel');
  });
});
