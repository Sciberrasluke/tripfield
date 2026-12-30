/**
 * Phase 1B GROWTH world-form tests (replaces the old particle/delta/flock geometry tests).
 */
import { describe, expect, it } from 'vitest';
import type { Trip } from '../src/data/types';
import type { PresetScene } from '../src/render/types';
import {
  VOLUMETRIC_BLOOM_META, WEATHER_DELTA_META, FLOCK_META,
  volumetricBloom, weatherDelta, flock, type GrowthMeta,
} from '../src/render/families/growth';

function mkTrips(n: number): Trip[] {
  const out: Trip[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = Date.UTC(2024, 0, 1) + i * 3600000 * 6;
    out.push({
      t0, t1: t0 + 600000, lat0: 51.5, lng0: -0.1, lat1: 51.6, lng1: -0.05,
      km: 2 + (i % 30), fare: 8 + (i % 20), currency: 'GBP', provider: 'sample', product: 'Standard',
      city: i % 3 === 0 ? 'London' : i % 3 === 1 ? 'Paris' : 'Berlin',
      status: 'completed', cancelled: false, hour: i % 24, weekday: i % 7, month: 1 + (i % 12),
      minutes: 20, speedKmh: 22, bearing: (i * 37) % 360, fareRank: (i % 10) / 10,
    });
  }
  return out;
}

const BUILDERS: { name: string; world: string; build: (t: Trip[], c: number, s: number) => PresetScene; meta: GrowthMeta }[] = [
  { name: 'volumetricBloom', world: 'mycelialBloom', build: volumetricBloom, meta: VOLUMETRIC_BLOOM_META },
  { name: 'weatherDelta', world: 'particleOcean', build: weatherDelta, meta: WEATHER_DELTA_META },
  { name: 'flock', world: 'deepField', build: flock, meta: FLOCK_META },
];
const THREE = mkTrips(3);
const BIG = mkTrips(400);
const CUT = Math.max(...BIG.map((t) => t.t0));

describe('GROWTH world forms', () => {
  for (const { name, world, build, meta } of BUILDERS) {
    it(`${name} returns the ${world} world (no marks) with valid metadata`, () => {
      expect(meta.register).toBe('growth');
      expect(meta.material).toBe('world');
      expect(meta.needs.length).toBeGreaterThan(0);
      for (const trips of [THREE, BIG, []]) {
        const s = build(trips, CUT, 123);
        expect(s.world?.id, name).toBe(world);
        expect(s.material).toBe('world');
        expect(s.register).toBe('growth');
        expect(s.points).toBeUndefined();
        expect(s.lines).toBeUndefined();
        expect(s.world!.params.speed).toBeGreaterThan(0);
      }
    });
  }
  it('is deterministic in seed', () => {
    const a = flock(THREE, CUT, 999);
    const b = flock(THREE, CUT, 999);
    expect(a.world).toEqual(b.world);
  });
});
