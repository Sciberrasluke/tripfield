import { describe, expect, it } from 'vitest';
import { COPY } from '../src/ui/copy';
import { formatReadout, initialPreset } from '../src/render/preset';
import type { Trip } from '../src/data/types';

const trip: Trip = {
  t0: Date.parse('2025-03-14T08:12:00Z'), t1: Date.parse('2025-03-14T08:31:00Z'),
  lat0: 3, lng0: 101, lat1: 3.1, lng1: 101.1, km: 10.2998016, fare: 11.2, currency: 'MYR',
  provider: 'uber', product: 'UberX', city: 'Kuala Lumpur', status: 'completed', cancelled: false,
  hour: 8, weekday: 4, month: 3, minutes: 19, speedKmh: 32.5, bearing: 47.8, fareRank: 0.48,
};

describe('M2 preset helpers', () => {
  it('formatReadout uses UTC padded fields and en dash (B.2.1)', () => {
    expect(formatReadout(trip)).toEqual({
      date: '2025.03.14', time: '08:12–08:31', km: '10.3 KM', minutes: '19 MIN', fare: '11.20 MYR', product: 'UberX',
    });
  });

  it('formatReadout handles missing values, short times and zero padding', () => {
    const short = { ...trip, t0: Date.parse('2025-01-02T03:04:00Z'), t1: null, km: null, minutes: null, fare: null, currency: '', product: '' };
    expect(formatReadout(short)).toEqual({ date: '2025.01.02', time: '03:04–', km: '–', minutes: '–', fare: '–', product: '–' });
    const early = { ...trip, t0: Date.parse('2025-01-02T03:04:00Z'), t1: Date.parse('2025-01-02T03:09:00Z'), minutes: 5, km: 0, fare: 0, currency: 'SGD' };
    expect(formatReadout(early)).toEqual({ date: '2025.01.02', time: '03:04–03:09', km: '0.0 KM', minutes: '05 MIN', fare: '0.00 SGD', product: 'UberX' });
    expect(formatReadout({ ...trip, minutes: 0 }).minutes).toBe('00 MIN');
    expect(formatReadout({ ...trip, minutes: -4 }).minutes).toBe('00 MIN');
  });

  it('initialPreset adapts: roads → city → clock → receipt', () => {
    expect(initialPreset([trip])).toBe('roads');
    expect(initialPreset([{ ...trip, lat1: null }])).toBe('city');
    expect(initialPreset([{ ...trip, lat0: null, lng0: null, lat1: null, lng1: null }])).toBe('clock');
    expect(initialPreset([{ ...trip, lat0: null, lng0: null, lat1: null, lng1: null, km: null }])).toBe('receipt');
    expect(initialPreset([{ ...trip, lat0: null, lng0: null, lat1: null, lng1: null, km: 0 }])).toBe('receipt');
    expect(initialPreset([])).toBe('clock');
    expect(COPY.unavailable.roads).toBe('Needs pickup and drop-off coordinates');
  });
});
