import type { Trip } from './types';

/** Counts of what a dataset actually contains; drives view availability and the notice. */
export interface DatasetSummary {
  trips: number;
  rejectedRows: number;
  spatial: number;      // complete pickup + drop-off coordinate pair
  anyPickup: number;    // pickup coordinates present
  anyDropoff: number;   // drop-off coordinates present
  compass: number;      // complete coordinates AND a distance
  km: number;           // km !== null
  kmPositive: number;   // km > 0
  fare: number;         // fare !== null
  dropoff: number;      // t1 !== null
  cancelled: number;
  currencies: number;   // distinct non-empty currencies among fares
  services: string[];   // distinct non-empty product/service names, most frequent first
  tMin: number;
  tMax: number;
}

export interface Availability {
  roads: boolean;
  city: boolean;
  compass: boolean;
  clock: boolean;
  odo: boolean;
  receipt: boolean;
}

export function summarise(trips: readonly Trip[], rejectedRows = 0): DatasetSummary {
  let spatial = 0, anyPickup = 0, anyDropoff = 0, compass = 0;
  let km = 0, kmPositive = 0, fare = 0, dropoff = 0, cancelled = 0;
  let tMin = Infinity, tMax = -Infinity;
  const currencies = new Set<string>();
  const productCounts = new Map<string, number>();
  for (const t of trips) {
    const pickup = t.lat0 !== null && t.lng0 !== null;
    const drop = t.lat1 !== null && t.lng1 !== null;
    if (pickup) anyPickup += 1;
    if (drop) anyDropoff += 1;
    if (pickup && drop) {
      spatial += 1;
      if (t.km !== null) compass += 1;
    }
    if (t.km !== null) { km += 1; if (t.km > 0) kmPositive += 1; }
    if (t.fare !== null) { fare += 1; if (t.currency) currencies.add(t.currency); }
    if (t.product) productCounts.set(t.product, (productCounts.get(t.product) ?? 0) + 1);
    if (t.t1 !== null) dropoff += 1;
    if (t.cancelled) cancelled += 1;
    if (t.t0 < tMin) tMin = t.t0;
    if (t.t0 > tMax) tMax = t.t0;
  }
  return {
    trips: trips.length,
    rejectedRows,
    spatial, anyPickup, anyDropoff, compass,
    km, kmPositive, fare, dropoff, cancelled,
    currencies: currencies.size,
    services: [...productCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name),
    tMin: trips.length ? tMin : 0,
    tMax: trips.length ? tMax : 0,
  };
}

/**
 * A view is only offered when the data it maps actually exists. CLOCK and ODO
 * need a positive distance; COMPASS needs a full coordinate pair and a distance;
 * ROADS needs a full pair; CITY needs pickup coordinates; RECEIPT only needs time.
 */
export function availabilityFromSummary(s: DatasetSummary): Availability {
  return {
    roads: s.spatial > 0,
    city: s.anyPickup > 0,
    compass: s.compass > 0,
    clock: s.kmPositive > 0,
    odo: s.kmPositive > 0,
    receipt: s.trips > 0,
  };
}

export function availability(trips: readonly Trip[]): Availability {
  return availabilityFromSummary(summarise(trips));
}
