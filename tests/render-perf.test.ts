import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import type { Trip } from '../src/data/types';
import { fnv1a } from '../src/util/hash';
import { mulberry32 } from '../src/util/seeded';
import { city } from '../src/render/presets/city';
import { cityGreenhouse, cityLiana, cityMeadow, cityMushroom, cityReef } from '../src/render/biome';
import { regionMap } from '../src/render/presets/shared';
import type { PresetScene } from '../src/render/types';

const fixture = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const FULL = Math.max(...fixture.map((t) => t.t0));

function strHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Compact but complete digest of a built scene: every bucket byte, hit record, bounds and camera. */
function sig(scene: PresetScene): string {
  const h = (a?: Float32Array) => (a ? fnv1a(a) : null);
  const pts = scene.points ? [h(scene.points.positions), h(scene.points.bright), h(scene.points.accent), h(scene.points.times)].join(',') : '-';
  const lns = scene.lines ? [h(scene.lines.ends), h(scene.lines.bright), h(scene.lines.accent), h(scene.lines.times)].join(',') : '-';
  const txt = scene.text?.lines.join('/') ?? '-';
  const hits = scene.hits.map((x) => [x.key, x.t, x.a, x.b ?? null, x.tripIndex ?? null, x.text ?? null]);
  return [
    pts, lns, txt,
    `${scene.hits.length}:${strHash(JSON.stringify(hits))}`,
    [...scene.bounds.min, ...scene.bounds.max].join(','),
    JSON.stringify(scene.camera),
    String(scene.aggregate),
  ].join('|');
}

/** Deterministic mixed export: three regions, duplicate t0 buckets, missing coordinates and
 *  drop-off cells that both coincide with and differ from pickup cells. */
function synth(n: number): Trip[] {
  const rng = mulberry32(0x51c7);
  const centres = [
    { lat: 51.5, lng: -0.12 },
    { lat: 3.15, lng: 101.7 },
    { lat: 40.7, lng: -74.0 },
  ];
  const out: Trip[] = [];
  for (let i = 0; i < n; i++) {
    const c = centres[i % centres.length];
    const j = i + 1;
    const noPickup = j % 31 === 7;
    const noDrop = j % 23 === 5;
    const sameCell = j % 4 === 0;
    // 0.01° grid offsets so pickup/drop cells collide across trips as well as within a trip.
    const lat0 = noPickup ? null : c.lat + ((j * 7) % 11) * 0.01;
    const lng0 = noPickup ? null : c.lng + ((j * 13) % 13) * 0.01;
    const lat1 = noDrop ? null : c.lat + (sameCell ? ((j * 7) % 11) : ((j * 3) % 17)) * 0.01;
    const lng1 = noDrop ? null : c.lng + (sameCell ? ((j * 13) % 13) : ((j * 5) % 19)) * 0.01;
    out.push({
      // three rides share each timestamp so the tie-break path is exercised.
      t0: 1_700_000_000_000 + Math.floor(i / 3) * 60_000,
      t1: 1_700_000_600_000 + Math.floor(i / 3) * 60_000,
      lat0, lng0, lat1, lng1,
      km: j % 9 === 0 ? null : Math.round(rng() * 38 * 100) / 100,
      fare: 10 + j % 7,
      currency: j % 3 === 0 ? 'GBP' : j % 3 === 1 ? 'MYR' : 'USD',
      provider: 'uber',
      product: j % 2 === 0 ? 'UberX' : 'Comfort',
      city: 'Mixed',
      status: 'completed',
      cancelled: false,
      hour: j % 24,
      weekday: j % 7,
      month: 1 + (j % 12),
      minutes: 5 + (j % 50),
      speedKmh: 12 + (j % 40),
      bearing: j % 3 === 0 ? null : (j * 37) % 360,
      fareRank: j % 5 === 0 ? null : (j % 10) / 10,
    });
  }
  return out;
}

/** Worst case for pickup/drop cell membership: every trip has its own pickup cell and its own
 *  (disjoint) drop-off cell, all inside one regional panel. */
function disjointCells(n: number): Trip[] {
  const out: Trip[] = [];
  for (let i = 0; i < n; i++) {
    const a = i % 200;
    const b = Math.floor(i / 200);
    out.push({
      t0: 1_700_000_000_000 + i * 1000, t1: 1_700_000_600_000 + i * 1000,
      lat0: 10 + a * 0.01, lng0: 10 + b * 0.01,
      lat1: 20 + a * 0.01, lng1: 10.6 + b * 0.01,
      km: 5, fare: 10, currency: 'MYR', provider: 'uber', product: 'UberX', city: 'Grid',
      status: 'completed', cancelled: false, hour: 0, weekday: 0, month: 1, minutes: 10,
      speedKmh: 30, bearing: 90, fareRank: 0.5,
    });
  }
  return out;
}

const BUILDERS = { city: city.build, cityGreenhouse, cityMeadow, cityMushroom, cityReef, cityLiana } as const;

// Golden signatures recorded from the pre-optimisation builders: the perf work must leave every
// bucket, hit and bound byte-identical.
const GOLDEN: Record<string, string> = {
  'sample/city': 'bd9b8cab,3642e5e2,a5b6a912,a8aea282|8fbb4d51,d5324eba,de682315,92795e5d|-|29:322a61a5|-1.06,-0.06,-1.03,1.06,0.6592663043478261,1.03|{"azimuthDeg":28,"polarDeg":60,"distanceMul":1.82}|true',
  'synth/city': 'fd6a4c99,42c0920d,403081ff,eaccec50|ef00fdad,87fc8077,af69fd55,0dc0238f|-|33:ad4f22e3|-1.06,-0.06,-1.03,1.06,0.6615081521739131,1.03|{"azimuthDeg":28,"polarDeg":60,"distanceMul":1.82}|true',
  'sample/cityGreenhouse': 'a483848b,fb5aa557,a831a2b8,ea24cee2|695b9f22,e29be95b,e6b10a8a,89860e9a|-|29:ce08b0ab|-1.06,-0.05,-1.03,1.06,0.6960822306238186,1.03|{"azimuthDeg":32,"polarDeg":62,"distanceMul":1.88}|true',
  'synth/cityGreenhouse': 'cc248522,f44c1eea,d67ace88,b5591810|46324c62,d5221d5d,d5ed19ed,efa78e00|-|33:5edbb0a7|-1.06,-0.05,-1.03,1.06,0.6981498109640831,1.03|{"azimuthDeg":32,"polarDeg":62,"distanceMul":1.88}|true',
  'sample/cityMeadow': '401b4945,d0dd2c8e,db8177ab,37567e7d|0348f7a9,383f75cf,661fa141,30b17d5a|-|29:68b70c0b|-1.06,-0.05,-1.03,1.06,0.7492377126654065,1.03|{"azimuthDeg":18,"polarDeg":66,"distanceMul":1.72}|true',
  'synth/cityMeadow': 'aac1810b,32ce3b3a,1478e6cb,0382d859|679b63f4,6ffe1ec4,f5be541b,348be4f4|-|33:d440ee28|-1.06,-0.05,-1.03,1.06,0.7516514650283554,1.03|{"azimuthDeg":18,"polarDeg":66,"distanceMul":1.72}|true',
  'sample/cityMushroom': '432685b3,cf93c2a6,04ba69ec,370064f9|a4602758,acf6aecb,9e6abef7,42b2e77e|-|29:2b347083|-1.06,-0.05,-1.03,1.06,0.7320515122873347,1.03|{"azimuthDeg":26,"polarDeg":64,"distanceMul":1.74}|true',
  'synth/cityMushroom': '15c044c8,5194302c,db52576c,82697f85|f6b3735f,d94c9f8b,b0569f8f,3d9e3be8|-|33:d993147b|-1.06,-0.05,-1.03,1.06,0.7348409735349717,1.03|{"azimuthDeg":26,"polarDeg":64,"distanceMul":1.74}|true',
  'sample/cityReef': '004b6e9a,c529cf13,f3309856,6adae6f5|fe97654c,bf484fd4,d8f57159,341b5f76|-|29:bc450f38|-1.06,-0.05,-1.03,1.06,0.6482325141776938,1.03|{"azimuthDeg":26,"polarDeg":58,"distanceMul":1.8}|true',
  'synth/cityReef': 'c5f3fcdf,fcd038a3,76606f2e,99196669|d2632aad,5bb8368f,f9513b91,00177990|-|33:340b3769|-1.06,-0.05,-1.03,1.06,0.6497684310018904,1.03|{"azimuthDeg":26,"polarDeg":58,"distanceMul":1.8}|true',
  'sample/cityLiana': '0e8b38e5,ec219186,b8636d4e,79a99c05|baac3be8,4cdf2e9a,ace42f1c,b018a09d|-|29:ab566936|-1.06,-0.05,-1.03,1.06,0.92,1.03|{"azimuthDeg":8,"polarDeg":74,"distanceMul":1.8}|true',
  'synth/cityLiana': '7e9d9d53,67b4bd46,daae3ef8,77b86ee1|d10b4f33,ed223d48,eac29cfd,cd60ae15|-|33:5a347e34|-1.06,-0.05,-1.03,1.06,0.92,1.03|{"azimuthDeg":8,"polarDeg":74,"distanceMul":1.8}|true',
};

describe('render scene construction performance', () => {
  it('keeps CANOPY builder output byte-identical (golden signatures)', () => {
    const synthTrips = synth(420);
    const actual: Record<string, string> = {};
    for (const [name, build] of Object.entries(BUILDERS)) {
      actual[`sample/${name}`] = sig(build(fixture, FULL, 1234));
      actual[`synth/${name}`] = sig(build(synthTrips, Infinity, 1234));
    }
    expect(actual).toEqual(GOLDEN);
  });

  it('memoises regionMap per trips array and keeps the atlas identical for copies', () => {
    const trips = synth(120);
    const a = regionMap(trips);
    expect(regionMap(trips)).toBe(a); // same immutable array -> same cached atlas
    const copy = trips.slice();
    const b = regionMap(copy);
    expect(b).not.toBe(a); // a new array is fitted afresh
    expect(b.panelOf).toEqual(a.panelOf);
    expect(b.panels.length).toBe(a.panels.length);
    for (let p = 0; p < a.panels.length; p++) {
      const pa = a.panels[p], pb = b.panels[p];
      expect([pa.cx, pa.cz, pa.hw, pa.hh, pa.count]).toEqual([pb.cx, pb.cz, pb.hw, pb.hh, pb.count]);
      for (const t of trips.slice(0, 40)) {
        if (t.lat0 === null || t.lng0 === null) continue;
        expect(pa.project(t.lat0, t.lng0)).toEqual(pb.project(t.lat0, t.lng0));
      }
    }
  });

  it('handles empty and non-spatial trip lists through the cache', () => {
    const empty: Trip[] = [];
    const a = regionMap(empty);
    expect(regionMap(empty)).toBe(a);
    expect(a.panels).toHaveLength(1);
    expect(a.panelOf).toEqual([]);
    expect(a.panels[0].project(12.3, 45.6)).toEqual([0, 0]);
    const blank = synth(20).map((t) => ({ ...t, lat0: null, lng0: null, lat1: null, lng1: null }));
    const b = regionMap(blank);
    expect(regionMap(blank)).toBe(b);
    expect(b.panels).toHaveLength(1);
    expect(new Set(b.panelOf)).toEqual(new Set([0]));
    // cached atlas is untouched by building scenes from the same array
    const scene = city.build(blank, Infinity, 3);
    expect(scene.hits).toEqual([]);
    expect(regionMap(blank).panels[0].count).toBe(0);
  });

  it('builds worst-case disjoint pickup/drop cells without quadratic scans', () => {
    // warm up the JIT on a small slice first
    for (const build of [cityGreenhouse, cityMeadow, cityMushroom, cityReef]) {
      const warm = disjointCells(400);
      build(warm, Infinity, 7);
      expect(regionMap(warm).panels.length).toBeGreaterThanOrEqual(1);
    }
    const trips = disjointCells(12000);
    const t0 = performance.now();
    const scenes = [
      cityGreenhouse(trips, Infinity, 7),
      cityMeadow(trips, Infinity, 7),
      cityMushroom(trips, Infinity, 7),
      cityReef(trips, Infinity, 7),
    ];
    const elapsed = performance.now() - t0;
    console.log(`disjoint 12k pickup/drop cells: four CANOPY biome builds in ${elapsed.toFixed(0)}ms`);
    for (const s of scenes) {
      expect((s.lines?.bright.length ?? 0) + (s.points?.bright.length ?? 0)).toBeGreaterThan(0);
      expect(s.hits.length).toBeGreaterThan(0);
    }
    // Linear cell membership keeps four 12k x 12k builds in the low seconds; the old O(P*D) .some()
    // scan cost several seconds per builder on its own and could not stay under this bound.
    expect(elapsed).toBeLessThan(12000);
  });

  it('keeps trail tie-break ordering deterministic for tied timestamps', () => {
    const tied = synth(90);
    for (const [name, build] of Object.entries(BUILDERS)) {
      const a = build(tied, Infinity, 99);
      const b = build(tied.slice(), Infinity, 99);
      expect(sig(a), name).toBe(sig(b));
      expect(sig(build(tied, Infinity, 123)), name).not.toBe(sig(a));
    }
  });
});
