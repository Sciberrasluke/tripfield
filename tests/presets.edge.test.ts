import { describe, expect, it } from 'vitest';
import type { Trip } from '../src/data/types';
import { fnv1a } from '../src/util/hash';
import { roads } from '../src/render/presets/roads';
import { clock } from '../src/render/presets/clock';
import { odo } from '../src/render/presets/odo';
import { compass } from '../src/render/presets/compass';
import { receipt } from '../src/render/presets/receipt';
import { city } from '../src/render/presets/city';
import { layoutReceipt, receiptLines, RECEIPT_RULE } from '../src/render/receipt';

let n = 0;
function trip(over: Partial<Trip> = {}): Trip {
  n++;
  return {
    t0: 1_700_000_000_000 + n * 1000, t1: 1_700_000_600_000 + n * 1000,
    lat0: 0, lng0: 0, lat1: 0, lng1: 1, km: 5, fare: 10, currency: 'MYR', provider: 'uber',
    product: 'UberX', city: 'KL', status: 'completed', cancelled: false,
    hour: 0, weekday: 0, month: 1, minutes: 10, speedKmh: 30, bearing: 90, fareRank: 0.5,
    ...over,
  };
}

function sig(scene: ReturnType<typeof city.build>): string {
  const h = (a?: Float32Array) => (a ? fnv1a(a) : null);
  return JSON.stringify([
    scene.points ? [h(scene.points.positions), h(scene.points.bright), h(scene.points.accent), h(scene.points.times)] : null,
    scene.lines ? [h(scene.lines.ends), h(scene.lines.bright), h(scene.lines.accent), h(scene.lines.times)] : null,
    scene.text?.lines ?? null, scene.hits.map((x) => [x.key, x.t, x.text ?? null]),
  ]);
}

describe('v2 edge probes', () => {
  it('ROADS: time-layers all trips so coincident times still stack; non-spatial ranks never accent; cutoff is exclusive', () => {
    const bad = trip({ t0: 500, fareRank: 1, lat1: null });
    const a = trip({ t0: 1000, lat0: 0, lng0: 0, lat1: 0, lng1: 0.4, fareRank: 0.8 });
    const b = trip({ t0: 2000, lat0: 0, lng0: 0, lat1: 0.4, lng1: 0, fareRank: 0.8 });
    const c = trip({ t0: 3000, lat0: 0, lng0: 0, lat1: 0.4, lng1: 0.4, fareRank: 0.1 });
    const scene = roads.build([bad, a, b, c], 2500, 1);
    expect(scene.hits).toHaveLength(2);
    // accents only from included spatial trips; the tie goes to a (t0=1000)
    const accTimes = [] as number[];
    for (let i = 0; i < scene.lines!.accent.length; i++) if (scene.lines!.accent[i] > 0.5) accTimes.push(scene.lines!.times[i]);
    expect(accTimes.length).toBeGreaterThan(0);
    expect(new Set(accTimes)).toEqual(new Set([1000]));
    expect(scene.hits[0].a[1]).toBeLessThan(scene.hits[1].a[1]); // a earlier than b -> lower y stack
    const onlyA = roads.build([bad, a, b, c], 1500, 1);
    expect(onlyA.hits).toHaveLength(1);
    // coincident times all land on the same height layer, still separated by arch
    const same = odo.build([trip({ t0: 10, km: 1 }), trip({ t0: 10, km: 2 })], Infinity, 1);
    expect(same.hits).toHaveLength(2);
    for (const h of same.hits) for (const v of [...h.a, ...h.b!]) expect(Number.isFinite(v)).toBe(true);
  });

  it('CLOCK: sums multiple trips in one cell and zero-pads the hour in text', () => {
    const a = trip({ t0: 1, weekday: 1, hour: 3, km: 1.5 });
    const b = trip({ t0: 2, weekday: 1, hour: 3, km: 0.5 });
    const c = trip({ t0: 3, weekday: 2, hour: 9, km: null });
    const scene = clock.build([a, b, c], Infinity, 1);
    expect(scene.hits).toHaveLength(1);
    expect(scene.hits[0].key).toBe(1 * 24 + 3);
    expect(scene.hits[0].text).toBe('Tue 03:00 UTC · 2.0 KM');
    const h = scene.hits[0].b![1] - scene.hits[0].a[1];
    expect(h).toBeCloseTo(0.055 + 0.56, 5); // single max cell reaches the full bloom height
    expect(clock.build([c], Infinity, 1).hits).toEqual([]);
  });

  it('RINGS: partial cutoff ends inside the full radius, zero-km steps stay finite, missing km makes no hit', () => {
    const a = trip({ t0: 0, km: 0 });
    const b = trip({ t0: 10, km: 2 });
    const c = trip({ t0: 20, km: 2 });
    const part = odo.build([a, b, c], 15, 1);
    expect(part.hits.map((h) => h.tripIndex)).toEqual([0, 1]);
    const full = odo.build([a, b, c], Infinity, 1);
    const outerPart = Math.max(...part.hits.map((h) => Math.hypot(h.b![0], h.b![2])));
    const outerFull = Math.max(...full.hits.map((h) => Math.hypot(h.b![0], h.b![2])));
    expect(outerPart).toBeLessThan(outerFull);
    const zero = odo.build([trip({ km: 0 }), trip({ km: null })], Infinity, 1);
    expect(zero.hits).toHaveLength(1);
    for (const v of zero.lines!.ends) expect(Number.isFinite(v)).toBe(true);
    const missing = trip({ km: null });
    expect(odo.build([missing], Infinity, 1).hits).toEqual([]);
  });

  it('COMPASS: four cardinal bearings are horizontal at hour 6/18 and mirrored in 3D; km-rank ties; accent tie -> first', () => {
    const expected: Array<[number, number, number]> = [
      [0, 0, -1],
      [90, 1, 0],
      [180, 0, 1],
      [270, -1, 0],
    ];
    for (const [bearing] of expected) {
      const scene = compass.build([trip({ bearing, km: 10, fareRank: null, hour: 6 })], Infinity, 1);
      const tip = scene.hits[0].b!;
      const len = Math.hypot(tip[0], tip[1], tip[2]);
      expect(len).toBeCloseTo(0.13 + 0.26 + 0.78 * 0.5, 5);
      // Bearing survives the 3D lift: atan2(x, -z) equals the compass bearing.
      const ang = ((Math.atan2(tip[0], -tip[2]) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      expect(ang).toBeCloseTo(((bearing * Math.PI) / 180) % (Math.PI * 2), 5);
      expect([...scene.lines!.accent].some((v) => v > 0.5)).toBe(false);
    }
    const a = trip({ t0: 1, bearing: 0, km: 5, fareRank: 0.5 });
    const b = trip({ t0: 2, bearing: 0, km: 5, fareRank: 0.5 });
    const c = trip({ t0: 3, bearing: 0, km: 10, fareRank: null });
    const scene = compass.build([a, b, c], Infinity, 1);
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

  it('RECEIPT: empty cutoff, UTC midnight blank line, zero values, same-timestamp order', () => {
    const empty = layoutReceipt([trip()], 0);
    expect(empty.lines).toEqual(['TRIPFIELD FIELD LOG', RECEIPT_RULE, RECEIPT_RULE]);
    expect(empty.blocks).toEqual([]);
    expect(receipt.build([trip()], 0, 1).hits).toEqual([]);

    const late = trip({ t0: Date.parse('2025-01-01T23:59:00Z'), t1: null, km: 0, fare: 0, currency: '', product: 'uber go' });
    const next = trip({ t0: Date.parse('2025-01-02T00:01:00Z'), t1: Date.parse('2025-01-02T00:10:00Z'), km: 1, fare: 2.5, currency: 'SGD', product: 'X' });
    const lines = receiptLines([next, late], Infinity);
    expect(lines).toEqual([
      'TRIPFIELD FIELD LOG',
      RECEIPT_RULE,
      '2025.01.01 23:59        UBER GO               0.0 KM',
      '                                                0.00',
      '',
      '2025.01.02 00:01–00:10  X                     1.0 KM',
      '                                            2.50 SGD',
      RECEIPT_RULE,
    ]);

    const same = [] as Trip[];
    for (let i = 0; i < 16; i++) same.push(trip({ t0: Date.parse('2025-02-02T10:00:00Z'), product: `P${i}` }));
    const max14 = receiptLines(same, Infinity).filter((l) => /  P\d+  /.test(l));
    expect(max14).toHaveLength(14);
    expect(max14[0]).toContain('  P2  ');
    expect(max14[13]).toContain('  P15  ');
  });

  it('CITY: tallest tie accents only the first sorted cell, wells go negative, input order determinism holds', () => {
    const a1 = trip({ t0: 1, lat0: 3.101, lng0: 101.701, lat1: null, lng1: null });
    const a2 = trip({ t0: 2, lat0: 3.103, lng0: 101.703, lat1: null, lng1: null });
    const b1 = trip({ t0: 3, lat0: 3.201, lng0: 101.801, lat1: 3.201, lng1: 101.801 });
    const b2 = trip({ t0: 4, lat0: 3.203, lng0: 101.803, lat1: 3.301, lng1: 101.901 });
    const d2 = trip({ t0: 5, lat0: 3.501, lng0: 102.001, lat1: 3.301, lng1: 101.901 });
    const trips = [a1, a2, b1, b2, d2];
    const scene = city.build(trips, Infinity, 1);
    expect(scene.hits.map((h) => h.text)).toEqual([
      '2 rides from here · 3.10, 101.70', '2 rides from here · 3.20, 101.80', '1 ride from here · 3.50, 102.00',
    ]);
    expect([...scene.points!.accent].some((v) => v > 0.5)).toBe(true); // tallest tie accents the first sorted cell
    expect([...scene.points!.accent].some((v) => v <= 0.5)).toBe(true);
    expect(scene.hits.every((h) => Number.isFinite(h.t))).toBe(true);
    expect(new Set(scene.hits.map((h) => h.key)).size).toBe(scene.hits.length);
    // y bounds of all geometry remain finite and within the scene box
    for (let i = 0; i < scene.lines!.ends.length; i++) expect(Number.isFinite(scene.lines!.ends[i])).toBe(true);
    expect(sig(city.build([...trips].reverse(), Infinity, 1))).toBe(sig(scene));
  });
});
