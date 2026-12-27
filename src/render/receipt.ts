import type { Trip } from '../data/types';
import { pad2 } from './presets/shared';

export const RECEIPT_RULE = '─'.repeat(52);
const MAX_ROWS = 14;
const PRODUCT_CHARS = 16;
const NUMBER_CHARS = 10;
const FARE_COL = 10 + 1 + 11 + 2 + PRODUCT_CHARS + 2; // 42

export interface ReceiptBlock {
  tripIndex: number;
  trip: Trip;
  line1: string;
  line2: string;
  line1Index: number;
  line2Index: number;
}

export interface ReceiptLayout {
  lines: string[];
  blocks: ReceiptBlock[];
}

function utcTime(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function utcDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}.${pad2(d.getUTCMonth() + 1)}.${pad2(d.getUTCDate())}`;
}

/**
 * M3.5 receipt layout: header, top rule, the last 14 trips (ascending t0), two
 * lines per trip, a blank line when the UTC date changes, footer rule.
 */
export function layoutReceipt(trips: readonly Trip[], cutoff: number): ReceiptLayout {
  const included = trips
    .map((trip, tripIndex) => ({ trip, tripIndex }))
    .filter((x) => x.trip.t0 <= cutoff)
    .sort((a, b) => a.trip.t0 - b.trip.t0 || a.tripIndex - b.tripIndex)
    .slice(-MAX_ROWS);

  const lines: string[] = ['TRIPFIELD FIELD LOG', RECEIPT_RULE];
  const blocks: ReceiptBlock[] = [];
  let prevDay: string | null = null;

  for (const { trip, tripIndex } of included) {
    const day = utcDate(trip.t0);
    if (prevDay !== null && day !== prevDay) lines.push('');
    prevDay = day;

    const upper = trip.product ? trip.product.toUpperCase() : '';
    const product = !upper ? '–' : upper.length > PRODUCT_CHARS ? `${upper.slice(0, PRODUCT_CHARS - 1)}…` : upper;
    const km = trip.km !== null ? `${trip.km.toFixed(1)} KM` : '–';
    // Fixed-width time column (11 chars): a missing drop-off time leaves it blank rather than
    // shifting every following column left.
    const time = (trip.t1 === null ? utcTime(trip.t0) : `${utcTime(trip.t0)}–${utcTime(trip.t1)}`).padEnd(11);
    const line1 = `${day} ${time}  ${product.padEnd(PRODUCT_CHARS)}  ${km.padStart(NUMBER_CHARS)}`;
    const fare = trip.fare !== null ? `${trip.fare.toFixed(2)}${trip.currency ? ` ${trip.currency}` : ''}` : '–';
    // Fares right-align under the KM column instead of drifting against the left margin.
    const line2 = `${' '.repeat(FARE_COL)}${fare.padStart(NUMBER_CHARS)}`;

    const line1Index = lines.length;
    lines.push(line1);
    const line2Index = lines.length;
    lines.push(line2);
    blocks.push({ tripIndex, trip, line1, line2, line1Index, line2Index });
  }

  lines.push(RECEIPT_RULE);
  return { lines, blocks };
}

/** M3.5 contract: (trips, cutoff) -> string[] for the receipt preset. */
export function receiptLines(trips: readonly Trip[], cutoff: number): string[] {
  return layoutReceipt(trips, cutoff).lines;
}
