import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { parseCsv } from '../src/data/csv';
import { normalise } from '../src/data/normalize';
import { derive } from '../src/data/derive';
import { loadTrips } from '../src/data/index';
import { LoadError } from '../src/data/types';
import type { TripBase } from '../src/data/types';

const HEADER = 'City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng,Distance (miles),Fare Amount,Fare Currency';

function rowsOf(rows: string[]) {
  const { headers, rows: parsed } = parseCsv([HEADER, ...rows].join('\n'));
  return normalise(parsed, headers);
}

describe('M1 data pipeline edge cases', () => {
  it('validates coordinate bounds and keeps zero as a real value', () => {
    const r = rowsOf([
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,90,-180,2025-01-01T00:10:00Z,-90,180,1,1,MYR',
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,90.0001,180.0001,2025-01-01T00:10:00Z,0,0,1,1,MYR',
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,0,0,2025-01-01T00:10:00Z,0.1,0.1,1,1,MYR',
    ]);
    expect(r.trips[0].lat0).toBe(90);
    expect(r.trips[0].lng0).toBe(-180);
    expect(r.trips[0].lat1).toBe(-90);
    expect(r.trips[0].lng1).toBe(180);
    expect(r.trips[1].lat0).toBeNull();
    expect(r.trips[1].lng0).toBeNull();
    expect(r.trips[1].lat1).toBe(0);
    expect(r.trips[1].lng1).toBe(0);
    expect(r.trips[2].lat0).toBe(0);
    expect(r.trips[2].lng0).toBe(0);
  });

  it('falls back to Request Time when Begin Trip Time is invalid, and rejects rows with neither', () => {
    const r = rowsOf([
      'KL,UberX,completed,2025-01-01T00:00:00Z,not-a-date,1,2,2025-01-01T00:10:00Z,1,2,1,1,MYR',
      'KL,UberX,completed,bad,bad,1,2,2025-01-01T00:10:00Z,1,2,1,1,MYR',
      'KL,UberX,completed,2025-01-01T00:00:00Z,,1,2,2025-01-01T00:10:00Z,1,2,1,1,MYR',
    ]);
    expect(r.trips).toHaveLength(2);
    expect(r.rejected).toBe(1);
    expect(r.trips[0].t0).toBe(Date.parse('2025-01-01T00:00:00Z'));
    expect(r.trips[1].t0).toBe(Date.parse('2025-01-01T00:00:00Z'));
    expect(r.trips[0].status).toBe('completed');
  });

  it('keeps a negative duration but nulls the speed; missing dropoff time still allows a bearing', () => {
    const r = rowsOf([
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:10:00Z,3,101,2025-01-01T00:05:00Z,3.1,101.1,2,1,MYR',
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:10:00Z,3,101,,3.1,101.1,2,1,MYR',
    ]);
    const d = derive(r.trips);
    expect(d[0].minutes).toBe(-5);
    expect(d[0].speedKmh).toBeNull();
    expect(d[0].bearing).not.toBeNull();
    expect(d[1].t1).toBeNull();
    expect(d[1].minutes).toBeNull();
    expect(d[1].speedKmh).toBeNull();
    expect(d[1].bearing as number).toBeGreaterThan(0);
  });

  it('parses formatted money, misses and ties correctly', () => {
    const r = rowsOf([
      'KL,UberX,completed,2025-01-01T00:00:00Z,,1,2,,1,2,1,"$1,234.50",MYR',
      'KL,UberX,completed,2025-01-01T00:00:00Z,,1,2,,1,2,1,RM 10,MYR',
      'KL,UberX,completed,2025-01-01T00:00:00Z,,1,2,,1,2,1,n/a,MYR',
    ]);
    expect(r.trips[0].fare).toBe(1234.5);
    expect(r.trips[1].fare).toBe(10);
    expect(r.trips[2].fare).toBeNull();
    expect(r.trips[2].km).toBe(1 * 1.609344);

    const tie: TripBase = { ...r.trips[1], fare: 10, currency: 'MYR' };
    const ranked = derive([tie, { ...tie, fare: 10 }, { ...tie, fare: 20 }, { ...tie, fare: 1000, currency: 'SGD' }]);
    expect(ranked[0].fareRank).toBeCloseTo(1 / 3, 10); // (0 less + 0.5 * 2 equal) / 3
    expect(ranked[2].fareRank).toBeCloseTo(2.5 / 3, 10);
    expect(ranked[3].fareRank).toBe(0.5);
  });

  it('loadTrips reports load errors for HTML, truncated zips and zip-named text files', () => {
    const expectKind = (fn: () => unknown, kind: string) => {
      try {
        fn();
      } catch (e) {
        expect(e).toBeInstanceOf(LoadError);
        expect((e as LoadError).kind).toBe(kind);
        return;
      }
      throw new Error('expected LoadError');
    };
    expectKind(() => loadTrips(strToU8('<html><body>nope</body></html>'), 'x.csv'), 'not-uber');
    expectKind(() => loadTrips(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 1, 2]), 'broken.zip'), 'corrupt');
    expectKind(() => loadTrips(strToU8('City,Product,Request Time\nKL,UberX,2025-01-01T00:00:00Z\n'), 'really-a-zip.zip'), 'corrupt');
  });

  it('merges two identical header-matching CSVs inside a zip and removes the duplicate', () => {
    const csv = strToU8('City,Product,Request Time\nKL,UberX,2025-01-01T00:00:00Z\n');
    const zip = zipSync({ 'a/one.csv': csv, 'b/two.csv': csv });
    const res = loadTrips(zip, 'two.zip');
    expect(res.trips).toHaveLength(1); // identical rows merged + exact-duplicate removed
    expect(res.warnings.some((w) => w.includes('2 trip CSV candidates'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('duplicate trip row'))).toBe(true);
  });

  it('reads the Rider lifetime export zip layout and treats zone-less UTC timestamps as UTC', () => {
    const lifetimeHeader = 'city_name,currency_code,product_type_name,request_timestamp_utc,begintrip_timestamp_utc,begintrip_lat,begintrip_lng,dropoff_timestamp_utc,dropoff_lat,dropoff_lng,trip_distance_miles,client_upfront_fare_local,original_fare_local,status,flow,tip_amount_local_currency';
    const lifetimeRows = [
      'London,GBP,uberX,2024-01-02 03:04:05,2024-01-02 03:05:00,51.5,-0.12,2024-01-02 03:20:00,51.51,-0.13,2.0,12.50,13.00,completed,UberX,1.00',
      'London,GBP,,2024-01-03 10:00:00,,51.5,-0.12,,,,,,,rider_canceled,UberX,',
    ];
    const eats = strToU8('order_uuid,store_name,total\nabc,Pret,12.00\n');
    const zip = zipSync({
      'Uber Data/Eats/eats_order_details-0.csv': eats,
      'Uber Data/Rider/rider_lifetime_trips-0.csv': strToU8([lifetimeHeader, ...lifetimeRows].join('\n')),
    });
    const res = loadTrips(zip, 'Uber Data Request TEST.zip');
    expect(res.trips).toHaveLength(2);
    const [a, b] = res.trips;
    expect(a.t0).toBe(Date.UTC(2024, 0, 2, 3, 5, 0));
    expect(a.t1).toBe(Date.UTC(2024, 0, 2, 3, 20, 0));
    expect(a.km).toBeCloseTo(2.0 * 1.609344, 10);
    expect(a.fare).toBe(12.5);
    expect(a.currency).toBe('GBP');
    expect(a.product).toBe('uberX');
    expect(a.city).toBe('London');
    expect(a.lat0).toBe(51.5);
    expect(a.lat1).toBe(51.51);
    expect(a.cancelled).toBe(false);
    expect(a.hour).toBe(3);
    expect(b.t0).toBe(Date.UTC(2024, 0, 3, 10, 0, 0));
    expect(b.cancelled).toBe(true);
    expect(b.lat1).toBeNull();
    expect(b.km).toBeNull();
    expect(b.fare).toBeNull();
  });

  it('alias priority ignores header order: UTC timestamps and upfront fare win over local/original', () => {
    const header = 'city_name,currency_code,product_type_name,begintrip_timestamp_local,begintrip_timestamp_utc,request_timestamp_local,request_timestamp_utc,begintrip_lat,begintrip_lng,dropoff_timestamp_local,dropoff_timestamp_utc,dropoff_lat,dropoff_lng,original_fare_local,client_upfront_fare_local,trip_distance_miles,status';
    const row = 'London,GBP,uberX,2024-01-02 11:05:00,2024-01-02 03:05:00,2024-01-02 11:04:00,2024-01-02 03:04:00,51.5,-0.12,2024-01-02 11:20:00,2024-01-02 03:20:00,51.51,-0.13,99.99,12.50,2.0,completed';
    const { headers, rows } = parseCsv([header, row].join('\n'));
    const res = derive(normalise(rows, headers).trips);
    expect(res).toHaveLength(1);
    expect(res[0].t0).toBe(Date.UTC(2024, 0, 2, 3, 5, 0));
    expect(res[0].t1).toBe(Date.UTC(2024, 0, 2, 3, 20, 0));
    expect(res[0].fare).toBe(12.5);
    expect(res[0].currency).toBe('GBP');
  });

  it('rejects impossible calendar dates and whitespace-only timestamps instead of rolling them over', () => {
    const { headers, rows } = parseCsv([
      HEADER,
      'KL,UberX,completed,2024-02-31 10:00:00,2024-02-31 10:00:00,3.1,101.6,2024-02-31 10:20:00,3.2,101.7,2,UberX,11.0,MYR',
      'KL,UberX,completed,2024-01-01 24:00:00,2024-01-01 24:00:00,3.1,101.6,2024-01-02 00:20:00,3.2,101.7,2,UberX,11.0,MYR',
      'KL,UberX,completed,2024-01-03 10:00:00.1239,2024-01-03 10:00:00.1239,3.1,101.6,2024-01-03 10:20:00,3.2,101.7,2,UberX,11.0,MYR',
    ].join('\n'));
    const res = derive(normalise(rows, headers).trips);
    expect(res).toHaveLength(1);
    expect(res[0].t0).toBe(Date.UTC(2024, 0, 3, 10, 0, 0, 123));
  });


  it('counts quoted newlines in the header record: a wide quoted header cannot bypass the cell budget', () => {
    const cols = 200;
    const header = '"x\n",' + Array.from({ length: cols - 1 }, (_, i) => `c${i}`).join(',');
    const row = 'v' + ',v'.repeat(cols - 1);
    const csv = header + '\n' + Array.from({ length: 15000 }, () => row).join('\n');
    let caught: unknown = null;
    try { loadTrips(strToU8(csv), 'quoted-header.csv'); } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(LoadError);
    expect((caught as LoadError).kind).toBe('too-big');
  });

  it('caps untrusted text cells so a crafted product/city cannot bloat summaries or DOM', () => {
    const longProduct = 'P'.repeat(600);
    const longCity = 'C'.repeat(600);
    const csv = `${HEADER}\n${longCity},${longProduct},completed,2025-01-01T00:00:00Z,2025-01-01T00:05:00Z,3.1,101.6,2025-01-01T00:20:00Z,3.2,101.7,2.0,9.00,MYR`;
    const res = loadTrips(strToU8(csv), 'long-fields.csv');
    expect(res.trips).toHaveLength(1);
    expect(res.trips[0].product.length).toBe(256);
    expect(res.trips[0].city.length).toBe(256);
  });

  it('treats identical pickup and drop-off coordinates as no bearing rather than fake NORTH', () => {
    const r = rowsOf([
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:10:00Z,3,101,2025-01-01T00:20:00Z,3,101,2,10,MYR',
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:10:00Z,3,101,2025-01-01T00:20:00Z,3.1,101.1,2,10,MYR',
    ]);
    const d = derive(r.trips);
    expect(d[0].bearing).toBeNull();
    expect(d[1].bearing).not.toBeNull();
  });

});
