export type LoadErrorKind =
  | 'empty'
  | 'unsupported'
  | 'too-big'
  | 'corrupt'
  | 'not-uber'
  | 'no-trips'
  | 'no-usable-trips'
  | 'unreadable';
export class LoadError extends Error {
  constructor(public kind: LoadErrorKind, message?: string) { super(message ?? kind); }
}
export type TripProvider = 'uber' | 'bolt' | 'sample';
export interface LoadResult { trips: Trip[]; warnings: string[]; rejected: number; assumedMiles: boolean; distanceEstimated: boolean }

export type Trip = {
  t0: number;                 // ms UTC: Begin Trip Time ?? Request Time (required)
  t1: number | null;          // ms UTC: Dropoff Time
  lat0: number | null; lng0: number | null;
  lat1: number | null; lng1: number | null;
  km: number | null;          // Distance converted to km
  fare: number | null;        // numeric
  currency: string;           // UPPERCASE or ''
  provider: TripProvider;
  product: string;            // trimmed or ''
  city: string;               // trimmed or ''
  status: string;             // lowercase or ''
  cancelled: boolean;
  hour: number;               // 0..23 UTC
  weekday: number;            // 0=Mon .. 6=Sun UTC
  month: number;              // 1..12 UTC (1 = January)
  minutes: number | null;     // (t1 − t0) / 60000
  speedKmh: number | null;    // km / hours
  bearing: number | null;     // 0..360 clockwise from N (initial great-circle)
  fareRank: number | null;    // 0..1 percentile within the SAME currency
};

/** Normalised row before the derived channels (B.1.2) are computed. */
export type TripBase = Omit<Trip, 'hour' | 'weekday' | 'month' | 'minutes' | 'speedKmh' | 'bearing' | 'fareRank'>;
