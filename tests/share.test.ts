import { readFileSync } from 'node:fs';
import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { derive } from '../src/data/derive';
import { loadTrips } from '../src/data/index';
import type { TripBase } from '../src/data/types';
import { decodePlainTrips, decodeTrips } from '../src/share/decode';
import { encodePlainTrips, encodeTrips, fromBase64Url, toBase64Url, truncateUtf8 } from '../src/share/encode';
import { MAX_SHARE_PLAIN_BYTES, ShareError } from '../src/share/types';
import type { SharedState } from '../src/share/types';
import { decodeHash, encodeHash } from '../src/share/url';

const fixture = (name: string): Buffer => readFileSync(`tests/fixtures/${name}`);

interface Expected {
  trips: number;
  cancelled: number;
  missing_dropoff_time: number;
  missing_coords_trips: number;
  currency_counts: Record<string, number>;
}
const expected = JSON.parse(fixture('expected.json').toString('utf8')) as Expected;

const trips = loadTrips(new Uint8Array(fixture('sample.csv')), 'sample.csv').trips;
const sortedTrips = trips
  .map((t, i) => ({ t, i }))
  .sort((a, b) => a.t.t0 - b.t.t0 || a.i - b.i)
  .map((x) => x.t);
const tMin = sortedTrips[0].t0;
const tMax = sortedTrips[sortedTrips.length - 1].t0;

function expectShareError(fn: () => unknown): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(ShareError);
  expect((caught as Error).name).toBe('ShareError');
}

const u16bytes = (v: number): number[] => [v & 255, (v >>> 8) & 255];
const u32bytes = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const compress = (plain: ArrayLike<number>): Uint8Array => deflateSync(Uint8Array.from(plain), { level: 9 });

const base: TripBase = {
  t0: Date.UTC(2025, 0, 1, 0, 0, 0),
  t1: null,
  lat0: null,
  lng0: null,
  lat1: null,
  lng1: null,
  km: null,
  fare: null,
  currency: '',
  provider: 'uber',
  product: '',
  city: '',
  status: 'completed',
  cancelled: false,
};
const tripBase = (over: Partial<TripBase>): TripBase => ({ ...base, ...over });

describe('M5 share codec', () => {
  it('round-trips the sample.csv fixture: count, order, fields, rounding, nulls and mixed currency', () => {
    const encoded = encodeTrips(trips);
    expect(encoded.length).toBeLessThan(4096);
    const b64 = toBase64Url(encoded);
    expect(b64.length).toBeLessThan(4096);
    expect(b64).not.toContain('=');

    const decoded = decodeTrips(encoded);
    expect(decoded).toHaveLength(expected.trips);
    expect(decoded).toHaveLength(sortedTrips.length);
    expect(decoded).toHaveLength(40);

    for (let i = 0; i < decoded.length; i++) {
      const d = decoded[i];
      const s = sortedTrips[i];
      if (i > 0) expect(d.t0).toBeGreaterThanOrEqual(decoded[i - 1].t0);
      expect(d.t0).toBe(s.t0);
      expect(d.t1).toBe(s.t1);

      if (s.lat0 === null) expect(d.lat0).toBeNull();
      else expect(d.lat0).toBe(Math.round(s.lat0 * 1e5) / 1e5);
      if (s.lng0 === null) expect(d.lng0).toBeNull();
      else expect(d.lng0).toBe(Math.round(s.lng0 * 1e5) / 1e5);
      if (s.lat1 === null) expect(d.lat1).toBeNull();
      else expect(d.lat1).toBe(Math.round(s.lat1 * 1e5) / 1e5);
      if (s.lng1 === null) expect(d.lng1).toBeNull();
      else expect(d.lng1).toBe(Math.round(s.lng1 * 1e5) / 1e5);

      if (s.km === null) expect(d.km).toBeNull();
      else expect(d.km).toBe(Math.round(s.km * 100) / 100);
      if (s.fare === null) expect(d.fare).toBeNull();
      else expect(d.fare).toBe(Math.round(s.fare * 100) / 100);

      expect(d.currency).toBe(s.currency);
      expect(d.product).toBe(s.product);
      expect(d.status).toBe(s.status);
      expect(d.cancelled).toBe(s.cancelled);
      expect(d.provider).toBe('uber');
      expect(d.city).toBe('');

      // derive() runs on decode
      expect(d.hour).toBe(s.hour);
      expect(d.weekday).toBe(s.weekday);
      expect(d.month).toBe(s.month);
      if (s.t1 === null) {
        expect(d.minutes).toBeNull();
        expect(d.speedKmh).toBeNull();
      } else {
        expect(d.minutes).toBe(s.minutes);
        if (d.km !== null && d.minutes !== null && d.minutes > 0) {
          expect(d.speedKmh).toBeCloseTo(d.km / (d.minutes / 60), 8);
        }
      }
      if (d.lat0 !== null && d.lng0 !== null && d.lat1 !== null && d.lng1 !== null) {
        expect(d.bearing).not.toBeNull();
        expect(d.bearing as number).toBeCloseTo(s.bearing as number, 4);
      } else {
        expect(d.bearing).toBeNull();
      }
      if (s.fare === null) expect(d.fareRank).toBeNull();
      else expect(d.fareRank as number).toBeCloseTo(s.fareRank as number, 10);
    }

    expect(decoded.filter((t) => t.t1 === null)).toHaveLength(expected.missing_dropoff_time);
    expect(decoded.filter((t) => t.lat0 === null && t.lng0 === null && t.lat1 === null && t.lng1 === null))
      .toHaveLength(expected.missing_coords_trips);
    expect(decoded.filter((t) => t.cancelled)).toHaveLength(expected.cancelled);

    const counts: Record<string, number> = {};
    for (const t of decoded) counts[t.currency] = (counts[t.currency] ?? 0) + 1;
    expect(counts).toEqual(expected.currency_counts);

    const missingDropoffTime = decoded.filter((t) => t.t1 === null);
    expect(missingDropoffTime).toHaveLength(1);
    expect(missingDropoffTime[0].lat0).not.toBeNull();
    expect(missingDropoffTime[0].lng0).not.toBeNull();
    expect(missingDropoffTime[0].lat1).not.toBeNull();
    expect(missingDropoffTime[0].lng1).not.toBeNull();

    const known = decoded.find((t) => t.t0 === Date.parse('2025-03-14T08:12:00Z'));
    expect(known).toBeDefined();
    expect(known!.hour).toBe(8);
    expect(known!.weekday).toBe(4);
    expect(known!.month).toBe(3);
    expect(known!.currency).toBe('MYR');
    expect(known!.product).toBe('UberX');
    expect(known!.status).toBe('completed');
  });

  it('preserves independent pickup/drop-off coordinate pairs and nulls on edge trips', () => {
    const T = Date.UTC(2025, 0, 1, 0, 0, 0);
    const edgeBases: TripBase[] = [
      // pickup pair only (drop-off pair absent)
      tripBase({ t0: T + 1000, t1: T + 61000, lat0: 3.1, lng0: 101.7, currency: 'MYR', fare: 10 }),
      // drop-off pair only, no dropoff time
      tripBase({ t0: T + 2000, t1: null, lat1: 3.2, lng1: 101.8, currency: 'MYR', fare: 20, status: 'canceled' }),
      // negative duration -> null; negative km/fare -> null; both pairs kept; uppercase status
      tripBase({
        t0: T + 3000, t1: T + 3000 - 5000, lat0: 3.3, lng0: 101.9, lat1: 3.4, lng1: 102,
        km: -1, fare: -2, currency: 'SGD', product: 'UberXL', status: 'CANCELLED',
      }),
      // zero-length trip -> null t1; unpaired single coordinates dropped; null km/fare
      tripBase({ t0: T + 4000, t1: T + 4000, lat0: 3.5, lng0: null, lat1: null, lng1: 102.1 }),
      // rounding + pickup in second coordinate-flag byte (trip index 4, bit 8)
      tripBase({
        t0: T + 5000, t1: T + 5000 + 9000, lat0: 3.6, lng0: 101.6,
        km: 1.234, fare: 2.346, currency: 'SGD', product: 'Uber Go', status: 'completed',
      }),
    ];
    const encoded = encodeTrips(derive(edgeBases));
    const decoded = decodeTrips(encoded);
    expect(decoded).toHaveLength(5);
    const byT0 = new Map(decoded.map((t) => [t.t0, t]));
    const pickupOnly = byT0.get(T + 1000)!;
    const dropoffOnly = byT0.get(T + 2000)!;
    const negative = byT0.get(T + 3000)!;
    const zero = byT0.get(T + 4000)!;
    const rounded = byT0.get(T + 5000)!;

    expect(pickupOnly.lat0).toBe(3.1);
    expect(pickupOnly.lng0).toBe(101.7);
    expect(pickupOnly.lat1).toBeNull();
    expect(pickupOnly.lng1).toBeNull();
    expect(pickupOnly.t1).toBe(T + 61000);

    expect(dropoffOnly.t1).toBeNull();
    expect(dropoffOnly.lat0).toBeNull();
    expect(dropoffOnly.lng0).toBeNull();
    expect(dropoffOnly.lat1).toBe(3.2);
    expect(dropoffOnly.lng1).toBe(101.8);
    expect(dropoffOnly.cancelled).toBe(true);
    expect(dropoffOnly.status).toBe('canceled');

    expect(negative.t1).toBeNull();
    expect(negative.km).toBeNull();
    expect(negative.fare).toBeNull();
    expect(negative.lat0).toBe(3.3);
    expect(negative.lng0).toBe(101.9);
    expect(negative.lat1).toBe(3.4);
    expect(negative.lng1).toBe(102);
    expect(negative.status).toBe('CANCELLED');
    expect(negative.cancelled).toBe(true);
    expect(negative.product).toBe('UberXL');

    expect(zero.t1).toBeNull();
    expect(zero.lat0).toBeNull();
    expect(zero.lng0).toBeNull();
    expect(zero.lat1).toBeNull();
    expect(zero.lng1).toBeNull();

    expect(rounded.km).toBe(1.23);
    expect(rounded.fare).toBe(2.35);
    expect(rounded.t1).toBe(T + 14000);
    expect(rounded.lat0).toBe(3.6);
    expect(rounded.lng0).toBe(101.6);
    expect(rounded.lat1).toBeNull();

    // Mixed-currency fareRank is computed inside each currency after decoding.
    expect(pickupOnly.fareRank).toBeCloseTo(0.25, 10);
    expect(dropoffOnly.fareRank).toBeCloseTo(0.75, 10);
    expect(negative.fareRank).toBeNull();
    expect(rounded.fareRank).toBeCloseTo(0.5, 10);
  });

  it('rounds timestamps/durations/coordinates and encodes negative/zero/none values as specified', () => {
    const T = Date.UTC(2025, 0, 1, 0, 0, 0);
    const source = derive([
      tripBase({
        t0: T + 400,
        t1: T + 400 + 65600,
        lat0: 3.1415926,
        lng0: 101.700004,
        km: 1.239,
        fare: 2.344,
        currency: 'MYR',
        product: '  spaced  ',
        status: 'Completed',
      }),
    ]);
    const [d] = decodeTrips(encodeTrips(source));
    expect(d.t0).toBe(T);
    expect(d.t1).toBe(T + 66000);
    expect(d.lat0).toBe(3.14159);
    expect(d.lng0).toBe(101.7);
    expect(d.km).toBe(1.24);
    expect(d.fare).toBe(2.34);
    expect(d.product).toBe('  spaced  ');
    expect(d.status).toBe('Completed');
    expect(d.cancelled).toBe(false);
  });

  it('omits index bytes for empty dictionaries and keeps zero km/fare distinct from null', () => {
    const T = Date.UTC(2025, 0, 1, 0, 0, 0);
    const source = derive([tripBase({ t0: T, t1: T + 1000, km: 0, fare: 0, currency: '', product: '', status: '' })]);
    const plain = encodePlainTrips(source);
    expect(Array.from(plain.subarray(plain.length - 3))).toEqual([0, 0, 0]);
    expect(() => decodePlainTrips(plain)).not.toThrow();
    const [d] = decodeTrips(deflateSync(plain, { level: 9 }));
    expect(d.currency).toBe('');
    expect(d.product).toBe('');
    expect(d.status).toBe('');
    expect(d.km).toBe(0);
    expect(d.fare).toBe(0);
    expect(d.cancelled).toBe(false);
    expect(d.t1).toBe(T + 1000);
  });

  it('truncates long UTF-8 strings to 200 bytes without splitting a character', () => {
    const T = Date.UTC(2025, 0, 1, 0, 0, 0);
    const longAscii = derive([tripBase({ t0: T, currency: 'MYR', product: 'a'.repeat(250), status: 'x'.repeat(300) })]);
    const [asciiOut] = decodeTrips(encodeTrips(longAscii));
    expect(asciiOut.product).toBe('a'.repeat(200));
    expect(asciiOut.status).toBe('x'.repeat(200));

    const emoji = '😀'.repeat(60); // 4 bytes each, 240 bytes total
    const longEmoji = derive([tripBase({ t0: T, currency: 'MYR', product: emoji, status: 'completed' })]);
    const [emojiOut] = decodeTrips(encodeTrips(longEmoji));
    expect(emojiOut.product).toBe('😀'.repeat(50));
    expect(new TextEncoder().encode(emojiOut.product).length).toBe(200);
  });

  it('rejects too many distinct dictionary strings when encoding', () => {
    const T = Date.UTC(2025, 0, 1, 0, 0, 0);
    const many = derive(Array.from({ length: 256 }, (_, i) => tripBase({ t0: T + i * 1000, product: `P${i}` })));
    expectShareError(() => encodePlainTrips(many));
  });

  it('base64url helpers round-trip and reject malformed text', () => {
    const raw = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const text = toBase64Url(raw);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Array.from(fromBase64Url(text))).toEqual(Array.from(raw));
    for (const bad of ['', 'A', '***', 'ab+c', 'ab/c', 'ab==', 'abcde=']) {
      expectShareError(() => fromBase64Url(bad));
    }
  });
});

describe('M5 share decoder malformed payloads', () => {
  const SEC = 1_700_000_000;
  // Valid 1-trip payload: empty dictionaries, no coords, null km/fare.
  const minimalPlain = [
    1, ...u32bytes(1), ...u32bytes(SEC), ...u32bytes(60), 0,
    ...u32bytes(0xffffffff), ...u32bytes(0xffffffff), 0, 0, 0,
  ];
  const head = [
    1, ...u32bytes(1), ...u32bytes(SEC), ...u32bytes(60), 0,
    ...u32bytes(0xffffffff), ...u32bytes(0xffffffff),
  ];

  it('decodes the minimal baseline payload', () => {
    const [t] = decodeTrips(compress(minimalPlain));
    expect(t.t0).toBe(SEC * 1000);
    expect(t.t1).toBe((SEC + 60) * 1000);
    expect(t.lat0).toBeNull();
    expect(t.km).toBeNull();
    expect(t.status).toBe('');
  });

  it('rejects bad version, trip counts outside 1..20000, and truncated plain payloads', () => {
    const badVersion = minimalPlain.slice();
    badVersion[0] = 2;
    expectShareError(() => decodeTrips(compress(badVersion)));
    expectShareError(() => decodeTrips(compress([0, ...u32bytes(1)])));
    expectShareError(() => decodeTrips(compress([1, ...u32bytes(0)])));
    expectShareError(() => decodeTrips(compress([1, ...u32bytes(20001)])));
    expectShareError(() => decodeTrips(compress([1, ...u32bytes(0xffffffff)])));

    // Every proper prefix of a minimal payload is invalid.
    for (let cut = 0; cut < minimalPlain.length; cut++) {
      expectShareError(() => decodeTrips(compress(minimalPlain.slice(0, cut))));
    }

    // Truncations of the 40-trip fixture payload at several offsets.
    const samplePlain = encodePlainTrips(trips);
    for (const cut of [1, 4, 5, 10, samplePlain.length >> 1, samplePlain.length - 10, samplePlain.length - 1]) {
      expectShareError(() => decodeTrips(compress(samplePlain.slice(0, cut))));
    }
  });

  it('rejects bad varints, timestamp overflow, and truncated coordinate pairs', () => {
    const prefix = [1, ...u32bytes(2), ...u32bytes(SEC)];
    for (const delta of [
      [0x80], // truncated varint
      [0x80, 0x80, 0x80, 0x80, 0x80], // too many continuation bytes
      [0xff, 0xff, 0xff, 0xff, 0x10], // overflows uint32
      [0x80, 0x00], // non-canonical overlong varint
    ]) {
      expectShareError(() => decodeTrips(compress([...prefix, ...delta])));
    }
    expectShareError(() => decodeTrips(compress([1, ...u32bytes(2), ...u32bytes(0xffffffff), 1])));

    // Flag says pickup pair present, but the coordinates are missing.
    expectShareError(() => decodeTrips(compress([
      1, ...u32bytes(1), ...u32bytes(SEC), ...u32bytes(60), 1,
    ])));
  });

  it('rejects bad dictionary indices, invalid UTF-8, bad string lengths, and trailing plain bytes', () => {
    const badCurrencyIndex = [...head, 1, 3, 77, 89, 82, 1, 0, 0];
    const badProductIndex = [...head, 0, 1, 1, 80, ...u16bytes(1), 0];
    const badStatusIndex = [...head, 0, 0, 1, 1, 83, 1];
    for (const plain of [badCurrencyIndex, badProductIndex, badStatusIndex]) {
      expectShareError(() => decodeTrips(compress(plain)));
    }

    // Invalid UTF-8 sequence in a currency entry.
    expectShareError(() => decodeTrips(compress([...head, 1, 2, 0xc3, 0x28, 0, 0, 0])));
    // Invalid UTF-8 sequence in a product entry.
    expectShareError(() => decodeTrips(compress([...head, 0, 1, 2, 0xff, 0x00])));
    // Entry length runs past the end of the payload.
    expectShareError(() => decodeTrips(compress([...head, 1, 5, 77, 89, 82])));
    // Entry length above the 200-byte encoding limit.
    expectShareError(() => decodeTrips(compress([...head, 1, 201])));

    // A trailing byte after an otherwise valid plain payload.
    expectShareError(() => decodeTrips(compress(minimalPlain.concat([0]))));
  });

  it('rejects truncated compressed streams, empty input, and trailing compressed bytes', () => {
    const encoded = encodeTrips(trips);
    for (const cut of [1, 2, encoded.length >> 1, encoded.length - 1]) {
      expectShareError(() => decodeTrips(encoded.slice(0, cut)));
    }
    expectShareError(() => decodeTrips(new Uint8Array(0)));
    expectShareError(() => decodeTrips(deflateSync(new Uint8Array(0), { level: 9 })));

    const oneTrailing = new Uint8Array(encoded.length + 1);
    oneTrailing.set(encoded);
    oneTrailing[encoded.length] = 0x7f;
    expectShareError(() => decodeTrips(oneTrailing));

    const manyTrailing = new Uint8Array(encoded.length + 3);
    manyTrailing.set(encoded);
    manyTrailing.set([1, 2, 3], encoded.length);
    expectShareError(() => decodeTrips(manyTrailing));

    // Same on a minimal compressed payload.
    const minimalEncoded = compress(minimalPlain);
    expectShareError(() => decodeTrips(new Uint8Array([...minimalEncoded, 0])));
  });

  it('rejects a 3 MB inflate bomb over the 2 MB cap without hanging', () => {
    expect(MAX_SHARE_PLAIN_BYTES).toBe(2 * 1024 * 1024);
    const bombPlain = new Uint8Array(3 * 1024 * 1024);
    const compressed = deflateSync(bombPlain, { level: 9 });
    expect(compressed.length).toBeLessThan(4096);
    const started = Date.now();
    expectShareError(() => decodeTrips(compressed));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('M5 share URL fragment', () => {
  const fullState: SharedState = {
    trips,
    presetId: 'roads',
    seed: 123456789,
    camera: { az: 123.45, pol: 42.1, dist: 2.55 },
    cutoff: tMax,
  };
  const midCutoff = sortedTrips[10].t0;

  function parseParams(hash: string): Map<string, string> {
    const map = new Map<string, string>();
    for (const part of hash.slice(1).split('&')) {
      const eq = part.indexOf('=');
      map.set(part.slice(0, eq), part.slice(eq + 1));
    }
    return map;
  }

  function mutateHash(
    valid: string,
    overrides: Record<string, string | null>,
    order: readonly string[] = ['v', 'p', 's', 'c', 't', 'd'],
  ): string {
    const map = parseParams(valid);
    const out: string[] = [];
    for (const key of order) {
      const value = Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : map.get(key);
      if (value === null || value === undefined) continue;
      out.push(`${key}=${value}`);
    }
    return `#${out.join('&')}`;
  }

  it('encodeHash/decodeHash round-trip trips, preset, seed, camera and cutoff', () => {
    const state: SharedState = { ...fullState, cutoff: midCutoff };
    const baseUrl = 'https://tripfield.example/';
    const hash = encodeHash(state, baseUrl);
    expect(hash).not.toBeNull();
    const visible = sortedTrips.filter((tr) => tr.t0 <= midCutoff);
    expect(hash!).toBe('#v=1&p=roads&s=123456789&c=123.45,42.10,2.55&t=' + Math.round(midCutoff / 1000) + '&d=' + hash!.split('&d=')[1]);
    expect(hash!).toMatch(new RegExp('^#v=1&p=roads&s=123456789&c=123\\.45,42\\.10,2\\.55&t=' + Math.round(midCutoff / 1000) + '&d=[A-Za-z0-9_-]+$'));

    const decoded = decodeHash(hash!);
    expect(decoded).not.toBeNull();
    expect(decoded!.presetId).toBe('roads');
    expect(decoded!.seed).toBe(123456789);
    expect(decoded!.camera).toEqual({ az: 123.45, pol: 42.1, dist: 2.55 });
    expect(decoded!.cutoff).toBe(midCutoff);
    expect(decoded!.trips).toEqual(decodeTrips(encodeTrips(visible)));
    expect(decoded!.trips.map((t) => t.t0)).toEqual(visible.map((t) => t.t0));
    expect(decoded!.trips.length).toBeLessThan(trips.length);

    const maxState: SharedState = {
      ...fullState,
      presetId: 'odo',
      seed: 0xffffffff,
      camera: { az: 0, pol: 20, dist: 2.4 },
      cutoff: tMax,
    };
    const maxHash = encodeHash(maxState, baseUrl);
    expect(maxHash).not.toBeNull();
    expect(maxHash!).toMatch(/^#v=1&p=odo&s=4294967295&c=0\.00,20\.00,2\.40&d=[A-Za-z0-9_-]+$/);
    const maxDecoded = decodeHash(maxHash!);
    expect(maxDecoded).not.toBeNull();
    expect(maxDecoded!.presetId).toBe('odo');
    expect(maxDecoded!.seed).toBe(0xffffffff);
    expect(maxDecoded!.camera).toEqual({ az: 0, pol: 20, dist: 2.4 });
    expect(maxDecoded!.cutoff).toBe(tMax);
  });

  it('accepts every preset id and uses a safe default base when none is passed', () => {
    for (const id of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as const) {
      const hash = encodeHash({ ...fullState, presetId: id }, 'https://tripfield.example/');
      expect(hash).not.toBeNull();
      expect(decodeHash(hash!)?.presetId).toBe(id);
    }
    const defaultHash = encodeHash(fullState);
    expect(defaultHash).not.toBeNull();
    expect(decodeHash(defaultHash!)).not.toBeNull();
  });

  it('omits t at full history and returns tMax for absent t', () => {
    const hash = encodeHash(fullState, 'https://tripfield.example/');
    expect(hash).not.toBeNull();
    expect(hash!.split('&').some((p) => p.startsWith('t='))).toBe(false);
    const decoded = decodeHash(hash!);
    expect(decoded).not.toBeNull();
    expect(decoded!.cutoff).toBe(tMax);

    const beyond = encodeHash({ ...fullState, cutoff: tMax + 5000 }, 'https://tripfield.example/');
    expect(beyond).not.toBeNull();
    expect(beyond!.split('&').some((p) => p.startsWith('t='))).toBe(false);
    expect(decodeHash(beyond!)!.cutoff).toBe(tMax);
  });

  it('encodes only trips up to the cutoff and clamps a present t to that visible range', () => {
    const hash = encodeHash({ ...fullState, cutoff: midCutoff }, 'https://tripfield.example/')!;
    expect(hash).not.toBeNull();
    const visible = sortedTrips.filter((tr) => tr.t0 <= midCutoff);
    expect(decodeHash(hash)!.trips.map((t) => t.t0)).toEqual(visible.map((t) => t.t0));
    const withT = (t: string): string => hash.replace(/([#&])t=[^&]*/, `$1t=${t}`);
    expect(decodeHash(withT('0'))!.cutoff).toBe(tMin);
    // Editing t upward cannot resurrect rides after the sender's cutoff.
    expect(decodeHash(withT('4294967295'))!.cutoff).toBe(midCutoff);
    expect(decodeHash(withT('4294967295'))!.trips.length).toBe(visible.length);
    const exactSec = Math.round(sortedTrips[5].t0 / 1000);
    expect(decodeHash(withT(String(exactSec)))!.cutoff).toBe(sortedTrips[5].t0);
  });

  it('returns null when base + hash exceeds 48000 chars and allows exactly 48000', () => {
    const hash = encodeHash(fullState, '')!;
    expect(hash.startsWith('#')).toBe(true);
    const room = 48000 - hash.length;
    expect(room).toBeGreaterThan(0);
    expect(encodeHash(fullState, 'b'.repeat(room))).toBe(hash);
    expect(encodeHash(fullState, 'b'.repeat(room + 1))).toBeNull();
    expect(encodeHash(fullState, 'https://tripfield.example/' + 'x'.repeat(48000))).toBeNull();
  });

  it('refuses empty trips and invalid state values on encode', () => {
    expect(encodeHash({ ...fullState, trips: [] }, 'https://x/')).toBeNull();
    expect(encodeHash({ ...fullState, presetId: 'bogus' as never }, 'https://x/')).toBeNull();
    expect(encodeHash({ ...fullState, seed: -1 }, 'https://x/')).toBeNull();
    expect(encodeHash({ ...fullState, seed: 0x100000000 }, 'https://x/')).toBeNull();
    expect(encodeHash({ ...fullState, seed: 1.5 }, 'https://x/')).toBeNull();
    expect(encodeHash({ ...fullState, cutoff: Number.NaN }, 'https://x/')).toBeNull();
    expect(encodeHash({ ...fullState, camera: { az: Number.NaN, pol: 20, dist: 2 } }, 'https://x/')).toBeNull();
    expect(encodeHash({ ...fullState, camera: { az: 0, pol: 20, dist: 1000 } }, 'https://x/')).toBeNull();
  });

  it('decodeHash returns null for malformed hashes and never throws', () => {
    const valid = encodeHash({ ...fullState, cutoff: midCutoff }, 'https://tripfield.example/')!;
    expect(valid).not.toBeNull();
    const map = parseParams(valid);
    const d = map.get('d') as string;

    const bad: string[] = [
      '', '#', 'not a hash', '?v=1', 'https://example.com/#v=1',
      valid + '&x=1', valid + '&', valid + '&&d=' + d,
      valid + '&s=' + map.get('s'),
      valid.replace('v=1', 'v=1&v=1'),
      valid.replace('p=roads', 'p=roads&p=roads'),
      valid + '&d=' + d,
      valid.replace('&s=', '&&s='),
      '#' + 'a'.repeat(48000),
    ];
    for (const h of bad) expect(decodeHash(h)).toBeNull();

    const missingKeys = [
      mutateHash(valid, { v: null }), mutateHash(valid, { p: null }),
      mutateHash(valid, { s: null }), mutateHash(valid, { c: null }),
      mutateHash(valid, { d: null }),
    ];
    for (const h of missingKeys) expect(decodeHash(h)).toBeNull();

    const badValues: Record<string, string>[] = [
      { v: '2' }, { v: '0' }, { v: '01' }, { v: '' },
      { p: 'bogus' }, { p: 'Roads' }, { p: '' },
      { s: '-1' }, { s: '4294967296' }, { s: '1.5' }, { s: 'abc' }, { s: '' }, { s: '1e3' }, { s: '1=2' },
      { c: '' }, { c: '0,20' }, { c: '0,20,2.4,1' }, { c: '0,20,2.4,5,6' },
      { c: 'NaN,20,2.4' }, { c: 'Infinity,20,2.4' }, { c: '0,NaN,2.4' }, { c: '0,20,Infinity' },
      { c: '0,20,nope' }, { c: '720,20,2.4' }, { c: '0,181,2.4' }, { c: '0,20,-1' },
      { c: '0,20,0' }, { c: '0,20,0.001' }, { c: '0,20,1000' }, { c: '0,20,1e9' },
      { t: '-1' }, { t: '1.5' }, { t: 'abc' }, { t: '' }, { t: '1e3' },
      { d: '' }, { d: '@@@' }, { d: 'A' }, { d: 'AAAA' }, { d: d + '=' },
      { d: toBase64Url(new Uint8Array([1, 2, 3, 4])) }, // valid base64url, invalid deflate
    ];
    for (const over of badValues) {
      const hash = mutateHash(valid, over);
      expect(decodeHash(hash)).toBeNull();
    }

    expect(decodeHash(null as unknown as string)).toBeNull();
    expect(decodeHash(undefined as unknown as string)).toBeNull();
    expect(decodeHash(123 as unknown as string)).toBeNull();
  });

  it('truncateUtf8 is linear, byte-exact and never splits a code point', () => {
    expect(truncateUtf8('a'.repeat(250))).toHaveLength(200);
    const emoji = truncateUtf8('😀'.repeat(100));
    expect(emoji).toBe('😀'.repeat(50)); // 4 bytes each -> exactly 200 bytes
    const cjk = truncateUtf8('中'.repeat(100));
    expect(new TextEncoder().encode(cjk).length).toBe(198); // 66 chars x 3 bytes
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) truncateUtf8('Über ' + 'x'.repeat(500) + i);
    expect(performance.now() - t0).toBeLessThan(150);
  });

  it('sub-second cutoffs round down so a share never reveals a trip the sender had not reached', () => {
    const a = sortedTrips[0];
    const b = sortedTrips.find((t) => t.t0 > a.t0)!;
    const cutoff = b.t0 - 1; // excludes trip b
    const hash = encodeHash({ trips: sortedTrips, presetId: 'odo', seed: 3, camera: { az: 10, pol: 20, dist: 2 }, cutoff });
    expect(hash).not.toBeNull();
    const dec = decodeHash(hash!);
    expect(dec).not.toBeNull();
    expect(dec!.cutoff).toBeLessThan(b.t0);
    const before = sortedTrips.filter((t) => t.t0 <= cutoff).length;
    const after = dec!.trips.filter((t) => t.t0 <= dec!.cutoff).length;
    expect(after).toBeLessThanOrEqual(before);
  });

  it('share camera ranges match the renderer clamp (pol 0..85, dist 0.35..4)', () => {
    const base = { trips: sortedTrips, presetId: 'roads' as const, seed: 1, cutoff: tMax };
    expect(encodeHash({ ...base, camera: { az: 10, pol: 85, dist: 4 } })).not.toBeNull();
    expect(encodeHash({ ...base, camera: { az: 10, pol: 0, dist: 0.35 } })).not.toBeNull();
    expect(encodeHash({ ...base, camera: { az: 10, pol: 90, dist: 2 } })).toBeNull();
    expect(encodeHash({ ...base, camera: { az: 10, pol: 20, dist: 5 } })).toBeNull();
    expect(encodeHash({ ...base, camera: { az: 10, pol: 20, dist: 0.2 } })).toBeNull();
  });
});
