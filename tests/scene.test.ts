import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import { cameraOf, crossesTrip, depthFor, parallaxModeFor, sceneFor } from '../src/app/scene';
import { loadArtBuilders } from '../src/render/artRuntime';
import { buildArtScene } from '../src/render/arttypes';

const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const tMax = Math.max(...trips.map((t) => t.t0));

beforeAll(async () => { await loadArtBuilders(); });

describe('app scene helpers (M5.0 extraction)', () => {
  it('sceneFor + cameraOf match the art registry build', () => {
    const scene = sceneFor('receipt', trips, tMax, 7);
    expect(scene).toEqual(buildArtScene('receipt', 0, trips, tMax, 7));
    const cam = cameraOf(scene);
    expect(cam).toEqual({ az: scene.camera.azimuthDeg, pol: scene.camera.polarDeg, dist: scene.camera.distanceMul });
  });

  it('parallax mode and depth mapping are preset-specific', () => {
    expect(parallaxModeFor('roads')).toBe('roads');
    expect(parallaxModeFor('city')).toBe('city');
    expect(parallaxModeFor('clock')).toBeNull();
    expect(depthFor('roads', [0, 0.21, 0])).toBeCloseTo(0.5, 10);
    expect(depthFor('roads', [0, 1, 0])).toBe(1);
    expect(depthFor('city', [0, -0.31, 0])).toBeCloseTo(-0.5, 10);
    expect(depthFor('receipt', [0, 0.5, 0])).toBe(0);
  });

  it('crossesTrip uses the (a, b] interval and ignores equal/empty spans', () => {
    const t = trips[0].t0;
    expect(crossesTrip(trips, t, t)).toBe(false);
    expect(crossesTrip(trips, t - 1, t)).toBe(true); // t0 is included at the upper bound
    expect(crossesTrip(trips, t, t + 1)).toBe(false); // t0 itself is not > lo
    expect(crossesTrip(trips, t + 1000, t - 1000)).toBe(true); // reverse scrub works
    expect(crossesTrip([], 0, 1000)).toBe(false);
  });
});
