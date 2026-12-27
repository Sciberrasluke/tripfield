import { describe, expect, it } from 'vitest';
import { storyInsight } from '../src/data/insights';
import type { Trip } from '../src/data/types';

function trip(over: Partial<Trip> = {}): Trip {
  return {
    t0: Date.UTC(2025, 2, 14, 8, 12), t1: Date.UTC(2025, 2, 14, 8, 42),
    lat0: 3.1, lng0: 101.6, lat1: 3.2, lng1: 101.7,
    km: 10, fare: 20, currency: 'MYR', provider: 'uber', product: 'UberX',
    city: 'Kuala Lumpur', status: 'completed', cancelled: false,
    hour: 8, weekday: 4, month: 3, minutes: 30, speedKmh: 20, bearing: 45, fareRank: 0.5,
    ...over,
  };
}

describe('story video insights', () => {
  it('roads: longest ride in km (rounded over 100 km)', () => {
    const trips = [trip({ km: 12.5 }), trip({ km: 126.4 }), trip({ km: null })];
    expect(storyInsight('roads', trips)).toBe('LONGEST UBER RIDE · 126 KM IN KUALA LUMPUR');
  });

  it('city: share of rides in the top city, clipped, and count fallback when city is missing', () => {
    expect(storyInsight('city', [trip(), trip(), trip({ city: 'Penang' }), trip({ city: 'Singapore' })]))
      .toBe('50% OF UBER RIDES IN KUALA LUMPUR');
    expect(storyInsight('city', [trip(), trip(), trip({ city: 'Penang' }), trip({ city: '' })]))
      .toBe('2 UBER RIDES IN KUALA LUMPUR');
    expect(storyInsight('city', [trip(), trip({ city: '' })])).toBe('1 UBER RIDE IN KUALA LUMPUR');
    expect(storyInsight('city', [trip(), trip({ city: 'Kuala Lumpur' })])).toBe('EVERY UBER RIDE IN KUALA LUMPUR');
  });

  it('compass: dominant heading sector and all-rides phrasing', () => {
    const trips = [trip({ bearing: 40 }), trip({ bearing: 50 }), trip({ bearing: 30 }), trip({ bearing: 180 })];
    expect(storyInsight('compass', trips)).toBe('75% OF UBER RIDES IN KUALA LUMPUR HEAD NORTH-EAST');
    expect(storyInsight('compass', [trip({ bearing: 270 })])).toBe('ONE UBER RIDE IN KUALA LUMPUR HEADS WEST');
  });

  it('clock: busiest weekday/hour cell with 12-hour labels', () => {
    const fri18 = { weekday: 4, hour: 18 };
    const trips = [trip(fri18), trip(fri18), trip({ weekday: 1, hour: 8 })];
    expect(storyInsight('clock', trips)).toBe('PEAK UBER TIME · FRIDAYS AT 6PM UTC');
    expect(storyInsight('clock', [trip({ weekday: 6, hour: 0 })])).toBe('PEAK UBER TIME · SUNDAYS AT 12AM UTC');
    expect(storyInsight('clock', [trip(fri18), trip(fri18)])).toBe('PEAK UBER TIME · FRIDAYS AT 6PM UTC');
  });

  it('odo: total distance expressed in marathons, or under a marathon', () => {
    const trips = [trip({ km: 600 }), trip({ km: 689.2 })];
    expect(storyInsight('odo', trips)).toBe('1,289 KM OF UBER RIDES · 31 MARATHONS');
    expect(storyInsight('odo', [trip({ km: 21.1 })])).toBe('21.1 KM OF UBER RIDES · UNDER A MARATHON');
  });

  it('receipt: biggest fare with its own currency, falling back to product then ride count', () => {
    expect(storyInsight('receipt', [trip({ fare: 12.5 }), trip({ fare: 84.5 }), trip({ fare: 30, currency: 'SGD' })]))
      .toBe('BIGGEST UBER FARE · 84.50 MYR');
    expect(storyInsight('receipt', [trip({ fare: null, product: 'UberXL' }), trip({ fare: null, product: 'UberXL' }), trip({ fare: null, product: 'UberX' })]))
      .toBe('2 UBER RIDES · UBERXL');
    expect(storyInsight('receipt', [trip({ fare: null, product: '' })])).toBe('1 UBER RIDE');
  });

  it('names Bolt for Bolt trips and stays neutral for a mixed provider set', () => {
    const bolt = (over: Partial<Trip> = {}): Trip => trip({ provider: 'bolt', product: 'Bolt', ...over });
    expect(storyInsight('roads', [bolt({ km: 12.5 })])).toBe('LONGEST BOLT RIDE · 12.5 KM IN KUALA LUMPUR');
    expect(storyInsight('clock', [bolt({ weekday: 4, hour: 18 })])).toBe('PEAK BOLT TIME · FRIDAYS AT 6PM UTC');
    expect(storyInsight('receipt', [bolt({ fare: null })])).toBe('1 BOLT RIDE');
    const mixed = storyInsight('roads', [trip({ km: 12.5 }), bolt({ km: 7 })]);
    expect(mixed).toBe('LONGEST RIDE · 12.5 KM IN KUALA LUMPUR');
    expect(mixed).not.toMatch(/UBER|BOLT/);
  });

  it('falls back safely when fields are missing and stays free of em dashes', () => {
    const trips = [trip({ km: null, city: '', bearing: null, fare: null, product: '' })];
    for (const id of ['roads', 'city', 'compass', 'odo', 'receipt'] as const) {
      const s = storyInsight(id, trips);
      expect(s.length).toBeGreaterThan(0);
      expect(s).not.toContain('—');
      expect(s).toContain('UBER');
    }
    expect(storyInsight('roads', [])).toBe('');
  });
});
