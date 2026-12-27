import { describe, expect, it } from 'vitest';
import { applyDrag, clampCam, isDoubleTap, toNormalized } from '../src/render/controls';

describe('M2 controls helpers', () => {
  it('applyDrag orbits at 0.3 deg/px (az +=, pol -=), clamps, never mutates', () => {
    const cam = { az: 10, pol: 45, dist: 1 };
    expect(applyDrag(cam, 10, 0)).toEqual({ az: 13, pol: 45, dist: 1 });
    expect(applyDrag(cam, 0, 10)).toEqual({ az: 10, pol: 42, dist: 1 });
    expect(applyDrag(cam, -10, -10)).toEqual({ az: 7, pol: 48, dist: 1 });
    expect(cam).toEqual({ az: 10, pol: 45, dist: 1 });
    expect(applyDrag({ az: 350, pol: 2, dist: 2 }, 100, 20)).toEqual({ az: 20, pol: 0, dist: 2 });
    expect(applyDrag({ az: 0, pol: 84, dist: 2 }, 0, -20)).toEqual({ az: 0, pol: 85, dist: 2 });
  });

  it('clampCam is exported from controls too', () => {
    expect(clampCam({ az: -1, pol: 99, dist: 0 })).toEqual({ az: 359, pol: 85, dist: 0.35 });
  });

  it('isDoubleTap needs <= 300 ms and <= 30 px between taps', () => {
    const t0 = { t: 1000, x: 100, y: 100 };
    expect(isDoubleTap(null, t0)).toBe(false);
    expect(isDoubleTap(t0, { t: 1200, x: 100, y: 100 })).toBe(true);
    expect(isDoubleTap(t0, { t: 1300, x: 100, y: 100 })).toBe(true);
    expect(isDoubleTap(t0, { t: 1301, x: 100, y: 100 })).toBe(false);
    expect(isDoubleTap(t0, { t: 999, x: 100, y: 100 })).toBe(false);
    expect(isDoubleTap(t0, { t: 1100, x: 130, y: 100 })).toBe(true);
    expect(isDoubleTap(t0, { t: 1100, x: 130.01, y: 100 })).toBe(false);
    expect(isDoubleTap(t0, { t: 1100, x: 121.21, y: 121.21 })).toBe(true);
    expect(isDoubleTap(t0, { t: 1100, x: 121.22, y: 121.22 })).toBe(false);
  });

  it('toNormalized maps rect position to [-1,1] with right/down positive', () => {
    expect(toNormalized(50, 25, { left: 0, top: 0, width: 100, height: 50 })).toEqual({ nx: 0, ny: 0 });
    expect(toNormalized(100, 50, { left: 0, top: 0, width: 100, height: 50 })).toEqual({ nx: 1, ny: 1 });
    expect(toNormalized(0, 0, { left: 0, top: 0, width: 100, height: 50 })).toEqual({ nx: -1, ny: -1 });
    expect(toNormalized(75, 10, { left: 10, top: 5, width: 130, height: 10 })).toEqual({ nx: 0, ny: 0 });
  });
});
