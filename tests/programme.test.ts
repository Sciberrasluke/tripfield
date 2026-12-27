import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import type { Trip } from '../src/data/types';
import { ART_TYPES } from '../src/render/arttypes';
import { buildProfile } from '../src/insight/profile';
import { buildProgramme } from '../src/render/programme';

const fixture = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;

describe('personalised programme (insight profile + programme.ts)', () => {
  it('builds deterministic programmes: 9 works from 3 forms per view, and one FIELD LOG form with 3 finishes', () => {
    const p1 = buildProgramme(fixture);
    const p2 = buildProgramme(fixture);
    expect(p1.profile.seed).toBe(p2.profile.seed);
    expect(p1.profile.signatureStyle).toMatch(/^[A-Z]+$/);
    expect(ART_TYPES.receipt).toHaveLength(1);
    expect(ART_TYPES.receipt[0].id).toBe('fieldlog');
    expect(ART_TYPES.receipt[0].name).toBe('FIELD LOG');
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as const) {
      const ch = p1.chapters[id];
      const oneForm = id === 'receipt';
      expect(ch.forms).toHaveLength(oneForm ? 1 : 3);
      expect(ch.works).toHaveLength(oneForm ? 3 : 9);
      expect(new Set(ch.forms).size).toBe(oneForm ? 1 : 3);
      if (oneForm) expect(ch.forms).toEqual([0]);
      for (let i = 0; i < ch.works.length; i++) {
        const w = ch.works[i];
        expect(w.artIndex).toBeGreaterThanOrEqual(0);
        expect(w.artIndex).toBeLessThan(ART_TYPES[id].length);
        expect(w.style.id.length).toBeGreaterThan(2);
        if (oneForm) expect(w.artIndex).toBe(0);
        else if (i > 0) expect(w.artIndex).not.toBe(ch.works[i - 1].artIndex);
      }
      for (const fi of ch.forms) {
        const styles = ch.works.filter((w) => w.artIndex === fi).map((w) => w.style.id);
        expect(new Set(styles).size, `${id} form ${fi} distinct styles`).toBe(3);
      }
      // Deterministic: same export gives the exact same programme.
      expect(ch.works.map((w) => `${w.artIndex}:${w.style.id}`)).toEqual(p2.chapters[id].works.map((w) => `${w.artIndex}:${w.style.id}`));
    }
  });

  it('is data-sensitive: different exports can produce different programmes', () => {
    const a = buildProgramme(fixture);
    const nightRider: Trip[] = fixture.map((t, i) => ({
      ...t,
      hour: 22 + (i % 4),
      weekday: 5 + (i % 2),
      km: (t.km ?? 2) * 6 + 18,
      city: ['London', 'Paris', 'Berlin', 'Rome', 'Madrid', 'Lisbon'][i % 6],
    }));
    const b = buildProgramme(nightRider);
    const key = (p: typeof a) => Object.values(p.chapters).map((c) => c.works.map((w) => `${w.artIndex}:${w.style.id}`).join(',')).join('|');
    expect(key(a)).not.toBe(key(b));
    expect(b.profile.traits.nocturnal).toBeGreaterThan(a.profile.traits.nocturnal);
  });

  it('degrades gracefully for empty and coordinate-less exports', () => {
    const empty = buildProgramme([]);
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as const) {
      expect(empty.chapters[id].works).toHaveLength(id === 'receipt' ? 3 : 9);
      expect(empty.chapters[id].forms).toHaveLength(id === 'receipt' ? 1 : 3);
    }
    const noCoords: Trip[] = fixture.map((t) => ({ ...t, lat0: null, lng0: null, lat1: null, lng1: null, bearing: null }));
    const p = buildProgramme(noCoords);
    expect(p.profile.facts.spatial).toBe(0);
    expect(p.profile.traits.hub).toBe(0);
    expect(p.profile.traits.longhaul).toBeGreaterThanOrEqual(0);
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as const) {
      expect(p.chapters[id].works).toHaveLength(id === 'receipt' ? 3 : 9);
    }
  });

  it('keeps traits and confidence bounded to 0..1', () => {
    const prof = buildProfile(fixture);
    for (const v of Object.values(prof.traits)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    for (const v of Object.values(prof.confidence)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});
