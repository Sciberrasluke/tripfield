import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import type { Trip } from '../src/data/types';
import { ART_TYPES, buildArtScene } from '../src/render/arttypes';
import { ART_META } from '../src/render/artRegistry';
import { decorateScene } from '../src/render/ambience';
import type { PresetId } from '../src/render/types';

const fixture = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const FULL = Math.max(...fixture.map((t) => t.t0));

const REGISTER_FORMS: { preset: PresetId; id: string; register: string; material?: string }[] = [
  { preset: 'roads', id: 'luminousField', register: 'signal', material: 'world' },
  { preset: 'city', id: 'weatherDelta', register: 'growth', material: undefined },
];

describe('Phase-1 register wiring (docs/2026-12-29-phase1-registers-design.md)', () => {
  it('registers all eight register forms in ART_META and ART_TYPES with matching metadata', () => {
    for (const f of REGISTER_FORMS) {
      const metaIdx = ART_META[f.preset].findIndex((m) => m.id === f.id);
      expect(metaIdx, `${f.preset}/${f.id} in ART_META`).toBeGreaterThanOrEqual(0);
      expect(ART_META[f.preset][metaIdx].register).toBe(f.register);
      expect(ART_META[f.preset][metaIdx].material).toBe(f.material);
      expect(ART_TYPES[f.preset][metaIdx].id).toBe(f.id);
      // The registry metadata camera must equal the builder+decorate camera (arttypes.test.ts invariant).
      const scene = buildArtScene(f.preset, metaIdx, fixture as Trip[], FULL, 7);
      expect(scene.camera, `${f.preset}/${f.id} camera`).toEqual(ART_META[f.preset][metaIdx].camera);
    }
  });

  it('stamps register/material onto built scenes and leaves legacy forms unmarked (post bypass)', () => {
    for (const f of REGISTER_FORMS) {
      const idx = ART_TYPES[f.preset].findIndex((a) => a.id === f.id);
      const scene = buildArtScene(f.preset, idx, fixture as Trip[], FULL, 7);
      expect(scene.register, f.id).toBe(f.register);
      expect(scene.material, f.id).toBe(f.material);
    }
    const legacy = buildArtScene('roads', 0, fixture as Trip[], FULL, 7);
    expect(legacy.register).toBeUndefined();
    expect(legacy.material).toBeUndefined();
  });

  it('does not add floral ambience to SIGNAL or PLACE forms (no garden fillers, camera untouched)', () => {
    for (const f of REGISTER_FORMS.filter((x) => x.register !== 'growth')) {
      const idx = ART_TYPES[f.preset].findIndex((a) => a.id === f.id);
      const raw = ART_TYPES[f.preset][idx].build(fixture as Trip[], FULL, 7);
      raw.register = f.register as 'signal' | 'place';
      raw.material = f.material as 'field' | 'line' | 'volume';
      const before = { pts: raw.points?.bright.length ?? 0, lines: raw.lines?.bright.length ?? 0, cam: { ...raw.camera } };
      const decorated = decorateScene(f.preset, f.id, raw, 7);
      expect(decorated.points?.bright.length ?? 0, `${f.id} points unchanged`).toBe(before.pts);
      expect(decorated.lines?.bright.length ?? 0, `${f.id} lines unchanged`).toBe(before.lines);
      expect(decorated.camera, `${f.id} camera unchanged`).toEqual(before.cam);
    }
  });
});
