import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import { availability, summarise } from '../src/data/summary';
import type { Trip } from '../src/data/types';
import { datasetNotice } from '../src/ui/notice';

const base: Trip = {
  t0: Date.parse('2025-03-14T08:12:00Z'), t1: Date.parse('2025-03-14T08:31:00Z'),
  lat0: 3, lng0: 101, lat1: 3.1, lng1: 101.1, km: 10, fare: 11.2, currency: 'MYR',
  provider: 'uber', product: 'UberX', city: 'KL', status: 'completed', cancelled: false,
  hour: 8, weekday: 4, month: 3, minutes: 19, speedKmh: 31.5, bearing: 47.8, fareRank: 0.5,
};
const mk = (over: Partial<Trip> = {}): Trip => ({ ...base, ...over });
const day = 86400000;
const trio = (over: (i: number) => Partial<Trip> = () => ({})): Trip[] =>
  [0, 1, 2].map((i) => mk({ t0: base.t0 + i * day, fare: 10 + i, ...over(i) }));
const notice = (trips: Trip[], rejected = 0, assumed = false): string | null => datasetNotice(trips, rejected, assumed);

describe('dataset summary, view availability and notices', () => {
  it('summarises a complete set and offers all six views', () => {
    const s = summarise(trio());
    expect(s).toMatchObject({ trips: 3, spatial: 3, anyPickup: 3, km: 3, kmPositive: 3, fare: 3, dropoff: 3, cancelled: 0, currencies: 1, services: ['UberX'] });
    expect(availability(trio())).toEqual({ roads: true, city: true, compass: true, clock: true, odo: true, receipt: true });
    expect(notice(trio())).toBeNull();
  });

  it('turns off map views when coordinates are missing and says so', () => {
    const noCoords = trio((i) => ({ t0: base.t0 + i * day, lat0: null, lng0: null, lat1: null, lng1: null }));
    expect(availability(noCoords)).toEqual({ roads: false, city: false, compass: false, clock: true, odo: true, receipt: true });
    expect(notice(noCoords)).toBe('No pickup coordinates. ROOTS, CANOPY and HELIOTROPE are off.');

    const pickupOnly = trio();
    const noRoutes = pickupOnly.map((t) => ({ ...t, lat1: null, lng1: null }));
    expect(availability(noRoutes)).toEqual({ roads: false, city: true, compass: false, clock: true, odo: true, receipt: true });
    expect(notice(noRoutes)).toBe('No complete pickup-to-drop-off routes. ROOTS and HELIOTROPE are off.');
  });

  it('turns off distance views when distance is absent or zero', () => {
    const noKm = trio().map((t) => ({ ...t, km: null }));
    expect(availability(noKm)).toEqual({ roads: true, city: true, compass: false, clock: false, odo: false, receipt: true });
    expect(notice(noKm)).toBe('No distances. HELIOTROPE, BLOOMCLOCK and RINGS are off.');

    const zeroKm = trio().map((t) => ({ ...t, km: 0 }));
    expect(availability(zeroKm)).toEqual({ roads: true, city: true, compass: true, clock: false, odo: false, receipt: true });
    expect(notice(zeroKm)).toBe('Distances are zero on every ride. BLOOMCLOCK and RINGS are off.');
  });

  it('reports missing fares, drop-off times, rejected rows, currency mixing and assumed miles', () => {
    expect(notice(trio().map((t) => ({ ...t, fare: null })))).toBe('No fares in this export.');
    expect(notice(trio().map((t) => ({ ...t, t1: null, minutes: null, speedKmh: null })))).toBe('No drop-off times in this export.');
    expect(notice(trio(), 2)).toBe('2 rows had no usable date and were skipped.');
    expect(notice(trio().map((t, i) => ({ ...t, currency: i === 0 ? 'GBP' : 'EUR' })))).toBe('2 currencies, never converted.');
    expect(notice(trio(), 0, true)).toBe('Distance unit not stated, read as miles.');
    const boat = [mk({ product: 'UberX' }), mk({ product: 'Uber Boat by Thames Clippers' }), mk({ product: 'Uber Train' }), mk({ product: 'UberX' })];
    expect(notice(boat)).toBe('3 services: UberX, Uber Boat by Thames Clippers, Uber Train.');
    const many = ['UberX', 'Uber Boat', 'Uber Train', 'Uber Helicopter', 'Uber Plane'].map((product) => mk({ product }));
    expect(notice(many)).toBe('5 services.');
  });

  it('summarises partial gaps with counts and flags tiny or entirely cancelled sets', () => {
    const partial = [
      mk({ t0: base.t0 }),
      mk({ t0: base.t0 + day, km: null, fare: null, t1: null, minutes: null, speedKmh: null, lat1: null, lng1: null }),
      mk({ t0: base.t0 + 2 * day }),
    ];
    expect(notice(partial)).toBe('Loaded 3 trips. Missing fields stay as gaps: 1 ride without drop-off time, 1 ride without distance, 1 ride without route, 1 ride without fare.');

    expect(notice([mk()])).toBe('Only 1 ride in this export. Some views will look sparse.');
    expect(datasetNotice([mk()], 0, false, false, 'this timeframe')).toBe('Only 1 ride in this timeframe. Some views will look sparse.');
    expect(datasetNotice(trio().map((t) => ({ ...t, fare: null })), 0, false, false, 'this timeframe')).toBe('No fares in this timeframe.');
    expect(notice(trio().map((t) => ({ ...t, cancelled: true })))).toBe('All 3 rides were cancelled requests.');
    expect(notice([mk({ cancelled: true })])).toBe('All 1 ride was a cancelled request · Only 1 ride in this export. Some views will look sparse.');
  });

  it('explains the real fixture on load: two rejected rows, partial fields and two currencies', () => {
    const res = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv');
    const msg = datasetNotice(res.trips, res.rejected, res.assumedMiles) ?? '';
    expect(msg).toContain('2 rows had no usable date and were skipped');
    expect(msg).toContain('2 currencies, never converted');
    expect(msg).toContain('Loaded 40 trips. Missing fields stay as gaps:');
    expect(msg).not.toContain('map views are off');
    const a = availability(res.trips);
    expect(a).toEqual({ roads: true, city: true, compass: true, clock: true, odo: true, receipt: true });
  });
});
