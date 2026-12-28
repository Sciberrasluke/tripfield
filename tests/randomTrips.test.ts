import { describe, expect, it } from 'vitest';
import { randomTrips } from '../src/data/randomTrips';
import { availability } from '../src/data/summary';
import { selectTimeframe } from '../src/data/timeframe';
import { buildProgramme } from '../src/render/programme';

describe('randomly generated sample trips', () => {
  it('is deterministic for a seed and varies between seeds', () => {
    const a = randomTrips(0x12345678);
    const b = randomTrips(0x12345678);
    expect(a.length).toBe(b.length);
    expect(a[0]).toEqual(b[0]);
    expect(a[a.length - 1]).toEqual(b[b.length - 1]);
    const c = randomTrips(0x12345679);
    expect(c).not.toEqual(a);
  });

  it('generates complete plausible trips so every view and the full programme exist', () => {
    for (const seed of [1, 2, 3, 42, 98765, 0xdeadbeef]) {
      const trips = randomTrips(seed);
      expect(trips.length).toBeGreaterThanOrEqual(48);
      expect(trips.length).toBeLessThanOrEqual(180);
      for (const t of trips) {
        expect(t.provider).toBe('sample');
        expect(t.product).not.toMatch(/uber/i);
        expect(t.city).not.toBe('');
        expect(t.product).not.toBe('');
        expect(t.status).toBe('completed');
        expect(t.cancelled).toBe(false);
        expect(t.lat0).not.toBeNull();
        expect(t.lng0).not.toBeNull();
        expect(t.lat1).not.toBeNull();
        expect(t.lng1).not.toBeNull();
        expect(t.km).toBeGreaterThan(0);
        expect(t.fare).toBeGreaterThan(0);
        expect(t.t1).not.toBeNull();
        expect(t.t1! > t.t0).toBe(true);
        expect(t.currency).not.toBe('');
        expect(Number.isFinite(t.hour)).toBe(true);
        expect(Number.isFinite(t.weekday)).toBe(true);
        expect(Number.isFinite(t.bearing)).toBe(true);
      }
      // Sorted oldest to newest.
      for (let i = 1; i < trips.length; i++) expect(trips[i].t0).toBeGreaterThanOrEqual(trips[i - 1].t0);
      const avail = availability(trips);
      expect(avail).toEqual({ roads: true, city: true, compass: true, clock: true, odo: true, receipt: true });
      const prog = buildProgramme(trips);
      expect(Object.keys(prog.chapters)).toHaveLength(6);
      expect(prog.chapters.roads.works).toHaveLength(9);
      expect(prog.chapters.receipt.works).toHaveLength(3);
      expect(prog.profile.signatureStyle).toBeTruthy();
    }
  });

  it('always spans more than a year and six months, with every timeframe range populated', () => {
    const DAY = 86400000;
    for (let i = 0; i < 64; i++) {
      const seed = (i * 2654435761 + 7) >>> 0;
      const trips = randomTrips(seed);
      const spanDays = (trips[trips.length - 1].t0 - trips[0].t0) / DAY;
      // 18 calendar months can be at most 550 days; 560 leaves a clear margin.
      expect(spanDays).toBeGreaterThan(560);
      const year = selectTimeframe(trips, '1y');
      const sixMonths = selectTimeframe(trips, '6m');
      expect(sixMonths.length).toBeGreaterThan(0);
      expect(year.length).toBeGreaterThan(sixMonths.length);
      expect(trips.length).toBeGreaterThan(year.length);
      // Newest rides stay in both shorter ranges; older anchored rides create the difference.
      expect(sixMonths.some((t) => t.t0 === trips[trips.length - 1].t0)).toBe(true);
      expect(year.some((t) => t.t0 === trips[trips.length - 1].t0)).toBe(true);
    }
  });

  it('covers a range of generated profiles, not one repeated sample', () => {
    const counts = new Set<number>();
    const citySets = new Set<string>();
    const currencies = new Set<string>();
    for (let seed = 0; seed < 24; seed++) {
      const trips = randomTrips(seed * 7919 + 13);
      counts.add(trips.length);
      citySets.add([...new Set(trips.map((t) => t.city))].sort().join('|'));
      for (const t of trips) currencies.add(t.currency);
    }
    expect(counts.size).toBeGreaterThan(6);
    expect(citySets.size).toBeGreaterThanOrEqual(6);
    expect(currencies.size).toBeGreaterThanOrEqual(4);
  });
});
