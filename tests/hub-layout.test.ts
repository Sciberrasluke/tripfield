import { describe, expect, it } from 'vitest';
import { hubCrowding, relaxSceneCrowding, spreadEndpoints, type EndpointAnchor } from '../src/render/clusterLayout';
import { buildArtScene, ART_TYPES } from '../src/render/arttypes';
import { demoTrips } from '../src/dev/demoTrips';

function anchor(x: number, z: number, scale = 1): EndpointAnchor {
  return { panel: 0, x, z, scale, minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
}

describe('hub / corridor endpoint de-overlap', () => {
  it('leaves sparse endpoints untouched', () => {
    const res = spreadEndpoints([anchor(0.1, 0.2), anchor(-0.4, 0.6), null]);
    expect(res.pts).toEqual([[0.1, 0.2], [-0.4, 0.6], null]);
    expect(res.counts).toEqual([1, 1, 1]);
  });
  it('spreads coincident hub endpoints on a bounded golden-angle disc', () => {
    const anchors = Array.from({ length: 70 }, () => anchor(0.35, -0.2));
    const res = spreadEndpoints(anchors);
    expect(res.counts.every((c) => c === 70)).toBe(true);
    const pts = res.pts as [number, number][];
    const keys = new Set(pts.map(([x, z]) => `${x.toFixed(4)},${z.toFixed(4)}`));
    expect(keys.size).toBe(70);
    let minR = Infinity, maxR = 0, minSep = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i];
      expect(x).toBeGreaterThanOrEqual(-1); expect(x).toBeLessThanOrEqual(1);
      expect(z).toBeGreaterThanOrEqual(-1); expect(z).toBeLessThanOrEqual(1);
      const r = Math.hypot(x - 0.35, z + 0.2);
      minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      for (let j = i + 1; j < pts.length; j++) minSep = Math.min(minSep, Math.hypot(x - pts[j][0], z - pts[j][1]));
    }
    expect(maxR).toBeGreaterThan(0.15);
    expect(minSep).toBeGreaterThan(0.01);
    expect(minR).toBeLessThan(maxR);
  });
  it('crowded hubs shrink and dim individual flowers', () => {
    const solo = hubCrowding(1), hub = hubCrowding(70);
    expect(hub.size).toBeLessThan(solo.size);
    expect(hub.bright).toBeLessThan(solo.bright);
    expect(hub.size).toBeGreaterThan(0.4);
  });
  it('generic scene pass spreads whole objects that share a centroid and dims them', () => {
    // three rides with two points each, all sitting on the same spot
    const positions = new Float32Array(6 * 3);
    const times = new Float32Array(6);
    const bright = new Float32Array(6).fill(1);
    for (let i = 0; i < 6; i++) { times[i] = i < 2 ? 1000 : i < 4 ? 2000 : 3000; positions[i * 3 + 1] = 0.2; }
    const scene = {
      points: { positions, times, bright },
      bounds: { min: [-1, 0, -1], max: [1, 1, 1] } as { min: [number, number, number]; max: [number, number, number] },
    };
    relaxSceneCrowding(scene);
    const centers = [0, 2, 4].map((i) => [positions[i * 3], positions[i * 3 + 2]] as const);
    const spread = Math.hypot(centers[0][0] - centers[1][0], centers[0][1] - centers[1][1]);
    expect(spread).toBeGreaterThan(0.02);
    // vertices within one object moved together (shape preserved)
    expect(positions[0]).toBe(positions[3]);
    expect(positions[2]).toBe(positions[5]);
    expect(bright[0]).toBeLessThan(1);
  });
  it('every art type stays finite on a small hub export', () => {
    const trips = demoTrips('commuter').slice(0, 12);
    const cutoff = Math.max(...trips.map((t) => t.t0));
    for (const preset of ['roads', 'city', 'compass', 'clock', 'odo'] as const) {
      for (let idx = 0; idx < ART_TYPES[preset].length; idx++) {
        const art = ART_TYPES[preset][idx];
        const scene = buildArtScene(preset, idx, trips, cutoff, 7);
        for (const arr of [scene.points?.positions, scene.lines?.ends, scene.glyphs?.centers]) {
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) expect(Number.isFinite(arr[i]), `${preset}/${art.id}`).toBe(true);
        }
      }
    }
  }, 45000);
  it('ROOTWORK and GRASSWAY produce finite, bounded geometry on the hub commuter export', () => {
    const trips = demoTrips('commuter');
    const cutoff = Math.max(...trips.map((t) => t.t0));
    for (const id of ['rootwork', 'grassway']) {
      const idx = ART_TYPES.roads.findIndex((a) => a.id === id);
      expect(idx, id).toBeGreaterThanOrEqual(0);
      const scene = buildArtScene('roads', idx, trips, cutoff, 3);
      expect(scene.points!.positions.length, id).toBeGreaterThan(100);
      expect(scene.lines!.ends.length, id).toBeGreaterThan(100);
      for (const arr of [scene.points!.positions, scene.lines!.ends]) {
        for (let i = 0; i < arr.length; i++) expect(Number.isFinite(arr[i]), id).toBe(true);
      }
      const xs = scene.points!.positions.filter((_, i) => i % 3 === 0);
      // points are spread: not all sitting on two hub pixels
      const uniq = new Set(Array.from(xs).map((x) => x.toFixed(3)));
      expect(uniq.size, id).toBeGreaterThan(20);
    }
  });
});
