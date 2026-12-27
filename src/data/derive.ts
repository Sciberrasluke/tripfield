import type { Trip, TripBase } from './types';

function initialBearing(lat0: number, lng0: number, lat1: number, lng1: number): number {
  const phi1 = (lat0 * Math.PI) / 180;
  const phi2 = (lat1 * Math.PI) / 180;
  const dLambda = ((lng1 - lng0) * Math.PI) / 180;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** First index whose value is >= target (sorted ascending). */
function lowerBound(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index whose value is > target (sorted ascending). */
function upperBound(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** B.1.2: all channels are UTC; fareRank is a percentile inside the trip's own currency only. */
export function derive(trips: readonly TripBase[]): Trip[] {
  const byCurrency = new Map<string, number[]>();
  for (const trip of trips) {
    if (trip.fare === null) continue;
    const group = byCurrency.get(trip.currency) ?? [];
    group.push(trip.fare);
    byCurrency.set(trip.currency, group);
  }
  for (const group of byCurrency.values()) group.sort((a, b) => a - b);

  return trips.map((trip) => {
    const date = new Date(trip.t0);
    const minutes = trip.t1 === null ? null : (trip.t1 - trip.t0) / 60000;
    const speedKmh = minutes !== null && minutes > 0 && trip.km !== null ? trip.km / (minutes / 60) : null;
    // Coincident pickup/drop-off points have no direction: atan2(0, 0) would fake NORTH.
    const coincident = trip.lat0 !== null && trip.lng0 !== null && trip.lat1 !== null && trip.lng1 !== null
      && Math.abs(trip.lat1 - trip.lat0) < 1e-7 && Math.abs(trip.lng1 - trip.lng0) < 1e-7;
    const bearing = trip.lat0 !== null && trip.lng0 !== null && trip.lat1 !== null && trip.lng1 !== null && !coincident
      ? initialBearing(trip.lat0, trip.lng0, trip.lat1, trip.lng1)
      : null;
    let fareRank: number | null = null;
    if (trip.fare !== null) {
      const group = byCurrency.get(trip.currency) as number[];
      const less = lowerBound(group, trip.fare);
      const equal = upperBound(group, trip.fare) - less;
      fareRank = (less + 0.5 * equal) / group.length;
    }
    return {
      ...trip,
      hour: date.getUTCHours(),
      weekday: (date.getUTCDay() + 6) % 7,
      month: date.getUTCMonth() + 1,
      minutes,
      speedKmh,
      bearing,
      fareRank,
    };
  });
}
