/**
 * Phase 1B PLACE world-form tests (replaces the old plinth/skyline geometry tests).
 */
import { describe, expect, it } from 'vitest';
import type { Trip } from '../src/data/types';
import { buildGroundTerrain, buildHorizonCity, groundTerrainMeta, horizonCityMeta } from '../src/render/families/place';

function trips(): Trip[] {
  const out: Trip[] = [];
  for (let i = 0; i < 12; i++) {
    const t0 = 1_700_000_000_000 + i * 600_000;
    out.push({
      t0, t1: t0 + 30000, lat0: 51.5, lng0: -0.1, lat1: 51.52, lng1: -0.08,
      km: 3 + i * 0.5, fare: 8 + i, currency: 'GBP', provider: 'uber', product: 'UberX',
      city: i % 2 ? 'London' : 'Kuala Lumpur', status: 'completed', cancelled: false,
      hour: 9 + (i % 8), weekday: i % 7, month: 3, minutes: 15, speedKmh: 20, bearing: 90, fareRank: 0.4,
    });
  }
  return out;
}

const CUT = Infinity;

describe('PLACE world forms', () => {
  it('groundTerrain is the TERRA INCOGNITA world', () => {
    const s = buildGroundTerrain(trips(), CUT, 42);
    expect(s.world?.id).toBe('terraIncognita');
    expect(s.register).toBe('place');
    expect(s.material).toBe('world');
    expect(s.points).toBeUndefined();
    expect(groundTerrainMeta.register).toBe('place');
    expect(groundTerrainMeta.material).toBe('world');
  });

  it('horizonCity is the AURORA FRONT world', () => {
    const s = buildHorizonCity(trips(), CUT, 42);
    expect(s.world?.id).toBe('auroraFront');
    expect(s.register).toBe('place');
    expect(s.material).toBe('world');
    expect(horizonCityMeta.register).toBe('place');
  });

  it('is deterministic in seed and works with no trips', () => {
    expect(buildGroundTerrain(trips(), CUT, 1234).world).toEqual(buildGroundTerrain(trips(), CUT, 1234).world);
    expect(buildGroundTerrain([], CUT, 42).world?.id).toBe('terraIncognita');
    expect(buildHorizonCity([], CUT, 42).world?.id).toBe('auroraFront');
  });
});
