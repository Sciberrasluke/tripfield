import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import type { Trip } from '../src/data/types';
import { ART_TYPES, artTypeAt, artTypeCount, buildArtScene } from '../src/render/arttypes';
import { decorateScene } from '../src/render/ambience';
import type { PresetId, PresetScene } from '../src/render/types';

const fixture = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const FULL = Math.max(...fixture.map((t) => t.t0));
const PART = [...fixture].sort((a, b) => a.t0 - b.t0)[7].t0;
const CATS: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];

function sig(scene: PresetScene): string {
  let h = 2166136261;
  const mix = (arr: Float32Array): void => {
    for (let i = 0; i < Math.min(arr.length, 4000); i += 3) {
      h ^= Math.round(arr[i] * 1000) | 0;
      h = Math.imul(h, 16777619);
    }
  };
  if (scene.points) { mix(scene.points.positions); mix(scene.points.bright); }
  if (scene.lines) { mix(scene.lines.ends); mix(scene.lines.bright); }
  if (scene.glyphs) { mix(scene.glyphs.centers); mix(scene.glyphs.chars); mix(scene.glyphs.alts); }
  for (const l of scene.text?.lines ?? []) { h ^= l.length; h = Math.imul(h, 16777619); }
  return `${scene.points?.bright.length ?? 0}:${scene.lines?.bright.length ?? 0}:${scene.glyphs?.chars.length ?? 0}:${scene.text?.lines.length ?? 0}:${(h >>> 0).toString(16)}`;
}

function checkFinite(scene: PresetScene, label: string): void {
  for (const k of ['min', 'max'] as const) {
    for (const v of scene.bounds[k]) expect(Number.isFinite(v), label).toBe(true);
    expect(scene.bounds.max[0] - scene.bounds.min[0], label).toBeGreaterThan(0);
  }
  const arrays: Float32Array[] = [];
  if (scene.points) arrays.push(scene.points.positions, scene.points.bright, scene.points.accent);
  if (scene.lines) arrays.push(scene.lines.ends, scene.lines.bright, scene.lines.accent);
  if (scene.glyphs) {
    arrays.push(scene.glyphs.centers, scene.glyphs.corners, scene.glyphs.sizes, scene.glyphs.chars, scene.glyphs.alts, scene.glyphs.bright, scene.glyphs.accent);
    expect(scene.glyphs.chars.length % 6, label).toBe(0);
    expect(scene.glyphs.alts.length, label).toBe(scene.glyphs.chars.length);
    for (let i = 0; i < scene.glyphs.chars.length; i += 6) {
      expect(scene.glyphs.chars[i], label).toBeGreaterThanOrEqual(0);
      expect(scene.glyphs.chars[i], label).toBeLessThan(64);
      expect(scene.glyphs.alts[i], label).toBeGreaterThanOrEqual(0);
      expect(scene.glyphs.alts[i], label).toBeLessThan(64);
    }
  }
  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i++) {
      if (!Number.isFinite(arr[i])) throw new Error(`${label}: non-finite at ${i}`);
    }
  }
  expect(Array.isArray(scene.hits), label).toBe(true);
}

describe('art-type registry (arttypes.ts)', () => {
  it('gives every category at least five whole art forms (RECEIPT keeps its card)', () => {
    // Phase 1 (docs/2026-12-29-phase1-registers-design.md) adds SIGNAL/GROWTH/PLACE families into
    // the existing six views; the per-view ceiling rises from 10 to 14 to fit them.
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo'] as PresetId[]) {
      expect(artTypeCount(id), id).toBeGreaterThanOrEqual(5);
      expect(artTypeCount(id), id).toBeLessThanOrEqual(14);
    }
    expect(artTypeCount('receipt')).toBeGreaterThanOrEqual(1);
    expect(new Set(ART_TYPES.roads.map((t) => t.id)).size).toBe(ART_TYPES.roads.length);
    for (const id of CATS) {
      for (const t of ART_TYPES[id]) {
        expect(t.name.length).toBeGreaterThan(1);
        if (t.id !== ART_TYPES[id][0].id) expect(t.legend && t.legend.length > 10, `${id}/${t.id}`).toBe(true);
      }
    }
  });

  it('builds every art type deterministically with finite geometry and hits', () => {
    for (const id of CATS) {
      for (let ai = 0; ai < artTypeCount(id); ai++) {
        const label = `${id}/${ai}`;
        const a = buildArtScene(id, ai, fixture as Trip[], FULL, 1234);
        const b = buildArtScene(id, ai, fixture as Trip[], FULL, 1234);
        expect(sig(a), label).toBe(sig(b));
        checkFinite(a, label);
        if (a.world) {
          expect(a.material, label).toBe('world');
          expect(a.world.params.speed, label).toBeGreaterThan(0);
        } else {
          expect((a.points?.bright.length ?? 0) + (a.lines?.bright.length ?? 0) + (a.glyphs?.chars.length ?? 0) + (a.text?.lines.length ?? 0), label).toBeGreaterThan(0);
          if (id !== 'receipt') expect(a.hits.length, label).toBeGreaterThan(0);
        }
        expect(a.camera.distanceMul).toBeGreaterThanOrEqual(1);
        // The registry camera used by presetCamera must match the builder's actual scene camera.
        expect(a.camera, `${label} camera metadata`).toEqual(ART_TYPES[id][ai].camera);
      }
    }
  });

  it('art forms inside one category are genuinely different presentations', () => {
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo'] as PresetId[]) {
      const sigs = new Set<string>();
      for (let ai = 0; ai < artTypeCount(id); ai++) {
        const sc = buildArtScene(id, ai, fixture as Trip[], FULL, 77);
        sigs.add(sc.world ? `world:${sc.world.id}:${JSON.stringify(sc.world.params)}` : sig(sc));
      }
      expect(sigs.size, id).toBe(artTypeCount(id));
    }
  });

  it('every visual category has 2 typographic 3D art types whose glyphs swap on beats', () => {
    let total = 0;
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo'] as PresetId[]) {
      const list = ART_TYPES[id];
      expect(list.length, id).toBeGreaterThanOrEqual(7);
      expect(list.length, id).toBeLessThanOrEqual(14);
      const typo = list.filter((a) => {
        const sc = a.build(fixture as Trip[], FULL, 5);
        return !!sc.glyphs && sc.glyphs.chars.length > 0;
      });
      expect(typo.length, `${id} typographic art types`).toBeGreaterThanOrEqual(2);
      for (const a of typo) {
        total++;
        const sc = a.build(fixture as Trip[], FULL, 5);
        const g = sc.glyphs!;
        expect(g.chars.length).toBeGreaterThan(120);
        // At least some glyphs must carry a different alternate for the beat swap.
        let swaps = 0;
        for (let i = 0; i < g.chars.length; i += 6) if (g.chars[i] !== g.alts[i]) swaps++;
        expect(swaps, `${id}/${a.id} alternate glyphs`).toBeGreaterThan(2);
      }
    }
    expect(total).toBeGreaterThanOrEqual(10);
  });

  it('survives empty, partial and malformed data without throwing', () => {
    const weird: Trip[] = [
      { ...fixture[0], lat0: null, lng0: null, lat1: null, lng1: null, km: null, fare: null, bearing: null, t0: FULL - 1000 },
      { ...fixture[1], lat0: 0, lng0: 0, lat1: 0, lng1: 0, km: 0, fare: null, bearing: null, t0: FULL - 500 },
    ];
    for (const id of CATS) {
      for (let ai = 0; ai < artTypeCount(id); ai++) {
        const label = `${id}/${ai}`;
        for (const [trips, cutoff] of [[[], FULL], [weird, FULL], [fixture, PART]] as [Trip[], number][]) {
          const scene = buildArtScene(id, ai, trips, cutoff, ai + 1);
          checkFinite(scene, `${label}@${trips.length}/${cutoff === FULL ? 'full' : 'part'}`);
        }
      }
    }
  });

  it('artTypeAt wraps indices and buildArtScene agrees with it', () => {
    expect(artTypeAt('roads', -1).id).toBe(ART_TYPES.roads[ART_TYPES.roads.length - 1].id);
    expect(artTypeAt('roads', artTypeCount('roads') + 1).id).toBe(ART_TYPES.roads[1].id);
    const s1 = buildArtScene('roads', 1, fixture as Trip[], FULL, 9);
    const raw = ART_TYPES.roads[1].build(fixture as Trip[], FULL, 9);
    const s2 = decorateScene('roads', ART_TYPES.roads[1].id, raw, 9);
    expect(sig(s1)).toBe(sig(s2));
  });
});
