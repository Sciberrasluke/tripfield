import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { isBoltHeader } from '../src/data/bolt';
import { csvEntriesFromZip, pickTripsCsv } from '../src/data/unzip';
import { loadTrips } from '../src/data/index';
import { availability, summarise } from '../src/data/summary';
import { LoadError } from '../src/data/types';
import { datasetNotice } from '../src/ui/notice';

const fixture = (name: string): Buffer => readFileSync(`tests/fixtures/${name}`);
const BOLT_HEADER = 'City name,Country,Currency,Destination address,Destination latitude,Destination longitude,Fail reason,Order identifier,Payment method,Pickup address,Pickup latitude,Pickup longitude,Price,Ride ended,Ride started,Status';

function expectKind(fn: () => unknown, kind: string): void {
  let caught: unknown;
  try { fn(); } catch (err) { caught = err; }
  expect(caught).toBeInstanceOf(LoadError);
  expect((caught as LoadError).kind).toBe(kind);
}

describe('Bolt rider export adapter', () => {
  it('recognises the Bolt rides header and prefers Order history/rides.csv in a ZIP', () => {
    expect(isBoltHeader(BOLT_HEADER.split(','))).toBe(true);
    expect(isBoltHeader(['City', 'Product Type', 'Begin Trip Time'])).toBe(false);
    expect(isBoltHeader(['a', 'b'])).toBe(false);

    const entries = csvEntriesFromZip(new Uint8Array(fixture('sample-bolt.zip')));
    expect(entries.map((e) => e.path)).toContain('Order history/rides.csv');
    expect(pickTripsCsv(entries).path).toBe('Order history/rides.csv');
  });

  it('loads a Bolt ZIP and a direct rides CSV into the same trips', () => {
    const fromZip = loadTrips(new Uint8Array(fixture('sample-bolt.zip')), 'bolt-data.zip');
    const fromCsv = loadTrips(new Uint8Array(fixture('sample-bolt.csv')), 'rides.csv');
    expect(fromZip.trips).toHaveLength(6);
    expect(fromCsv.trips).toHaveLength(6);
    expect(fromZip.trips).toEqual(fromCsv.trips);
    expect(fromZip.rejected).toBe(0);
    expect(fromZip.distanceEstimated).toBe(true);
    expect(fromZip.assumedMiles).toBe(false);

    const t = fromZip.trips[0];
    expect(t.provider).toBe('bolt');
    expect(t.t0).toBe(Date.UTC(2025, 4, 1, 8, 10, 0));
    expect(t.t1).toBe(Date.UTC(2025, 4, 1, 8, 26, 0));
    expect(t.lat0).toBe(59.434);
    expect(t.lng0).toBe(24.757);
    expect(t.lat1).toBe(59.4375);
    expect(t.lng1).toBe(24.753);
    expect(t.city).toBe('Tallinn');
    expect(t.product).toBe('Bolt');
    expect(t.fare).toBe(6.4);
    expect(t.currency).toBe('EUR');
    expect(t.status).toBe('completed');
    expect(t.cancelled).toBe(false);
    expect(t.km).toBeGreaterThan(0);
    expect(t.km).toBeLessThan(2);

    const cancelled = fromZip.trips[3];
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.status).toBe('cancelled');
    const uk = fromZip.trips[5];
    expect(uk.city).toBe('London');
    expect(uk.fare).toBeNull();
    expect(uk.currency).toBe('');

    const s = summarise(fromZip.trips);
    expect(s.spatial).toBe(6);
    expect(s.km).toBe(6);
    expect(s.fare).toBe(5);
    expect(availability(fromZip.trips)).toEqual({ roads: true, city: true, compass: true, clock: true, odo: true, receipt: true });
    expect(datasetNotice(fromZip.trips, fromZip.rejected, fromZip.assumedMiles, fromZip.distanceEstimated) ?? '')
      .toContain('Distances estimated from pickup and drop-off coordinates');
  });

  it('uses explicit Bolt distance and vehicle columns and rejects rows without a start time', () => {
    const text = [
      'City name,Country,Currency,Pickup latitude,Pickup longitude,Destination latitude,Destination longitude,Price,Ride ended,Ride started,Status,Vehicle type,Ride distance (km)',
      'Tallinn,Estonia,EUR,59.434,24.757,59.4375,24.753,6.40,2025-05-01 08:26:00,2025-05-01 08:10:00,completed,Comfort,1.8',
      'Tallinn,Estonia,EUR,59.434,24.757,59.4375,24.753,9.00,2025-05-02 10:26:00,2025-05-02 10:10:00,completed,Bolt XL,7.5',
      'Tallinn,Estonia,EUR,59.434,24.757,59.4375,24.753,9.00,2025-05-02 10:26:00,,completed,Comfort,2',
    ].join('\n');
    const res = loadTrips(strToU8(text), 'bolt.csv');
    expect(res.trips).toHaveLength(2);
    expect(res.rejected).toBe(1);
    expect(res.distanceEstimated).toBe(false);
    expect(res.trips[0].km).toBe(1.8);
    expect(res.trips[0].product).toBe('Comfort');
    expect(res.trips[1].km).toBe(7.5);
    expect(res.trips[1].product).toBe('Bolt XL');
    expect(res.warnings).toContain('rejected 1 row(s) without a usable timestamp');
  });

  it('treats ambiguous distance values that look like metres as metres and handles miles', () => {
    const header = 'City name,Country,Currency,Pickup latitude,Pickup longitude,Destination latitude,Destination longitude,Price,Ride ended,Ride started,Status,Ride distance,Distance (mi)';
    const rows = [
      // ~1 km apart; 3200 in a generic "Ride distance" column is metre-like.
      'Tallinn,Estonia,EUR,59.4340,24.7570,59.4370,24.7570,5,2025-05-01 08:20:00,2025-05-01 08:10:00,completed,3200,',
      // 2 miles explicit header.
      'Tallinn,Estonia,EUR,59.4340,24.7570,59.4370,24.7570,6,2025-05-02 08:20:00,2025-05-02 08:10:00,completed,,2',
    ].join('\n');
    const res = loadTrips(strToU8([header, rows].join('\n')), 'bolt.csv');
    expect(res.trips[0].km).toBeCloseTo(3.2, 5);
    expect(res.trips[1].km).toBeCloseTo(3.218688, 5);
    expect(res.distanceEstimated).toBe(false);
  });

  it('leaves km null without distance or coordinates rather than estimating', () => {
    const text = [
      BOLT_HEADER,
      'Tallinn,Estonia,EUR,,,,,,,,,,6.4,2025-05-01 08:26:00,2025-05-01 08:10:00,completed',
    ].join('\n');
    const res = loadTrips(strToU8(text), 'bolt.csv');
    expect(res.trips).toHaveLength(1);
    expect(res.trips[0].km).toBeNull();
    expect(res.distanceEstimated).toBe(false);
  });

  it('rejects a Bolt ZIP with no rides.csv as not supported', () => {
    const noRides = zipSync({
      'Account and profile/profile.csv': strToU8('First name\nTest\n'),
      'Order history/rentals.csv': strToU8('Rental identifier\nr-1\n'),
    });
    expectKind(() => pickTripsCsv(csvEntriesFromZip(noRides)), 'not-uber');
    expectKind(() => loadTrips(noRides, 'bolt.zip'), 'not-uber');
  });
});
