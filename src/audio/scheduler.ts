import type { AudioEvent } from './schedule';

/** Scheduler cadence / look-ahead used by AudioEngine (D.3). */
export const SCHEDULER_INTERVAL_MS = 100;
export const LOOKAHEAD_SECONDS = 0.25;

/**
 * Pure half-open window query: events with `at` in [fromSec, toSec).
 * Returns a new array; input order is preserved. An empty/reversed window
 * returns [].
 */
export function dueEvents(
  events: readonly AudioEvent[],
  fromSec: number,
  toSec: number,
): AudioEvent[] {
  if (!(toSec > fromSec)) return [];
  const out: AudioEvent[] = [];
  for (const ev of events) {
    if (ev.at >= fromSec && ev.at < toSec) out.push(ev);
  }
  return out;
}

/** Deterministic ascending sort by `at`; ties keep their input order. */
export function sortEvents(events: readonly AudioEvent[]): AudioEvent[] {
  return events
    .map((ev, index) => ({ ev, index }))
    .sort((a, b) => a.ev.at - b.ev.at || a.index - b.index)
    .map(({ ev }) => ev);
}

export interface LookaheadBatch {
  /** First index consumed (inclusive). */
  start: number;
  /** First index not consumed (exclusive). */
  end: number;
  events: AudioEvent[];
}

/**
 * Consume the next sorted events whose `at` is strictly before `untilSec`.
 * `nextIndex` is the first unconsumed index; the returned [start, end) range
 * lets the caller mark exactly which slots were scheduled, so an event can
 * never be played twice. `events` must already be sorted ascending by `at`.
 */
export function collectLookahead(
  events: readonly AudioEvent[],
  nextIndex: number,
  untilSec: number,
): LookaheadBatch {
  const clamped = Number.isFinite(nextIndex)
    ? Math.max(0, Math.min(events.length, Math.floor(nextIndex)))
    : 0;
  let i = clamped;
  while (i < events.length && events[i].at < untilSec) i++;
  return { start: clamped, end: i, events: events.slice(clamped, i) };
}
