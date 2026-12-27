import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/data/csv';
import { derive } from '../src/data/derive';
import { normalise } from '../src/data/normalize';
import { availability, summarise } from '../src/data/summary';
import { layoutReceipt } from '../src/render/receipt';
import { datasetNotice } from '../src/ui/notice';

const HEADER = 'City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Dropoff Time,Dropoff Lat,Dropoff Lng,Distance (miles),Fare Amount,Fare Currency';

function load(rows: string[]) {
  const { headers, rows: parsed } = parseCsv([HEADER, ...rows].join('\n'));
  const res = normalise(parsed, headers);
  return { res, trips: derive(res.trips) };
}

describe('regional, seasonal and niche services', () => {
  it('keeps every product label — no allowlist; road, rail, boat, air and experience rows all stay trips', () => {
    const products = ['UberX', 'Uber Boat by Thames Clippers', 'Uber Train', 'Uber Helicopter', 'UberSki', 'Uber Safari', 'Uber Drift', 'UberSleigh', 'UberBalloon', 'Uber Submarine'];
    const rows = products.map((product, i) => {
      // Spread trips over days/hours and currencies so nothing accidentally collapses.
      const t = `2025-0${(i % 9) + 1}-1${i % 9}T0${i % 9}:00:00Z`;
      return `City${i},${product},completed,${t},${t},3.${i},101.${i},${t},3.${i + 1},101.${i + 1},3.${i},${10 + i},${i % 2 ? 'EUR' : 'USD'}`;
    });
    const { trips, res } = load(rows);
    expect(trips).toHaveLength(products.length);
    expect(res.rejected).toBe(0);
    expect(trips.map((t) => t.product)).toEqual(products);
    const s = summarise(trips);
    expect(s.services).toHaveLength(products.length);
    for (const p of products) expect(s.services).toContain(p);
    expect(availability(trips)).toEqual({ roads: true, city: true, compass: true, clock: true, odo: true, receipt: true });
    const notice = datasetNotice(trips, res.rejected, res.assumedMiles);
    expect(notice).toContain('10 services');
    expect(notice).not.toContain(': Uber Boat by Thames Clippers'); // >4 services stay compact in the notice
    expect(notice).toContain('2 currencies, never converted');
  });

  it('keeps niche services with missing distance out of distance-based marks but still in the receipt', () => {
    const { trips, res } = load([
      'City,UberSki,completed,2025-01-01T08:00:00Z,2025-01-01T08:05:00Z,3.1,101.6,2025-01-01T08:20:00Z,3.2,101.7,3.2,11.50,USD',
      'City,UberBalloon,completed,2025-02-01T09:00:00Z,2025-02-01T09:05:00Z,3.1,101.6,2025-02-01T09:20:00Z,3.2,101.7,,11.50,EUR',
      'City,Uber Drift,completed,2025-03-01T10:00:00Z,2025-03-01T10:05:00Z,3.1,101.6,2025-03-01T10:20:00Z,3.2,101.7,1.0,9.00,EUR',
    ]);
    expect(trips).toHaveLength(3);
    expect(trips[1].product).toBe('UberBalloon');
    expect(trips[1].km).toBeNull();
    expect(availability(trips)).toEqual({ roads: true, city: true, compass: true, clock: true, odo: true, receipt: true });
    const notice = datasetNotice(trips, res.rejected, res.assumedMiles) ?? '';
    expect(notice).toContain('3 services: Uber Drift, UberBalloon, UberSki');
    expect(notice).toContain('Loaded 3 trips. Missing fields stay as gaps: 1 ride without distance');
    const layout = layoutReceipt(trips, trips[trips.length - 1].t0 + 1);
    expect(layout.blocks).toHaveLength(3);
    expect(layout.blocks.map((b) => b.trip.product)).toEqual(['UberSki', 'UberBalloon', 'Uber Drift']);
  });

  it('collapses stray whitespace in product/city labels without altering the service name', () => {
    const { trips } = load(['  London  , Uber   Boat ,completed,2025-01-01T08:00:00Z,2025-01-01T08:05:00Z,51.5,-0.12,2025-01-01T08:20:00Z,51.51,-0.13,2.0,9.00,GBP']);
    expect(trips[0].product).toBe('Uber Boat');
    expect(trips[0].city).toBe('London');
  });
});
