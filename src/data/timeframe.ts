/**
 * Timeframe ranges for the active trip set (pure, UTC, no DOM/storage).
 * Ranges are anchored to the newest trip in the export (never the wall clock) and use
 * UTC calendar months with day-of-month clamping. The lower boundary is inclusive
 * (`t0 >= cutoff`). Derived channels (including fareRank) are recomputed inside the
 * selected subset. Tests: tests/timeframe.test.ts.
 */
import { derive } from './derive';
import type { Trip } from './types';

export type TimeframeId = 'all' | '1y' | '6m';

export const TIMEFRAME_IDS: readonly TimeframeId[] = ['all', '1y', '6m'];

const TIMEFRAME_MONTHS: Readonly<Record<TimeframeId, number | null>> = {
  all: null,
  '1y': 12,
  '6m': 6,
};

/** Array-membership guard: rejects prototype keys and any value outside the fixed list. */
export function isTimeframeId(value: unknown): value is TimeframeId {
  return typeof value === 'string' && (TIMEFRAME_IDS as readonly string[]).includes(value);
}

/**
 * Subtract calendar months in UTC, clamping the day to the target month's last day
 * (e.g. 31 Aug − 6 months in a leap year → 29 Feb). Time of day is preserved.
 */
export function subtractUTCMonths(ms: number, months: number): number {
  if (!Number.isFinite(ms)) return Number.NaN;
  const date = new Date(ms);
  const day = date.getUTCDate();
  // Anchor on day 1 so the month shift can never overflow into the following month.
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  // Day 0 of the following month is the last day of the target month (leap years included).
  const probe = new Date(0);
  probe.setUTCFullYear(date.getUTCFullYear(), date.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, probe.getUTCDate()));
  return date.getTime();
}

/** Newest trip timestamp in `source`, or null for an empty source. */
function newestT0(source: readonly Trip[]): number | null {
  let hi = -Infinity;
  for (const trip of source) {
    if (trip.t0 > hi) hi = trip.t0;
  }
  return hi === -Infinity ? null : hi;
}

/**
 * Inclusive lower bound for a timeframe: null for `all`, otherwise the newest trip's
 * t0 minus 12 or 6 UTC calendar months. Empty sources and unknown ids yield null.
 */
export function timeframeCutoff(source: readonly Trip[], id: TimeframeId): number | null {
  if (id === 'all') return null;
  const months = Object.prototype.hasOwnProperty.call(TIMEFRAME_MONTHS, id) ? TIMEFRAME_MONTHS[id] : null;
  if (months === null) return null;
  const newest = newestT0(source);
  if (newest === null) return null;
  return subtractUTCMonths(newest, months);
}

/**
 * Trips active for a timeframe. `all` returns `source` unchanged (same reference);
 * otherwise filters `t0 >= cutoff` and re-derives the subset so derived channels
 * (fareRank in particular) are recalculated within the selected set. A non-empty source
 * always yields a non-empty selection because the newest trip is always included.
 */
const selectionCache = new WeakMap<readonly Trip[], Map<TimeframeId, readonly Trip[]>>();

export function selectTimeframe(source: readonly Trip[], id: TimeframeId): readonly Trip[] {
  if (id === 'all') return source;
  const cutoff = timeframeCutoff(source, id);
  if (cutoff === null) return source;
  // Immutable snapshots: the same source array and range yield the same subset identity so the
  // programme and scene caches stay warm when a visitor toggles between ranges.
  let byId = selectionCache.get(source);
  if (!byId) {
    byId = new Map();
    selectionCache.set(source, byId);
  }
  const cached = byId.get(id);
  if (cached) return cached;
  const subset = source.filter((trip) => trip.t0 >= cutoff);
  // Defensive: never return an empty selection for a non-empty source.
  if (subset.length === 0) return source;
  const selected = derive(subset);
  byId.set(id, selected);
  return selected;
}
