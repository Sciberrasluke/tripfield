import { availability } from '../data/summary';
import type { Trip } from '../data/types';
import type { PresetId, Readout } from './types';

export type { PresetId, Readout } from './types';

const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * Initial view adapts to what the export actually holds: ROADS with a complete
 * coordinate pair → CITY with pickup coords only → CLOCK with distances but no
 * map coords → RECEIPT (always available) when only dates/times exist.
 */
export function initialPreset(trips: readonly Trip[]): PresetId {
  const a = availability(trips);
  if (a.roads) return 'roads';
  if (a.city) return 'city';
  if (a.clock) return 'clock';
  if (a.receipt) return 'receipt';
  return 'clock';
}

function dateUtc(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}.${pad2(d.getUTCMonth() + 1)}.${pad2(d.getUTCDate())}`;
}

function timeUtc(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** B.2.1 readout formatting: all UTC, en dash, zero-padded, em dash for missing values. */
export function formatReadout(trip: Trip): Readout {
  const minutes = trip.minutes === null ? null : Math.max(0, Math.round(trip.minutes));
  const fare = trip.fare === null ? '–' : `${trip.fare.toFixed(2)}${trip.currency ? ` ${trip.currency}` : ''}`;
  return {
    date: dateUtc(trip.t0),
    time: `${timeUtc(trip.t0)}–${trip.t1 === null ? '' : timeUtc(trip.t1)}`,
    km: trip.km === null ? '–' : `${trip.km.toFixed(1)} KM`,
    minutes: minutes === null ? '–' : `${pad2(minutes)} MIN`,
    fare,
    product: trip.product || '–',
  };
}
