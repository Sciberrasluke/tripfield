import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { normHeader, detectCols, isTripsHeader } from '../src/data/aliases';
import { csvEntriesFromZip, pickTripsCsv } from '../src/data/unzip';
import { parseCsv } from '../src/data/csv';
import { normalise } from '../src/data/normalize';
import { derive } from '../src/data/derive';
import { loadTrips } from '../src/data/index';
import { LoadError } from '../src/data/types';
import type { LoadErrorKind, TripBase } from '../src/data/types';

const fixture = (name: string): Buffer => readFileSync(`tests/fixtures/${name}`);

interface Expected {
  rows_total: number;
  trips: number;
  rejected_rows: number;
  cancelled: number;
  missing_dropoff_time: number;
  missing_coords_trips: number;
  spatial_trips: number;
  currency_counts: Record<string, number>;
  known_trip: {
    index: number; t0: string; hour: number; weekday: number; month: number;
    km: number; minutes: number; speed_kmh: number; bearing: number; fare: number;
    currency: string; product: string; city: string; status: string; cancelled: boolean; fare_rank: number;
  };
  odo_total_km: number;
  roads_lines_at_full_cutoff: number;
}
const expected = JSON.parse(fixture('expected.json').toString('utf8')) as Expected;

function expectLoadError(fn: () => unknown, kind: LoadErrorKind): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(LoadError);
  expect((caught as LoadError).kind).toBe(kind);
}

const oneTrip: TripBase = {
  t0: Date.parse('2025-01-01T00:00:00Z'), t1: null,
  lat0: 1, lng0: 2, lat1: null, lng1: null,
  km: null, fare: 12, currency: 'MYR', provider: 'uber',
  product: '', city: '', status: 'completed', cancelled: false,
};

describe('M1 data pipeline', () => {
  it('aliases: sample headers map, renamed headers map, non-trip headers do not', () => {
    const { headers } = parseCsv(fixture('sample.csv').toString('utf8'));
    const cols = detectCols(headers);
    expect(Object.keys(cols)).toHaveLength(15);
    expect(cols).toEqual({
      city: 'City', product: 'Product Type', status: 'Trip or Order Status',
      requestTime: 'Request Time', beginTime: 'Begin Trip Time',
      beginLat: 'Begin Trip Lat', beginLng: 'Begin Trip Lng', beginAddress: 'Begin Trip Address',
      dropoffTime: 'Dropoff Time', dropoffLat: 'Dropoff Lat', dropoffLng: 'Dropoff Lng',
      dropoffAddress: 'Dropoff Address', distance: 'Distance (miles)',
      fareAmount: 'Fare Amount', fareCurrency: 'Fare Currency',
    });
    expect(normHeader('  Distance (miles) ')).toBe('distancemiles');
    expect(isTripsHeader(headers)).toBe(true);

    const renamed = detectCols(['City', 'Product', 'Trip Status', 'Begin Trip Time', 'Distance (km)', 'Fare', 'Currency']);
    expect(renamed).toEqual({
      city: 'City', product: 'Product', status: 'Trip Status', beginTime: 'Begin Trip Time',
      distance: 'Distance (km)', fareAmount: 'Fare', fareCurrency: 'Currency',
    });
    expect(isTripsHeader(['City', 'Product', 'Begin Trip Time'])).toBe(true);
    expect(isTripsHeader(['City', 'Product'])).toBe(false);
    expect(isTripsHeader(['a', 'b'])).toBe(false);
  });

  it('normalise: a km header is used as-is; currency is uppercased; status lowercased', () => {
    const text = [
      'city,product,trip status,begin trip time,begin trip lat,begin trip lng,dropoff time,dropoff lat,dropoff lng,distance km,fare,currency',
      'KL,UberX,Completed,2025-01-01T00:00:00Z,3,101,2025-01-01T00:10:00Z,3.01,101.01,12.5,10,myr',
    ].join('\n');
    const { headers, rows } = parseCsv(text);
    const { trips } = normalise(rows, headers);
    expect(trips).toHaveLength(1);
    expect(trips[0].km).toBe(12.5);
    expect(trips[0].currency).toBe('MYR');
    expect(trips[0].status).toBe('completed');
  });

  it('1. pickTripsCsv selects Rider/trips_data.csv from the fixture zip', () => {
    const entries = csvEntriesFromZip(new Uint8Array(fixture('sample-uber.zip')));
    const paths = entries.map((e) => e.path);
    expect(paths).toContain('Rider/trips_data.csv');
    expect(paths).toContain('rider_other.csv');
    const picked = pickTripsCsv(entries);
    expect(picked.path).toBe('Rider/trips_data.csv');
  });

  it('2. junk bytes are corrupt; a zip without a trip CSV is not-uber', () => {
    expectLoadError(() => csvEntriesFromZip(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), 'corrupt');
    expectLoadError(() => loadTrips(new Uint8Array([1, 2, 3, 4]), 'junk.zip'), 'corrupt');
    const onlyOther = zipSync({ 'x.csv': strToU8('a,b\n1,2\n') });
    expectLoadError(() => pickTripsCsv(csvEntriesFromZip(onlyOther)), 'not-uber');
    expectLoadError(() => loadTrips(onlyOther, 'x.zip'), 'not-uber');
    expectLoadError(() => loadTrips(strToU8('City,Product,Request Time\nKL,UberX,\n'), 'no-times.csv'), 'no-usable-trips');
  });

  it('3. parseCsv keeps the quoted address in one cell', () => {
    const { headers, rows } = parseCsv(fixture('sample.csv').toString('utf8'));
    expect(headers).toHaveLength(15);
    expect(rows).toHaveLength(expected.rows_total);
    expect(rows[0]['Begin Trip Address']).toBe('Jalan Ampang, Kuala Lumpur');
    expect(rows[0]['Dropoff Address']).toBe('Jalan Sultan Ismail, Kuala Lumpur');
  });

  it('4. normalise yields the golden counts on sample.csv', () => {
    const { headers, rows } = parseCsv(fixture('sample.csv').toString('utf8'));
    const out = normalise(rows, headers);
    expect(out.trips).toHaveLength(expected.trips);
    expect(out.rejected).toBe(expected.rejected_rows);
    expect(out.trips.filter((t) => t.cancelled)).toHaveLength(expected.cancelled);
    expect(out.trips.filter((t) => t.lat0 === null)).toHaveLength(expected.missing_coords_trips);
    expect(out.trips.filter((t) => t.t1 === null)).toHaveLength(expected.missing_dropoff_time);
    const counts: Record<string, number> = {};
    for (const t of out.trips) counts[t.currency] = (counts[t.currency] ?? 0) + 1;
    expect(counts).toEqual(expected.currency_counts);
  });

  it('5. derive matches the known trip and ranks fares within currency', () => {
    const { headers, rows } = parseCsv(fixture('sample.csv').toString('utf8'));
    const trips = derive(normalise(rows, headers).trips);
    const k = expected.known_trip;
    const t = trips[k.index];
    expect(t.t0).toBe(Date.parse(k.t0));
    expect(t.hour).toBe(k.hour);
    expect(t.weekday).toBe(k.weekday);
    expect(t.month).toBe(k.month); // 1-based month (March = 3), decided 2026-12-18
    expect(t.km).toBeCloseTo(k.km, 6);
    expect(t.minutes).toBeCloseTo(k.minutes, 6);
    expect(t.speedKmh as number).toBeCloseTo(k.speed_kmh, 4);
    expect(t.bearing as number).toBeCloseTo(k.bearing, 4);
    expect(t.fare).toBe(k.fare);
    expect(t.currency).toBe(k.currency);
    expect(t.product).toBe(k.product);
    expect(t.city).toBe(k.city);
    expect(t.status).toBe(k.status);
    expect(t.cancelled).toBe(k.cancelled);
    expect(t.fareRank as number).toBeCloseTo(k.fare_rank, 6);

    const [only] = derive([oneTrip]);
    expect(only.fareRank).toBe(0.5);
    expect(only.minutes).toBeNull();
    expect(only.speedKmh).toBeNull();
    expect(only.bearing).toBeNull();

    const ranked = derive([
      { ...oneTrip, fare: 10, currency: 'MYR' },
      { ...oneTrip, fare: 20, currency: 'MYR' },
      { ...oneTrip, fare: 1000, currency: 'SGD' },
      { ...oneTrip, fare: null, currency: 'MYR' },
    ]);
    expect(ranked.map((r) => (r.fareRank === null ? null : Number(r.fareRank.toFixed(4))))).toEqual([0.25, 0.75, 0.5, null]);
  });

  it('extra: zip fallback for a renamed trips csv, backslash paths, multiple candidates, BOM+CRLF csv', () => {
    const sampleText = fixture('sample.csv').toString('utf8');
    const sampleBytes = strToU8(sampleText);
    const renamed = zipSync({ 'Rider/trips.csv': sampleBytes, 'rider_other.csv': strToU8('a,b\n1,2\n') });
    expect(pickTripsCsv(csvEntriesFromZip(renamed)).path).toBe('Rider/trips.csv');

    const backslash = zipSync({ 'Rider\\trips_data.csv': strToU8('a,b\n1,2\n') });
    expect(pickTripsCsv(csvEntriesFromZip(backslash)).path).toBe('Rider\\trips_data.csv');

    const dup = zipSync({ 'a/rider/trips_data.csv': sampleBytes, 'b/rider/trips_data.csv': sampleBytes });
    const warnings: string[] = [];
    const picked = pickTripsCsv(csvEntriesFromZip(dup), warnings);
    expect(picked.path).toBe('a/rider/trips_data.csv');
    expect(warnings).toHaveLength(1);

    const crlf = '\uFEFF' + sampleText.replace(/\n/g, '\r\n');
    const res = loadTrips(strToU8(crlf), 'sample.csv');
    expect(res.trips).toHaveLength(expected.trips);
    expect(res.trips[0].km as number).toBeCloseTo(10.2998016, 6);
  });

  it('6. loadTrips on the zip returns 40 trips, 38 spatial, 547.9816 km', () => {
    const res = loadTrips(new Uint8Array(fixture('sample-uber.zip')), 'sample-uber.zip');
    expect(res.trips).toHaveLength(expected.trips);
    const spatial = res.trips.filter((t) => t.lat0 !== null && t.lng0 !== null && t.lat1 !== null && t.lng1 !== null);
    expect(spatial).toHaveLength(expected.spatial_trips);
    const total = res.trips.reduce((sum, t) => sum + (t.km ?? 0), 0);
    expect(Math.abs(total - expected.odo_total_km)).toBeLessThanOrEqual(0.01);
    expect(Array.isArray(res.warnings)).toBe(true);

    const fromCsv = loadTrips(new Uint8Array(fixture('sample.csv')), 'sample.csv');
    expect(fromCsv.trips).toHaveLength(expected.trips);
    expect(fromCsv.trips[0].fareRank as number).toBeCloseTo(expected.known_trip.fare_rank, 6);
  });
});
