import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { parseCsv } from '../src/data/csv';
import { loadTrips } from '../src/data/index';
import { MAX_CSV_BYTES, MAX_FILE_BYTES, MAX_TRIPS, MAX_ZIP_CSVS, guardCsvSize, guardFileSize } from '../src/data/limits';
import { normalise } from '../src/data/normalize';
import { layoutReceipt } from '../src/render/receipt';
import { LoadError } from '../src/data/types';

const HEADER = 'City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng,Distance (miles),Fare Amount,Fare Currency';
const ROW = 'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3,101,2025-01-01T00:10:00Z,3.1,101.1,2,10,MYR';

function expectKind(fn: () => unknown, kind: string): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(LoadError);
    expect((e as LoadError).kind).toBe(kind);
    return;
  }
  throw new Error('expected LoadError');
}

describe('upload failsafes', () => {
  it('classifies empty, unsupported and binary files clearly', () => {
    expectKind(() => loadTrips(new Uint8Array(0), 'empty.zip'), 'empty');
    expectKind(() => loadTrips(strToU8('hello'), 'notes.pdf'), 'unsupported');
    expectKind(() => loadTrips(strToU8('hello'), 'sheet.xlsx'), 'unsupported');
    expectKind(() => loadTrips(strToU8('%PDF-1.7 ...'), 'trips.csv'), 'unsupported');
    expectKind(() => loadTrips(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), 'trips.csv'), 'unsupported');
    const nul = new Uint8Array(strToU8('City,Product,Request Time\n') .length + 4);
    nul.set(strToU8('City,Product,Request Time\n'), 0);
    expectKind(() => loadTrips(nul, 'nul.csv'), 'unreadable');
  });

  it('classifies damaged/truncated/zip-named text archives as corrupt, and empty archives as not-uber', () => {
    expectKind(() => loadTrips(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 1, 2]), 'broken.zip'), 'corrupt');
    expectKind(() => loadTrips(strToU8(`${HEADER}\n${ROW}\n`), 'really-a-zip.zip'), 'corrupt');
    expectKind(() => loadTrips(new Uint8Array([1, 2, 3, 4, 5]), 'random.zip'), 'corrupt');
    const noCsv = zipSync({ 'readme.txt': strToU8('nothing here') });
    expectKind(() => loadTrips(noCsv, 'empty.zip'), 'not-uber');
    const wrongCsv = zipSync({ 'Uber Data/Rider/trips_data.csv': strToU8('a,b\n1,2\n') });
    const twoBad = zipSync({
      'Uber Data/Rider/trips_data.csv': strToU8('a,b\n1,2\n'),
      'Uber Data/Rider/rider_lifetime_trips-0.csv': strToU8('x,y\n3,4\n'),
    });
    expectKind(() => loadTrips(twoBad, 'two-bad.zip'), 'not-uber');
    expectKind(() => loadTrips(wrongCsv, 'wrong.zip'), 'not-uber');
  });

  it('separates an empty trip table from a table whose rows all lack a usable date', () => {
    expectKind(() => loadTrips(strToU8(`${HEADER}\n`), 'zero.csv'), 'no-trips');
    expectKind(() => loadTrips(strToU8(`${HEADER}\n${'KL,UberX,completed,,,,,,,2,10,MYR'}\n`), 'blank-dates.csv'), 'no-usable-trips');
    expectKind(() => loadTrips(strToU8(`${HEADER}\nKL,UberX,completed,bad,bad,1,2,bad,1,2,2,10,MYR\n`), 'bad-dates.csv'), 'no-usable-trips');

    const mixed = loadTrips(strToU8(`${HEADER}\n${ROW}\nKL,UberX,completed,bad,bad,1,2,bad,1,2,2,10,MYR\n`), 'one-good.csv');
    expect(mixed.trips).toHaveLength(1);
    expect(mixed.rejected).toBe(1);
    expect(mixed.assumedMiles).toBe(false);
  });

  it('reports file/CSV/trip/zip-entry limits without allocating giant plain buffers', () => {
    expect(() => guardFileSize(MAX_FILE_BYTES)).not.toThrow();
    expectKind(() => guardFileSize(MAX_FILE_BYTES + 1), 'too-big');
    expect(() => guardCsvSize(MAX_CSV_BYTES)).not.toThrow();
    expectKind(() => guardCsvSize(MAX_CSV_BYTES + 1), 'too-big');
    expectKind(() => loadTrips(new Uint8Array(MAX_CSV_BYTES + 1), 'big.csv'), 'too-big');
    expectKind(() => loadTrips(strToU8(`${HEADER}\n${'\n'.repeat(100_001)}`), 'sparse-lines.csv'), 'too-big');

    const { headers, rows } = parseCsv([HEADER, ROW].join('\n'));
    const many = new Array<Record<string, string>>(MAX_TRIPS + 1).fill(rows[0]);
    expectKind(() => normalise(many, headers), 'too-big');

    const hugeCsvs: Record<string, Uint8Array> = {};
    for (let i = 0; i <= MAX_ZIP_CSVS; i++) hugeCsvs[`c${i}.csv`] = strToU8('a,b\n1,2\n');
    expectKind(() => loadTrips(zipSync(hugeCsvs), 'many-csvs.zip'), 'too-big');
  });

  it('skips an oversized non-trip CSV before inflating it, but refuses an oversized trip CSV', () => {
    const big = new Uint8Array(MAX_CSV_BYTES + 1);
    const smallTrip = strToU8(`${HEADER}\n${ROW}\n`);
    const withEats = zipSync({
      'Uber Data/Eats/eats_order_details-0.csv': big,
      'Uber Data/Rider/rider_lifetime_trips-0.csv': smallTrip,
    }, { level: 0 });
    const ok = loadTrips(withEats, 'mixed.zip');
    expect(ok.trips).toHaveLength(1);
    expect(ok.warnings.some((w) => w.includes('oversized CSV'))).toBe(true);

    const withBigTrip = zipSync({ 'Rider/trips_data.csv': big }, { level: 0 });
    expectKind(() => loadTrips(withBigTrip, 'huge.zip'), 'too-big');
  });

  it('merges numbered lifetime chunks, removes exact duplicates across files, and keeps unique services', () => {
    const lifetimeHeader = 'city_name,currency_code,product_type_name,request_timestamp_utc,begintrip_timestamp_utc,begintrip_lat,begintrip_lng,dropoff_timestamp_utc,dropoff_lat,dropoff_lng,trip_distance_miles,client_upfront_fare_local,status';
    const rowA = 'London,GBP,UberX,2024-01-02 03:04:05,2024-01-02 03:05:00,51.5,-0.12,2024-01-02 03:20:00,51.51,-0.13,2.0,12.50,completed';
    const rowB = 'London,GBP,Uber Boat,2024-01-03 10:00:00,2024-01-03 10:05:00,51.51,-0.12,2024-01-03 10:30:00,51.50,-0.10,3.0,9.00,completed';
    const zip = zipSync({
      'Uber Data/Rider/rider_lifetime_trips-0.csv': strToU8([lifetimeHeader, rowA, rowB].join('\n')),
      'Uber Data/Rider/rider_lifetime_trips-1.csv': strToU8([lifetimeHeader, rowB, rowB.replace('Uber Boat', 'Uber Train')].join('\n')),
    });
    const res = loadTrips(zip, 'chunks.zip');
    expect(res.trips).toHaveLength(3);
    expect(res.trips.map((t) => t.product)).toEqual(['UberX', 'Uber Boat', 'Uber Train']);
    expect(res.warnings.some((w) => w.includes('merging 2 files'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('duplicate trip row'))).toBe(true);
  });

  it('keeps long regional service names whole in data and abbreviates them safely on the receipt', () => {
    const res = loadTrips(strToU8(`${HEADER}\nKL,Uber Boat by Thames Clippers,completed,2025-01-01T00:00:00Z,2025-01-01T00:05:00Z,51.5,-0.12,2025-01-01T00:20:00Z,51.51,-0.13,3.0,9.00,GBP\n`), 'boat.csv');
    expect(res.trips[0].product).toBe('Uber Boat by Thames Clippers');
    const layout = layoutReceipt(res.trips, res.trips[0].t0);
    expect(layout.blocks[0].line1).toContain('UBER BOAT BY TH…');
    expect(layout.blocks[0].line1.length).toBe(52);
  });

  it('treats negative distance as missing; the fixture reports its rejected rows', () => {
    const neg = loadTrips(strToU8(`${HEADER}\nKL,UberX,completed,2025-01-01T00:00:00Z,,1,2,,1,2,-2,10,MYR\n`), 'neg.csv');
    expect(neg.trips[0].km).toBeNull();
    const fixture = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv');
    expect(fixture.trips).toHaveLength(40);
    expect(fixture.rejected).toBe(2);
    expect(fixture.assumedMiles).toBe(false);
  });

  it('counts CR-only line endings toward the CSV line cap', () => {
    const text = 'a,b\r' + '1,2\r'.repeat(100_005);
    expectKind(() => loadTrips(strToU8(text), 'cr-only.csv'), 'too-big');
  });

  it('falls back to header-matching CSVs when a preferred Rider path is junk', () => {
    const zip = zipSync({
      'Uber Data/Rider/trips_data.csv': strToU8('a,b\n1,2\n'),
      'Uber Data/Other/trips_export.csv': strToU8(`${HEADER}\n${ROW}\n`),
    });
    const out = loadTrips(zip, 'fallback.zip');
    expect(out.trips).toHaveLength(1);
    expect(out.trips[0].lat0).toBeCloseTo(3, 10);
  });
});
