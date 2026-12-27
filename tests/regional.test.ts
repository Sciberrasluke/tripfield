import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/data/csv';
import { derive } from '../src/data/derive';
import { normalise } from '../src/data/normalize';

function run(header: string, rows: string[]) {
  const { headers, rows: parsed } = parseCsv([header, ...rows].join('\n'));
  const res = normalise(parsed, headers);
  return { res, trips: derive(res.trips) };
}

const BASE_COLS = 'City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng';

describe('regional export differences', () => {
  it('parses classic regional UTC stamps with an explicit zone/UTC suffix as UTC', () => {
    const header = 'City,Product,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng';
    const { trips } = run(header, [
      'Sao Paulo,UberX,COMPLETED,2021-01-13 22:06:46 +0000 UTC,2021-01-13 22:11:10 +0000 UTC,-23.599752,-46.715954',
      'Sao Paulo,UberX,COMPLETED,2021-01-13 22:06:46 UTC,2021-01-13 22:11:10 UTC,-23.599752,-46.715954',
      'Taipei,UberX,COMPLETED,2024-06-01 10:00:00 +0800,2024-06-01 10:05:00 +0800,25.0,121.5',
      'Taipei,UberX,COMPLETED,2024-06-01T10:00:00+08:00,2024-06-01T10:05:00+08:00,25.0,121.5',
    ]);
    expect(trips).toHaveLength(4);
    expect(trips[0].t0).toBe(Date.parse('2021-01-13T22:11:10Z'));
    expect(trips[1].t0).toBe(Date.parse('2021-01-13T22:11:10Z'));
    expect(trips[2].t0).toBe(Date.parse('2024-06-01T02:05:00Z'));
    expect(trips[3].t0).toBe(Date.parse('2024-06-01T02:05:00Z'));
  });

  it('uses the header unit for km, miles and kilometre spellings', () => {
    const mk = (distCol: string, value: string) => run(`${BASE_COLS},${distCol},Fare Amount,Fare Currency`, [
      `KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3,101,2025-01-01T00:10:00Z,3.1,101.1,${value},10,MYR`,
    ]).trips[0].km;
    expect(mk('Distance (km)', '5.2')).toBeCloseTo(5.2, 10);
    expect(mk('Distance (kilometres)', '5.2')).toBeCloseTo(5.2, 10);
    expect(mk('trip_distance_km', '5.2')).toBeCloseTo(5.2, 10);
    expect(mk('Distance (miles)', '5.2')).toBeCloseTo(5.2 * 1.609344, 10);
    expect(mk('trip_distance_miles', '5.2')).toBeCloseTo(5.2 * 1.609344, 10);
    expect(mk('Distance (mi)', '5.2')).toBeCloseTo(5.2 * 1.609344, 10);
  });

  it('honours per-cell units in a single distance column, including mixed regions', () => {
    const header = `${BASE_COLS},Distance,Fare Amount,Fare Currency`;
    const { trips, res } = run(header, [
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3,101,2025-01-01T00:10:00Z,3.1,101.1,5 km,10,EUR',
      'KL,UberX,completed,2025-01-02T00:00:00Z,2025-01-02T00:01:00Z,3,101,2025-01-02T00:10:00Z,3.1,101.1,5 mi,10,USD',
      'KL,UberX,completed,2025-01-03T00:00:00Z,2025-01-03T00:01:00Z,3,101,2025-01-03T00:10:00Z,3.1,101.1,"2,5 km",10,EUR',
      'KL,UberX,completed,2025-01-04T00:00:00Z,2025-01-04T00:01:00Z,3,101,2025-01-04T00:10:00Z,3.1,101.1,1.5 miles,10,USD',
    ]);
    expect(res.assumedMiles).toBe(false);
    expect(trips[0].km).toBeCloseTo(5, 10);
    expect(trips[1].km).toBeCloseTo(5 * 1.609344, 10);
    expect(trips[2].km).toBeCloseTo(2.5, 10);
    expect(trips[3].km).toBeCloseTo(1.5 * 1.609344, 10);
  });

  it('uses whichever of a km or miles column a row fills, and flags a unit-less plain Distance column', () => {
    const both = run(`${BASE_COLS},Distance (km),Distance (miles),Fare Amount,Fare Currency`, [
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3,101,2025-01-01T00:10:00Z,3.1,101.1,2.0,,10,EUR',
      'KL,UberX,completed,2025-01-02T00:00:00Z,2025-01-02T00:01:00Z,3,101,2025-01-02T00:10:00Z,3.1,101.1,,3.0,10,USD',
    ]);
    expect(both.trips[0].km).toBeCloseTo(2.0, 10);
    expect(both.trips[1].km).toBeCloseTo(3.0 * 1.609344, 10);
    expect(both.res.assumedMiles).toBe(false);

    const plain = run(`${BASE_COLS},Distance,Fare Amount,Fare Currency`, [
      'KL,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,3,101,2025-01-01T00:10:00Z,3.1,101.1,4,10,EUR',
    ]);
    expect(plain.trips[0].km).toBeCloseTo(4 * 1.609344, 10);
    expect(plain.res.assumedMiles).toBe(true);
  });

  it('parses decimal commas, European thousands and currency symbols without mangling them', () => {
    const header = `${BASE_COLS},Distance (km),Fare Amount,Fare Currency`;
    const { trips } = run(header, [
      'Berlin,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,52.5,13.4,2025-01-01T00:10:00Z,52.6,13.5,"5,2","12,50",EUR',
      'Berlin,UberX,completed,2025-01-02T00:00:00Z,2025-01-02T00:01:00Z,52.5,13.4,2025-01-02T00:10:00Z,52.6,13.5,"1.234,5","1.234,56",EUR',
      'KL,UberX,completed,2025-01-03T00:00:00Z,2025-01-03T00:01:00Z,3,101,2025-01-03T00:10:00Z,3.1,101.1,"1,234.5","$1,234.50",USD',
    ]);
    expect(trips[0].km).toBeCloseTo(5.2, 10);
    expect(trips[0].fare).toBeCloseTo(12.5, 10);
    expect(trips[1].km).toBeCloseTo(1234.5, 10);
    expect(trips[1].fare).toBeCloseTo(1234.56, 10);
    expect(trips[2].km).toBeCloseTo(1234.5, 10);
    expect(trips[2].fare).toBeCloseTo(1234.5, 10);
  });

  it('keeps fares in their own currency and ranks within currency across regions', () => {
    const header = `${BASE_COLS},Distance (miles),Fare Amount,Fare Currency`;
    const { trips } = run(header, [
      'London,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,51.5,-0.1,2025-01-01T00:10:00Z,51.6,-0.2,2,12.50,GBP',
      'Paris,UberX,completed,2025-01-02T00:00:00Z,2025-01-02T00:01:00Z,48.8,2.3,2025-01-02T00:10:00Z,48.9,2.4,2,15.00,EUR',
      'London,UberX,completed,2025-01-03T00:00:00Z,2025-01-03T00:01:00Z,51.5,-0.1,2025-01-03T00:10:00Z,51.6,-0.2,2,25.00,GBP',
    ]);
    expect(trips[0].currency).toBe('GBP');
    expect(trips[1].currency).toBe('EUR');
    expect(trips[0].fareRank).toBeCloseTo(0.25, 10); // 1 of 2 GBP
    expect(trips[2].fareRank).toBeCloseTo(0.75, 10);
    expect(trips[1].fareRank).toBeCloseTo(0.5, 10);  // sole EUR fare is its own median
  });

  it('treats a lone comma as a decimal comma in coordinates and 3-decimal distances/fares', () => {
    const header = `${BASE_COLS},Distance (km),Fare Amount,Fare Currency`;
    const { trips } = run(header, [
      'São Paulo,UberX,completed,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,"-23,599752","-46,715954",2025-01-01T00:10:00Z,"-23,6","-46,72","5,234","12,345",BRL',
    ]);
    expect(trips).toHaveLength(1);
    expect(trips[0].lat0).toBeCloseTo(-23.599752, 10);
    expect(trips[0].lng0).toBeCloseTo(-46.715954, 10);
    expect(trips[0].km).toBeCloseTo(5.234, 10);
    expect(trips[0].fare).toBeCloseTo(12.345, 10);
  });

  it('does not guess UTC for local-only columns or zone-less non-ISO date strings', () => {
    const localOnly = 'City,Product,Begin Trip Timestamp Local,Request Timestamp Local,Begin Trip Lat,Begin Trip Lng';
    const { headers, rows } = parseCsv(`${localOnly}\nKL,UberX,2025-01-01 08:00:00,2025-01-01 07:59:00,3,101`);
    const res = normalise(rows, headers);
    expect(res.trips).toHaveLength(0);
    expect(res.rejected).toBe(1);
    const nonIso = 'City,Product,Begin Trip Time,Begin Trip Lat,Begin Trip Lng';
    const parsed = parseCsv(`${nonIso}\nKL,UberX,03/14/2025 08:12:00,3,101`);
    expect(normalise(parsed.rows, parsed.headers).trips).toHaveLength(0);
  });
});
