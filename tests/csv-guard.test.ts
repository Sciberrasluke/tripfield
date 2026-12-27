import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { loadTrips } from '../src/data/index';
import { MAX_CSV_CELLS, MAX_CSV_COLUMNS } from '../src/data/limits';
import { LoadError } from '../src/data/types';

const HEADER = 'City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng,Distance (miles),Fare Amount,Fare Currency';
const ROW = 'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3.1,101.6,2025-01-01T00:10:00Z,3.2,101.7,2.0,12.50,MYR';

function expectTooBig(csv: string): void {
  let caught: unknown;
  try {
    loadTrips(strToU8(csv), 'probe.csv');
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(LoadError);
  expect((caught as LoadError).kind).toBe('too-big');
}

describe('CSV pre-parse guards', () => {
  it('rejects a single very wide data row as too-big before parsing', () => {
    expectTooBig(`${HEADER}\n${'v,'.repeat(MAX_CSV_COLUMNS + 10)}v`);
    // Mirrors the probe: one row with hundreds of thousands of commas.
    expectTooBig(`${HEADER}\n${'v,'.repeat(200_000)}v`);
  });

  it('accepts quoted commas, escaped quotes and quoted newlines inside a data cell', () => {
    const row = `"KL, ""Central""\nRegion",UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3.1,101.6,2025-01-01T00:10:00Z,3.2,101.7,2.0,12.50,MYR`;
    const res = loadTrips(strToU8(`${HEADER}\n${row}\n`), 'quoted.csv');
    expect(res.trips).toHaveLength(1);
    expect(res.trips[0].city).toBe('KL, "Central" Region');
  });

  it('does not count commas inside a large quoted field as columns', () => {
    const longCell = `"${'a,'.repeat(5000)}"`;
    const row = `${longCell},UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3.1,101.6,2025-01-01T00:10:00Z,3.2,101.7,2.0,12.50,MYR`;
    const res = loadTrips(strToU8(`${HEADER}\n${row}\n`), 'long-quoted.csv');
    expect(res.trips).toHaveLength(1);
    expect(res.trips[0].city.length).toBeLessThanOrEqual(256);
  });

  it('keeps quoted newlines in the header inside one header record', () => {
    const quotedHeader = '"City\n",Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng,Distance (miles),Fare Amount,Fare Currency';
    const res = loadTrips(strToU8(`${quotedHeader}\n${ROW}\n`), 'quoted-header.csv');
    expect(res.trips).toHaveLength(1);
    expect(res.trips[0].city).toBe('KL');
  });

  it('parses CR-only line endings and a trailing newline without a phantom record', () => {
    const cr = loadTrips(strToU8(`${HEADER}\r${ROW}\r`), 'cr.csv');
    expect(cr.trips).toHaveLength(1);
    const crlf = loadTrips(strToU8(`${HEADER}\r\n${ROW}\r\n`), 'crlf.csv');
    expect(crlf.trips).toHaveLength(1);
    const lf = loadTrips(strToU8(`${HEADER}\n${ROW}\n`), 'lf.csv');
    expect(lf.trips).toHaveLength(1);
  });

  it('rejects too many total cells across narrow rows even under the line cap', () => {
    const cols = MAX_CSV_COLUMNS;
    const header = Array.from({ length: cols }, (_, i) => `c${i}`).join(',');
    const row = Array.from({ length: cols }, () => 'v').join(',');
    const rowCount = Math.floor(MAX_CSV_CELLS / cols) + 2;
    expect(rowCount + 1).toBeLessThan(100_000);
    expectTooBig(header + '\n' + Array.from({ length: rowCount }, () => row).join('\n'));
  });

  it('still loads the normal sample fixtures', () => {
    const expected = JSON.parse(readFileSync('tests/fixtures/expected.json', 'utf8')) as { trips: number };
    const csv = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv');
    expect(csv.trips).toHaveLength(expected.trips);
    const zip = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample-uber.zip')), 'sample-uber.zip');
    expect(zip.trips).toHaveLength(expected.trips);
  });
});
