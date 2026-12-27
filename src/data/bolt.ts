/**
 * Bolt rider data export adapter. Bolt's DSAR archive puts ride orders in
 * `Order history/rides.csv` with UTC timestamps ("Ride started" / "Ride ended"),
 * pickup and destination coordinates, price, currency and an order status.
 * Some exports omit distance/vehicle type; when distance is absent a straight-line
 * distance from the coordinate pair is used and flagged in `distanceEstimated`.
 * Parsing is local and never uploads or logs trip data.
 */
import { normHeader } from './aliases';
import { MAX_FIELD_CHARS, MAX_TRIPS } from './limits';
import { parseCoord, parseNumber, parseTime } from './normalize';
import { LoadError, type TripBase } from './types';

export interface BoltNormaliseResult {
  trips: TripBase[];
  rejected: number;
  warnings: string[];
  distanceEstimated: boolean;
}

const BOLT_COLUMNS = {
  city: ['cityname', 'city'],
  currency: ['currency', 'currencycode'],
  dropoffLat: ['destinationlatitude', 'dropofflatitude'],
  dropoffLng: ['destinationlongitude', 'dropofflongitude'],
  pickupLat: ['pickuplatitude'],
  pickupLng: ['pickuplongitude'],
  price: ['price', 'rideprice', 'fare', 'fareamount'],
  ended: ['rideended', 'endedat', 'endtime'],
  started: ['ridestarted', 'startedat', 'starttime'],
  status: ['status', 'orderstatus', 'ridestatus'],
  failReason: ['failreason', 'rejectionreason', 'reason'],
  product: ['vehicletype', 'vehiclecategory', 'vehicle', 'producttype', 'product'],
} as const;

type BoltKey = keyof typeof BOLT_COLUMNS;
type BoltCols = Partial<Record<BoltKey, string>>;

function findCols(headers: readonly string[]): BoltCols {
  const byNorm = new Map<string, string>();
  for (const h of headers) {
    const n = normHeader(h);
    if (n && !byNorm.has(n)) byNorm.set(n, h);
  }
  const cols: BoltCols = {};
  for (const key of Object.keys(BOLT_COLUMNS) as BoltKey[]) {
    for (const alias of BOLT_COLUMNS[key]) {
      if (byNorm.has(alias)) { cols[key] = byNorm.get(alias); break; }
    }
  }
  return cols;
}

/** True for a Bolt `Order history/rides.csv` header (Uber headers do not match). */
export function isBoltHeader(headers: readonly string[]): boolean {
  const cols = findCols(headers);
  return cols.started !== undefined
    && cols.pickupLat !== undefined && cols.pickupLng !== undefined
    && cols.dropoffLat !== undefined && cols.dropoffLng !== undefined
    && (cols.status !== undefined || cols.ended !== undefined);
}

function haversineKm(lat0: number, lng0: number, lat1: number, lng1: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat1 - lat0) * rad;
  const dLng = (lng1 - lng0) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat0 * rad) * Math.cos(lat1 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

type DistUnit = 'km' | 'mi' | 'm';
interface DistColumn { header: string; norm: string; unit: DistUnit | null; }

const DIST_HEADER = /^(?:ride|trip)?distance(?:in)?(?:km|kilometers?|kilometres?|mi|miles?|m|meters?|metres?)?$/;

function headerUnit(n: string): DistUnit | null {
  if (/km|kilomet/.test(n)) return 'km';
  if (/mile/.test(n) || /(?:^|distance)mi$/.test(n)) return 'mi';
  if (/(?:^|distance)(?:m|meters?|metres?)$/.test(n)) return 'm';
  return null;
}

function cellUnit(text: string): DistUnit | null {
  if (/\b(?:km|kms|kilomet(?:er|re)s?)\b/i.test(text)) return 'km';
  if (/\b(?:mi|mile|miles)\b/i.test(text)) return 'mi';
  if (/\b(?:m|metres?|meters?)\b/i.test(text)) return 'm';
  return null;
}

function distanceColumns(headers: readonly string[]): DistColumn[] {
  return headers
    .map((header) => ({ header, norm: normHeader(header) }))
    .filter(({ norm }) => DIST_HEADER.test(norm))
    .map(({ header, norm }) => ({ header, norm, unit: headerUnit(norm) }));
}

function toKm(value: number, unit: DistUnit): number {
  if (unit === 'mi') return value * 1.609344;
  if (unit === 'm') return value / 1000;
  return value;
}

/** Normalise Bolt ride rows. Rows without a usable start timestamp are rejected. */
export function normaliseBolt(rows: readonly Record<string, string>[], headers: readonly string[]): BoltNormaliseResult {
  const cols = findCols(headers);
  const distCols = distanceColumns(headers);
  const get = (row: Record<string, string>, key: BoltKey): string => {
    const header = cols[key];
    return header === undefined ? '' : (row[header] ?? '');
  };
  const trips: TripBase[] = [];
  let rejected = 0;
  let distanceEstimated = false;

  for (const row of rows) {
    const t0 = parseTime(get(row, 'started'));
    if (t0 === null) { rejected += 1; continue; }
    const t1 = parseTime(get(row, 'ended'));
    const lat0 = parseCoord(get(row, 'pickupLat'), 90);
    const lng0 = parseCoord(get(row, 'pickupLng'), 180);
    const lat1 = parseCoord(get(row, 'dropoffLat'), 90);
    const lng1 = parseCoord(get(row, 'dropoffLng'), 180);
    const straightKm = lat0 !== null && lng0 !== null && lat1 !== null && lng1 !== null
      ? haversineKm(lat0, lng0, lat1, lng1)
      : null;

    let km: number | null = null;
    for (const c of distCols) {
      const raw = row[c.header] ?? '';
      if (raw.trim() === '') continue;
      const n = parseNumber(raw);
      if (n === null || n < 0) continue;
      const unit = cellUnit(raw) ?? c.unit;
      if (unit) km = toKm(n, unit);
      else if (straightKm !== null && straightKm > 0 && n > straightKm * 20) km = n / 1000; // metre-like export
      else km = n;
      break;
    }
    if (km === null && straightKm !== null) {
      km = straightKm;
      distanceEstimated = true;
    }

    const status = get(row, 'status').trim().toLowerCase().slice(0, 64);
    const failReason = get(row, 'failReason').trim();
    if (trips.length >= MAX_TRIPS) throw new LoadError('too-big');
    trips.push({
      t0,
      t1,
      lat0,
      lng0,
      lat1,
      lng1,
      km,
      fare: parseNumber(get(row, 'price')),
      currency: get(row, 'currency').trim().toUpperCase().slice(0, 8),
      provider: 'bolt',
      product: (get(row, 'product').trim().replace(/\s+/g, ' ').slice(0, MAX_FIELD_CHARS)) || 'Bolt',
      city: get(row, 'city').trim().replace(/\s+/g, ' ').slice(0, MAX_FIELD_CHARS),
      status,
      cancelled: /cancel|fail|reject|expire/i.test(status) || failReason !== '',
    });
  }

  const warnings: string[] = [];
  if (rejected > 0) warnings.push(`rejected ${rejected} row(s) without a usable timestamp`);
  if (distanceEstimated) warnings.push('distances estimated from pickup and drop-off coordinates');
  return { trips, rejected, warnings, distanceEstimated };
}
