import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import type { Trip } from '../src/data/types';
import { fnv1a } from '../src/util/hash';
import { PRESETS, PRESET_ORDER } from '../src/render/presets/index';
import { PRESETS as CATALOG, PRESET_ORDER as CATALOG_ORDER } from '../src/render/presetCatalog';
import { roads } from '../src/render/presets/roads';
import { clock } from '../src/render/presets/clock';
import { odo } from '../src/render/presets/odo';
import { compass } from '../src/render/presets/compass';
import { receipt } from '../src/render/presets/receipt';
import { city } from '../src/render/presets/city';
import { receiptLines } from '../src/render/receipt';
import { RECEIPT_H, RECEIPT_LINE_H, RECEIPT_PAD } from '../src/render/receiptCard';
import { formatReadout } from '../src/render/preset';
import { ART_STYLES } from '../src/render/cycle';
import type { PresetDef, PresetId, PresetScene } from '../src/render/types';

const fixture = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const FULL = Math.max(...fixture.map((t) => t.t0));
const PART = [...fixture].sort((a, b) => a.t0 - b.t0)[7].t0; // 8 of 40 trips included
const ALL: Record<PresetId, PresetDef> = { roads, city, compass, clock, odo, receipt };

let seq = 0;
function trip(over: Partial<Trip> = {}): Trip {
  seq++;
  return {
    t0: 1_700_000_000_000 + seq * 1000, t1: 1_700_000_600_000 + seq * 1000,
    lat0: 0, lng0: 0, lat1: 0, lng1: 1, km: 5, fare: 10, currency: 'MYR', provider: 'uber',
    product: 'UberX', city: 'KL', status: 'completed', cancelled: false,
    hour: 0, weekday: 0, month: 1, minutes: 10, speedKmh: 30, bearing: 90, fareRank: 0.5,
    ...over,
  };
}

function hashes(scene: PresetScene): string {
  const h = (a?: Float32Array) => (a ? fnv1a(a) : null);
  return JSON.stringify({
    p: scene.points ? [h(scene.points.positions), h(scene.points.bright), h(scene.points.accent), h(scene.points.times)] : null,
    l: scene.lines ? [h(scene.lines.ends), h(scene.lines.bright), h(scene.lines.accent), h(scene.lines.times)] : null,
    t: scene.text ? scene.text.lines : null,
    hits: scene.hits.map((x) => [x.key, x.t, x.a, x.b ?? null, x.tripIndex ?? null, x.text ?? null]),
  });
}

function checkBuckets(scene: PresetScene): void {
  if (scene.points) {
    const p = scene.points;
    expect(p.positions).toBeInstanceOf(Float32Array);
    expect(p.bright).toBeInstanceOf(Float32Array);
    expect(p.accent).toBeInstanceOf(Float32Array);
    expect(p.times).toBeInstanceOf(Float32Array);
    expect(p.positions.length).toBe(p.bright.length * 3);
    expect(p.accent.length).toBe(p.bright.length);
    expect(p.times.length).toBe(p.bright.length);
    for (const v of p.positions) expect(Number.isFinite(v)).toBe(true);
  }
  if (scene.lines) {
    const l = scene.lines;
    expect(l.ends).toBeInstanceOf(Float32Array);
    expect(l.bright).toBeInstanceOf(Float32Array);
    expect(l.accent).toBeInstanceOf(Float32Array);
    expect(l.times).toBeInstanceOf(Float32Array);
    expect(l.ends.length).toBe(l.bright.length * 6);
    expect(l.accent.length).toBe(l.bright.length);
    expect(l.times.length).toBe(l.bright.length);
    for (const v of l.ends) expect(Number.isFinite(v)).toBe(true);
  }
  for (const v of [...scene.bounds.min, ...scene.bounds.max]) expect(Number.isFinite(v)).toBe(true);
  for (let i = 0; i < 3; i++) expect(scene.bounds.min[i]).toBeLessThanOrEqual(scene.bounds.max[i]);
  expect(Array.isArray(scene.hits)).toBe(true);
  const keys = scene.hits.map((h) => h.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(Number.isFinite(scene.camera.azimuthDeg)).toBe(true);
  expect(Number.isFinite(scene.camera.polarDeg)).toBe(true);
  expect(Number.isFinite(scene.camera.distanceMul)).toBe(true);
}

describe('v2 registry and preset contract', () => {
  it('exposes all six presets in the exact order with their v2 legends', () => {
    expect(PRESET_ORDER).toEqual(['roads', 'city', 'compass', 'clock', 'odo', 'receipt']);
    expect(Object.keys(PRESETS)).toEqual([...PRESET_ORDER]);
    for (const id of PRESET_ORDER) {
      expect(PRESETS[id]).toBe(ALL[id]);
      expect(PRESETS[id].id).toBe(id);
      expect(PRESETS[id].name).toBe(({ roads: 'trips.roots', city: 'trips.canopy', compass: 'trips.heliotrope', clock: 'trips.bloomclock', odo: 'trips.rings', receipt: 'trips.fieldlog' } as Record<string, string>)[id]);
      expect(PRESETS[id].voice).toBe(id);
      expect(PRESETS[id].legend.length).toBeGreaterThan(10);
    }
    expect(PRESETS.roads.legend).toContain('each vine = one ride');
    expect(PRESETS.city.legend).toContain('each tree = a pickup place');
    expect(PRESETS.compass.legend).toContain('each petal = one ride');
    expect(PRESETS.clock.legend).toContain('seven wreath rings');
    expect(PRESETS.odo.legend).toContain('each ring = one ride');
    expect(PRESETS.receipt.legend).toBe('one line = one specimen record · printed in time order');
  });

  it('entry catalogue mirrors the canonical preset metadata without importing builders', () => {
    expect(CATALOG_ORDER).toEqual(PRESET_ORDER);
    for (const id of PRESET_ORDER) {
      expect(CATALOG[id], id).toEqual({
        id, name: PRESETS[id].name, legend: PRESETS[id].legend,
        aggregate: PRESETS[id].aggregate, voice: PRESETS[id].voice, readout: PRESETS[id].readout,
      });
      expect(CATALOG[id].readout(fixture[0])).toEqual(formatReadout(fixture[0]));
    }
  });

  it('locks aggregate flags, 3D cameras and the eight art styles', () => {
    expect(ALL.roads.aggregate).toBe(false);
    expect(ALL.clock.aggregate).toBe(true);
    expect(ALL.odo.aggregate).toBe(false);
    expect(ALL.compass.aggregate).toBe(false);
    expect(ALL.receipt.aggregate).toBe(false);
    expect(ALL.city.aggregate).toBe(true);
    for (const id of PRESET_ORDER) expect(ALL[id].build(fixture, FULL, 12345).aggregate).toBe(ALL[id].aggregate);
    expect(ALL.roads.build(fixture, FULL, 1).camera.polarDeg).toBeGreaterThan(30);
    expect(ALL.compass.build(fixture, FULL, 1).camera.polarDeg).toBeGreaterThan(30);
    expect(ALL.city.build(fixture, FULL, 1).camera.polarDeg).toBeGreaterThan(30);
    expect(ALL.clock.build(fixture, FULL, 1).camera.polarDeg).toBeGreaterThan(30);
    expect(ALL.receipt.build(fixture, FULL, 1).camera).toEqual({ azimuthDeg: 0, polarDeg: 0, distanceMul: 2.6 });
    expect(ART_STYLES).toHaveLength(12);
    expect(new Set(ART_STYLES.map((s) => s.accent)).size).toBe(12);
    expect(new Set(ART_STYLES.map((s) => s.glyph)).size).toBe(4);
  });

  it('readout is B.2.1 for every preset', () => {
    for (const id of PRESET_ORDER) expect(ALL[id].readout(fixture[0])).toEqual(formatReadout(fixture[0]));
  });

  it('builds twice to identical bytes, with consistent buckets and finite bounds', () => {
    for (const id of PRESET_ORDER) {
      const a = ALL[id].build(fixture, FULL, 42);
      const b = ALL[id].build(fixture, FULL, 42);
      expect(hashes(a)).toBe(hashes(b));
      checkBuckets(a);
      expect(a.hits.length).toBeGreaterThan(0);
    }
  });

  it('respects cutoff for every preset', () => {
    for (const id of PRESET_ORDER) {
      const full = ALL[id].build(fixture, FULL, 42);
      const part = ALL[id].build(fixture, PART, 42);
      expect(hashes(part)).not.toBe(hashes(full));
      if (!ALL[id].aggregate) {
        for (const h of part.hits) expect(h.t).toBeLessThanOrEqual(PART);
        expect(part.hits.length).toBeLessThan(full.hits.length);
      }
      checkBuckets(part);
    }
  });

  it('survives an empty trip list for every preset', () => {
    for (const id of PRESET_ORDER) {
      const scene = ALL[id].build([], Infinity, 7);
      checkBuckets(scene);
      expect(scene.hits).toEqual([]);
    }
  });
});

describe('v2 ROADS', () => {
  it('builds 38 arc hits at full cutoff with one fare accent, ribbon lines and the always-on atlas frame', () => {
    const scene = roads.build(fixture, FULL, 1);
    expect(scene.hits).toHaveLength(38);
    expect([...scene.lines!.accent].reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
    expect(scene.lines!.bright.length).toBeGreaterThan(38 * 24); // scaffold + ribbons
    const datumEdges = [...scene.lines!.times].filter((x) => x < -1e15).length;
    expect(datumEdges).toBeGreaterThan(10); // panel frames/grids are always revealed
    for (const h of scene.hits) {
      expect(Number.isFinite(h.a[0])).toBe(true);
      expect(h.a[1]).toBeGreaterThanOrEqual(0);
      expect(h.b![1]).toBeGreaterThanOrEqual(0);
    }
  });

  it('gives one accent to the highest included fare rank; tires break first; non-spatial high ranks get none', () => {
    const bad = trip({ t0: 1, fareRank: 1, lat1: null, lat0: 0, lng0: 0 });
    const a = trip({ t0: 1000, lat0: 0, lng0: 0, lat1: 0, lng1: 0.05, fareRank: 0.8 });
    const b = trip({ t0: 2000, lat0: 0, lng0: 0, lat1: 0.05, lng1: 0, fareRank: 0.8 });
    const c = trip({ t0: 3000, lat0: 0, lng0: 0, lat1: 0.05, lng1: 0.05, fareRank: 0.1 });
    const scene = roads.build([bad, a, b, c], 2500, 1);
    expect(scene.hits.map((h) => h.tripIndex)).toEqual([1, 2]);
    const accentEdges = [] as number[];
    for (let i = 0; i < scene.lines!.accent.length; i++) if (scene.lines!.accent[i] > 0.5) accentEdges.push(i);
    expect(accentEdges.length).toBeGreaterThan(0);
    expect(scene.lines!.times[accentEdges[0]]).toBe(1000);
    expect(roads.build([a, b, c], 1500, 1).hits).toHaveLength(1);
  });

  it('fits separate regions into their own panels so distant trips stay locally legible', () => {
    const near = [0, 1, 2].map((i) => trip({ t0: 1000 + i * 10, lat0: 51.5 + i * 0.005, lng0: -0.12 + i * 0.003, lat1: 51.52, lng1: -0.1 }));
    const far = [0, 1].map((i) => trip({ t0: 2000 + i * 10, lat0: 3.15 + i * 0.004, lng0: 101.7 + i * 0.004, lat1: 3.16, lng1: 101.72 }));
    const scene = roads.build([...near, ...far], Infinity, 1);
    expect(scene.hits).toHaveLength(5);
    const xs = scene.hits.map((h) => h.a[0]);
    const zs = scene.hits.map((h) => h.a[2]);
    // Two distant clusters now share the [-1,1] field instead of collapsing into two pinpricks.
    expect(Math.min(...xs)).toBeLessThan(-0.2);
    expect(Math.max(...xs)).toBeGreaterThan(0.2);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.3);
    expect([...scene.lines!.ends].every(Number.isFinite)).toBe(true);
  });
});

describe('v2 CLOCK', () => {
  it('sums km per weekday/hour cell, draws a 3D column and keeps the full 168-cell scaffold', () => {
    const a = trip({ t0: 1, weekday: 1, hour: 3, km: 1.5 });
    const b = trip({ t0: 2, weekday: 1, hour: 3, km: 0.5 });
    const c = trip({ t0: 3, weekday: 2, hour: 9, km: null });
    const scene = clock.build([a, b, c], Infinity, 1);
    expect(scene.hits).toHaveLength(1);
    expect(scene.hits[0].key).toBe(1 * 24 + 3);
    expect(scene.hits[0].text).toBe('Tue 03:00 UTC · 2.0 KM');
    const tip = scene.hits[0].b!;
    expect(tip[1] - scene.hits[0].a[1]).toBeGreaterThan(0.3);
    expect([...scene.points!.accent].some((v) => v > 0.5)).toBe(true);
    // scaffold: 7 rings × 52 + 24 spokes × 2 + bars; far above the 25 old lines
    expect(scene.lines!.bright.length).toBeGreaterThan(400);
    expect(clock.build([c], Infinity, 1).hits).toEqual([]);
    const fixtureScene = clock.build(fixture, FULL, 1);
    expect(fixtureScene.hits.length).toBeGreaterThan(10);
    expect(fixtureScene.hits.length).toBeLessThanOrEqual(168);
  });
});

describe('v2 RINGS (odo)', () => {
  it('grows one concentric ring per ride, monotonic radius, with hits for every included ride', () => {
    const scene = odo.build(fixture, FULL, 1);
    expect(scene.hits).toHaveLength(40);
    let prevR = 0;
    for (const h of scene.hits) {
      const r = Math.hypot(h.b![0], h.b![2]);
      expect(r).toBeGreaterThanOrEqual(prevR - 1e-6);
      prevR = r;
    }
    expect(prevR).toBeGreaterThan(0.8);
    expect(scene.lines!.bright.length).toBeGreaterThan(40 * 20);
    const earliest = Math.min(...fixture.map((x) => x.t0));
    expect([...scene.lines!.times].filter((x) => x === Math.fround(earliest)).length).toBeGreaterThan(20); // soft scaffold always revealed
    expect(scene.lines!.accent.some((v) => v > 0.5)).toBe(true);
    const part = odo.build(fixture, PART, 1);
    expect(part.hits.length).toBeLessThan(scene.hits.length);
    expect(part.hits.length).toBeGreaterThan(0);
  });

  it('handles zero-km steps, missing km and coincident times without NaN', () => {
    const a = trip({ t0: 0, km: 0 });
    const b = trip({ t0: 10, km: 2 });
    const c = trip({ t0: 20, km: 2 });
    const part = odo.build([a, b, c], 15, 1);
    expect(part.hits.map((h) => h.tripIndex)).toEqual([0, 1]);
    for (const h of part.hits) for (const v of [...h.a, ...h.b!]) expect(Number.isFinite(v)).toBe(true);
    const zero = odo.build([trip({ km: 0 }), trip({ km: null })], Infinity, 1);
    expect(zero.hits).toHaveLength(1);
    for (const v of zero.lines!.ends) expect(Number.isFinite(v)).toBe(true);
    expect(odo.build([trip({ km: null })], Infinity, 1).hits).toEqual([]);
    const same = odo.build([trip({ t0: 5, km: 1 }), trip({ t0: 5, km: 1 })], Infinity, 1);
    expect(same.hits).toHaveLength(2);
  });
});

describe('v2 COMPASS', () => {
  it('is a 3D rose: bearing sets azimuth, hour lifts the ray, length is 0.15 + 0.85*kmRank', () => {
    const north = compass.build([trip({ bearing: 0, km: 10, fareRank: null, hour: 12 })], Infinity, 1);
    const tipN = north.hits[0].b!;
    expect(tipN[0]).toBeCloseTo(0, 5);
    expect(tipN[2]).toBeLessThan(0);
    expect(tipN[1]).toBeGreaterThan(0); // noon lifts the ray
    expect(Math.hypot(tipN[0], tipN[1], tipN[2])).toBeCloseTo(0.13 + 0.26 + 0.78 * 0.5, 5);
    const east = compass.build([trip({ bearing: 90, km: 10, fareRank: null, hour: 0 })], Infinity, 1);
    const tipE = east.hits[0].b!;
    expect(tipE[0]).toBeGreaterThan(0);
    expect(tipE[1]).toBeLessThan(0); // midnight drops it
    const south = compass.build([trip({ bearing: 180, km: 10, fareRank: null })], Infinity, 1);
    expect(south.hits[0].b![2]).toBeGreaterThan(0);
    // armillary scaffold always present: rings + meridians + dial + axes
    expect(north.lines!.bright.length).toBeGreaterThan(120);
  });

  it('ranks km within the included set, accents the top fare (tie -> first) and skips incomplete fields', () => {
    const a = trip({ t0: 1, bearing: 0, km: 5, fareRank: 0.5 });
    const b = trip({ t0: 2, bearing: 0, km: 5, fareRank: 0.5 });
    const c = trip({ t0: 3, bearing: 0, km: 10, fareRank: null });
    const d = trip({ t0: 4, bearing: 0, km: null });
    const scene = compass.build([a, b, c, d], Infinity, 1);
    expect(scene.hits).toHaveLength(3);
    const lens = scene.hits.map((h) => Math.hypot(h.b![0], h.b![1], h.b![2]));
    expect(lens[0]).toBeCloseTo(0.13 + 0.26 + 0.78 * (1 / 3), 5);
    expect(lens[1]).toBeCloseTo(lens[0], 6);
    expect(lens[2]).toBeCloseTo(0.13 + 0.26 + 0.78 * (5 / 6), 5);
    const acc = [] as number[];
    for (let i = 0; i < scene.lines!.accent.length; i++) if (scene.lines!.accent[i] > 0.5) acc.push(i);
    expect(acc.length).toBeGreaterThan(0);
    expect(scene.lines!.times[acc[0]]).toBe(1);
  });
});

describe('M3 RECEIPT', () => {
  it('formats lines exactly, with header, rules, day gaps and missing-value dashes', () => {
    const d1a = trip({ t0: Date.parse('2025-01-01T08:00:00Z'), t1: Date.parse('2025-01-01T08:10:00Z'), km: 6.4, fare: 11.2, currency: 'MYR', product: 'UberX' });
    const d1b = trip({ t0: Date.parse('2025-01-01T09:00:00Z'), t1: Date.parse('2025-01-01T09:20:00Z'), km: 2, fare: 5, currency: 'SGD', product: 'Comfort' });
    const d2 = trip({ t0: Date.parse('2025-01-02T09:05:00Z'), t1: null, km: null, fare: null, currency: '', product: '', lat0: null, lng0: null, lat1: null, lng1: null });
    const lines = receiptLines([d1a, d1b, d2], Infinity);
    expect(lines).toEqual([
      'TRIPFIELD FIELD LOG',
      '─'.repeat(52),
      '2025.01.01 08:00–08:10  UBERX                 6.4 KM',
      '                                           11.20 MYR',
      '2025.01.01 09:00–09:20  COMFORT               2.0 KM',
      '                                            5.00 SGD',
      '',
      '2025.01.02 09:05        –                          –',
      '                                                   –',
      '─'.repeat(52),
    ]);
  });

  it('takes the last 14 trips in ascending time order and drops later trips at cutoff', () => {
    const many: Trip[] = [];
    for (let i = 0; i < 20; i++) many.push(trip({ t0: Date.UTC(2025, 2, 1 + i, 10, 0), t1: Date.UTC(2025, 2, 1 + i, 10, 10), product: `P${i}` }));
    const shuffled = [...many].reverse();
    const lines = receiptLines(shuffled, Infinity);
    const tripLines = lines.filter((l) => /  P\d+  /.test(l));
    expect(tripLines).toHaveLength(14);
    expect(tripLines[0]).toContain('  P6  ');
    expect(tripLines[13]).toContain('  P19  ');
    expect(lines[0]).toBe('TRIPFIELD FIELD LOG');
    expect(lines[lines.length - 1]).toBe('─'.repeat(52));

    const cutoff = many[4].t0; // only P0..P4 allowed
    const cut = receiptLines(many, cutoff);
    const cutTrips = cut.filter((l) => /  P\d+  /.test(l));
    expect(cutTrips).toHaveLength(5);
    expect(cutTrips[0]).toContain('  P0  ');
    expect(cutTrips[4]).toContain('  P4  ');
    expect(cut).not.toContain('  P5  ');
  });

  it('builds a scene with a hit per printed trip, card-grid Y positions and no coords needed', () => {
    const scene = receipt.build(fixture, FULL, 1);
    const lines = receiptLines(fixture, FULL);
    expect(scene.text!.lines).toEqual(lines);
    expect(scene.hits).toHaveLength(14);
    expect(scene.points).toBeUndefined();
    expect(scene.lines).toBeUndefined();
    expect(scene.bounds).toEqual({ min: [-1, -1, 0], max: [1, 1, 0] });
    for (const h of scene.hits) {
      expect(h.text).toBeDefined();
      const line1 = lines.indexOf(h.text!);
      expect(line1).toBeGreaterThanOrEqual(0);
      expect(h.a[0]).toBe(-1);
      expect(h.b![0]).toBe(1);
      expect(h.a[1]).toBeLessThanOrEqual(1);
      expect(h.b![1]).toBeGreaterThanOrEqual(-1);
      expect(h.a[1]).toBeGreaterThan(h.b![1]);
      expect(h.row).toEqual({ x0: -0.5, x1: 0.5, y0: h.a[1], y1: h.b![1] });
      expect(h.t).toBeLessThanOrEqual(FULL);
      // Hit quads follow the real printed card grid (64 px pad, 44 px lines on 1024x2048).
      const top = 1 - (2 * (RECEIPT_PAD + line1 * RECEIPT_LINE_H)) / RECEIPT_H;
      const bottom = 1 - (2 * (RECEIPT_PAD + (line1 + 2) * RECEIPT_LINE_H)) / RECEIPT_H;
      expect(h.a[1]).toBeCloseTo(top, 10);
      expect(h.b![1]).toBeCloseTo(bottom, 10);
    }
    const noCoords = trip({ t0: Date.parse('2025-05-05T10:00:00Z'), t1: null, lat0: null, lng0: null, lat1: null, lng1: null, km: null, fare: null, product: '' });
    const s2 = receipt.build([noCoords], Infinity, 1);
    expect(s2.hits).toHaveLength(1);
    expect(s2.text!.lines).toContain('2025.05.05 10:00        –                          –');
  });
});
describe('v2 CITY', () => {
  it('stacks floors per pickup cell, accents the first tallest cell and hangs one cable per ride', () => {
    const a = trip({ t0: 1, lat0: 3.151, lng0: 101.701, lat1: 3.151, lng1: 101.701 });
    const b = trip({ t0: 2, lat0: 3.153, lng0: 101.703, lat1: 3.0, lng1: 101.5 });
    const c = trip({ t0: 3, lat0: 3.201, lng0: 101.801, lat1: null, lng1: null });
    const scene = city.build([a, b, c], Infinity, 1);
    expect(scene.hits).toHaveLength(2);
    expect(scene.hits.map((h) => h.text)).toEqual(['2 rides from here · 3.15, 101.70', '1 ride from here · 3.20, 101.80']);
    expect([...scene.points!.accent].some((x) => x > 0.5)).toBe(true);
    expect(scene.hits[0].a[1]).toBeGreaterThan(scene.hits[1].a[1]); // taller tower
    // one top point per tower + one drop node/cable end per complete trip
    expect(scene.points!.bright.length).toBeGreaterThanOrEqual(2);
    expect(scene.lines!.bright.length).toBeGreaterThan(40); // plinth + shaft floors + cables
    const noCoords = trip({ lat0: null, lng0: null, lat1: null, lng1: null });
    expect(city.build([noCoords], Infinity, 1).hits).toEqual([]);
  });

  it('is dense on the fixture, deterministic, and never produces NaN', () => {
    const scene = city.build(fixture, FULL, 1);
    expect(scene.hits.length).toBeGreaterThan(10);
    expect(scene.lines!.bright.length).toBeGreaterThan(500);
    expect(hashes(scene)).toBe(hashes(city.build(fixture, FULL, 1)));
    const partial = city.build(fixture, PART, 1);
    expect(hashes(partial)).not.toBe(hashes(scene));
    for (const v of scene.lines!.ends) expect(Number.isFinite(v)).toBe(true);
  });
});
