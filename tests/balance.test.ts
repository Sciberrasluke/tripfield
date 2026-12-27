import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import type { Trip } from '../src/data/types';
import { ART_TYPES } from '../src/render/arttypes';
import { buildProgramme, formMetaFor, STYLE_IDS } from '../src/render/programme';
import type { PresetId } from '../src/render/types';

const base = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const PRESETS: readonly PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];

/** Deterministic synthetic exports: every variant changes the summary facts and therefore the seed. */
function variant(i: number): Trip[] {
  return base.map((t, j) => ({
    ...t,
    km: t.km === null ? null : t.km * (1 + ((i * 37 + j * 13) % 101) / 100) + ((i * 7 + j) % 5) * 0.03,
    fare: t.fare === null ? null : t.fare * (1 + ((i * 11 + j * 17) % 19) / 100),
    t0: t.t0 + ((i % 7) - 3) * 3600000,
    hour: (t.hour + (i % 5)) % 24,
    weekday: (t.weekday + (i % 7)) % 7,
  }));
}

describe('balanced assignment (art type and finish probabilities)', () => {
  it('keeps every eligible art type and finish in a bounded band while data still steers the odds', () => {
    const TRIALS = 720;
    const formCounts: Record<string, number[]> = Object.fromEntries(PRESETS.map((p) => [p, ART_TYPES[p].map(() => 0)]));
    const styleView: Record<string, Record<string, number>> = Object.fromEntries(PRESETS.map((p) => [p, Object.fromEntries(STYLE_IDS.map((s) => [s, 0]))]));
    const workShare: Record<string, number> = Object.fromEntries(STYLE_IDS.map((s) => [s, 0]));
    const typoPresent: Record<string, number> = Object.fromEntries(PRESETS.map((p) => [p, 0]));
    let totalWorks = 0;

    for (let i = 0; i < TRIALS; i++) {
      const programme = buildProgramme(variant(i));
      for (const p of PRESETS) {
        const ch = programme.chapters[p];
        for (const fi of ch.forms) formCounts[p][fi]++;
        const typoCount = ch.forms.filter((fi) => formMetaFor(p, fi).role === 'typographic').length;
        if (typoCount === 1) typoPresent[p]++;
        const distinctInView = new Set(ch.works.map((w) => w.style.id));
        // Every work in a view uses a different finish.
        expect(distinctInView.size).toBe(ch.works.length);
        for (const fi of ch.forms) {
          const formStyles = ch.works.filter((w) => w.artIndex === fi).map((w) => w.style.id);
          expect(new Set(formStyles).size).toBe(3);
        }
        for (const s of distinctInView) styleView[p][s]++;
        for (const w of ch.works) { workShare[w.style.id]++; totalWorks++; }
      }
    }

    for (const p of PRESETS) {
      const n = ART_TYPES[p].length;
      const k = p === 'receipt' ? 1 : 3;
      const targetForm = k / n;
      for (let fi = 0; fi < n; fi++) {
        // Bounded rank weights (0.75x to 1.25x) keep every eligible form in a narrow band;
        // none may be locked out or dominate (old argmax allowed 0 and 100%).
        const ratio = (formCounts[p][fi] / TRIALS) / targetForm;
        expect(ratio, `${p} form ${fi} inclusion ratio`).toBeGreaterThanOrEqual(0.55);
        expect(ratio, `${p} form ${fi} inclusion ratio`).toBeLessThanOrEqual(1.5);
      }
      const workCount = p === 'receipt' ? 3 : 9;
      for (const s of STYLE_IDS) {
        const ratio = (styleView[p][s] / TRIALS) / (workCount / STYLE_IDS.length);
        expect(ratio, `${p} finish ${s} inclusion ratio`).toBeGreaterThanOrEqual(0.75);
        expect(ratio, `${p} finish ${s} inclusion ratio`).toBeLessThanOrEqual(1.25);
      }
      if (p !== 'receipt') {
        const nt = ART_TYPES[p].filter((_, fi) => formMetaFor(p, fi).role === 'typographic').length;
        const expectedPresence = (3 * nt) / n;
        expect(Math.abs(typoPresent[p] / TRIALS - expectedPresence), `${p} 2+1 share`).toBeLessThan(0.08);
      }
    }
    for (const s of STYLE_IDS) {
      expect(Math.abs(workShare[s] / totalWorks - 1 / STYLE_IDS.length), `overall finish ${s} share`).toBeLessThan(0.02);
    }
  });

  it('excludes coordinate-dependent forms when coordinates are missing and stays balanced over the rest', () => {
    const TRIALS = 480;
    const noCoords = variant(0).map((t) => ({ ...t, lat0: null, lng0: null, lat1: null, lng1: null, bearing: null }));
    const blocked = new Set(['grassway', 'roadbouquet', 'cityinbloom']);
    const roadsCounts: Record<number, number> = {};
    for (let i = 0; i < TRIALS; i++) {
      const trips = noCoords.map((t, j) => ({
        ...t,
        km: t.km === null ? null : t.km * (1 + ((i * 29 + j * 11) % 97) / 100) + 0.02,
        t0: t.t0 + ((i % 5) - 2) * 3600000,
      }));
      const ch = buildProgramme(trips).chapters.roads;
      for (const fi of ch.forms) {
        expect(blocked.has(ART_TYPES.roads[fi].id), `blocked ${ART_TYPES.roads[fi].id}`).toBe(false);
        roadsCounts[fi] = (roadsCounts[fi] ?? 0) + 1;
      }
    }
    const eligible = ART_TYPES.roads.map((_, fi) => fi).filter((fi) => !blocked.has(ART_TYPES.roads[fi].id));
    for (const fi of eligible) {
      const ratio = ((roadsCounts[fi] ?? 0) / TRIALS) / (3 / eligible.length);
      expect(ratio, `roads eligible ${fi} inclusion ratio`).toBeGreaterThanOrEqual(0.55);
      expect(ratio, `roads eligible ${fi} inclusion ratio`).toBeLessThanOrEqual(1.5);
    }
  });
});
