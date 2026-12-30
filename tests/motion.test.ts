import { describe, expect, it } from 'vitest';
import { motionFor, MOTION_NONE } from '../src/render/motion';

describe('per-art-type motion profiles', () => {
  it('FIELD LOG never moves', () => {
    expect(motionFor('fieldlog', 'receipt')).toEqual(MOTION_NONE);
  });
  it('spatial data forms stay anchored (spin/grow only, no drift/bob)', () => {
    for (const [id, preset] of [
      ['bloomclock', 'clock'], ['phyllotaxis', 'clock'], ['rings', 'odo'], ['ringcount', 'odo'],
      ['heliotrope', 'compass'], ['canopy', 'city'], ['weatherDelta', 'city'],
      ['glasshouseDome', 'city'], ['signalGarden', 'compass'], ['seedOrbit', 'odo'],
    ] as const) {
      const m = motionFor(id, preset);
      expect(m.drift, `${id} drift`).toBe(0);
      expect(m.bob, `${id} bob`).toBe(0);
      expect(m.spin, `${id} spin`).toBeGreaterThan(0);
      expect(m.grow, `${id} grow`).toBeGreaterThan(0);
    }
  });
  it('free flora on ROOTS can sway/drift as whole plants', () => {
    for (const id of ['vine', 'grassway', 'fern', 'seedfall', 'lily']) {
      const m = motionFor(id, 'roads');
      expect(m.drift, id).toBeGreaterThan(0);
      expect(m.spin, id).toBeGreaterThan(0);
    }
  });
  it('typographic forms barely move', () => {
    const m = motionFor('fieldnotes', 'roads');
    expect(m.spin).toBeLessThan(0.03);
    expect(m.drift).toBe(0);
  });
});
