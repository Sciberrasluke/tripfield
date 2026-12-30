import { describe, expect, it } from 'vitest';
import { availability } from '../src/data/summary';
import { ART_TYPES } from '../src/render/arttypes';
import { buildProgramme } from '../src/render/programme';
import { DEMOS, demoTrips, type DemoId } from '../src/dev/demoTrips';

describe('developer demo exports', () => {
  it('generates the declared number of derived, chronologically ordered trips', () => {
    for (const def of DEMOS) {
      const trips = demoTrips(def.id);
      expect(trips, def.id).toHaveLength(def.count);
      for (let i = 0; i < trips.length; i++) {
        const t = trips[i];
        expect(t.provider).toBe('uber');
        expect(t.hour).toBeGreaterThanOrEqual(0);
        expect(t.hour).toBeLessThanOrEqual(23);
        expect(t.weekday).toBeGreaterThanOrEqual(0);
        expect(t.weekday).toBeLessThanOrEqual(6);
        expect(t.month).toBeGreaterThanOrEqual(1);
        expect(t.month).toBeLessThanOrEqual(12);
        if (t.fare !== null) {
          expect(t.fareRank).not.toBeNull();
          expect(t.fareRank as number).toBeGreaterThanOrEqual(0);
          expect(t.fareRank as number).toBeLessThanOrEqual(1);
        }
        if (i > 0) expect(t.t0).toBeGreaterThanOrEqual(trips[i - 1].t0);
      }
    }
  });

  it('covers partial coordinates and partial fares without inventing values', () => {
    const partial = demoTrips('partial');
    expect(partial.every((t) => t.lat0 === null && t.lng0 === null && t.lat1 === null && t.lng1 === null)).toBe(true);
    const pa = availability(partial);
    expect(pa.roads).toBe(false);
    expect(pa.city).toBe(false);
    expect(pa.compass).toBe(false);
    expect(pa.clock).toBe(true);
    expect(pa.odo).toBe(true);
    expect(pa.receipt).toBe(true);

    const nofare = demoTrips('nofare');
    expect(nofare.some((t) => t.fare !== null)).toBe(false);
    expect(nofare.every((t) => t.fareRank === null)).toBe(true);
    const na = availability(nofare);
    expect(na.roads).toBe(true);
    expect(na.city).toBe(true);
    expect(na.receipt).toBe(true);
  });

  it('spans several distinct profiles and builds deterministic programmes for every demo', () => {
    const signatures = new Set<string>();
    for (const def of DEMOS) {
      const trips = demoTrips(def.id);
      const p1 = buildProgramme(trips);
      const p2 = buildProgramme(trips);
      if (def.group === 'profiles') signatures.add(p1.profile.signatureStyle);
      for (const id of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as const) {
        const ch = p1.chapters[id];
        const oneForm = id === 'receipt';
        expect(ch.forms, `${def.id} ${id}`).toHaveLength(oneForm ? 1 : 3);
        expect(ch.works, `${def.id} ${id}`).toHaveLength(oneForm ? 3 : 9);
        for (const w of ch.works) expect(w.artIndex).toBeLessThan(ART_TYPES[id].length);
        expect(ch.works.map((w) => `${w.artIndex}:${w.style.id}`)).toEqual(p2.chapters[id].works.map((w) => `${w.artIndex}:${w.style.id}`));
      }
    }
    expect(signatures.size).toBeGreaterThanOrEqual(3);
    // Multi-currency fare/km is never summed across currencies; single-currency exports still report it.
    const longhaul = buildProgramme(demoTrips('longhaul')).profile;
    expect(longhaul.facts.currencies).toBeGreaterThan(1);
    expect(longhaul.facts.farePerKm).toBeNull();
    const tiny = buildProgramme(demoTrips('tiny')).profile;
    expect(tiny.facts.farePerKm).not.toBeNull();
  });

  it('has a unique id and metadata for every demo', () => {
    const ids = DEMOS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids as DemoId[]) {
      const made = demoTrips(id);
      expect(made.length).toBeGreaterThan(0);
    }
  });
});
