import { COLUMN_ALIASES, detectCols, normHeader, type ColKey } from './aliases';
import { MAX_FIELD_CHARS, MAX_TRIPS } from './limits';
import { LoadError, type TripBase } from './types';

export interface NormaliseResult {
  trips: TripBase[];
  rejected: number;
  warnings: string[];
  /** True when a distance column/value carried no unit and was read with the legacy miles fallback. */
  assumedMiles: boolean;
  distanceEstimated: boolean;
}

const PLAIN_UTC = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:\s*(Z|UTC|[+-]\d{2}:?\d{2}))?(?:\s+UTC)?$/i;

export function parseTime(value: string): number | null {
  const s = value.trim();
  if (s === '') return null;
  // Uber's lifetime export writes zone-less UTC ("YYYY-MM-DD HH:MM:SS"); classic exports in
  // some regions write "YYYY-MM-DD HH:MM:SS +0000 UTC". Parse both explicitly as UTC so no
  // browser falls back to local time or implementation-defined Date.parse behaviour.
  const m = PLAIN_UTC.exec(s);
  if (m) {
    const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
    const hh = Number(m[4]); const mm = Number(m[5]); const ss = Number(m[6] ?? 0);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return null;
    const ms = Number(((m[7] ?? '').padEnd(3, '0')).slice(0, 3));
    const base = Date.UTC(y, mo - 1, d, hh, mm, ss, ms);
    const check = new Date(base);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d
      || check.getUTCHours() !== hh || check.getUTCMinutes() !== mm || check.getUTCSeconds() !== ss) return null;
    const zone = m[8];
    if (!zone || zone === 'Z' || /^utc$/i.test(zone)) return base;
    const zm = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
    if (!zm) return null;
    const oh = Number(zm[2]); const om = Number(zm[3]);
    if (oh > 23 || om > 59) return null;
    const offsetMin = (zm[1] === '-' ? -1 : 1) * (oh * 60 + om);
    return base - offsetMin * 60000;
  }
  // Only accept Date.parse fallbacks that carry an explicit zone; zone-less non-ISO strings
  // (e.g. "03/14/2025 08:12:00") would be interpreted in the device's local time.
  if (!/(?:Z|[+-]\d{2}:?\d{2}|\b(?:GMT|UTC)\b)\s*$/i.test(s)) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/**
 * Locale-tolerant number parse for exported fields: handles "$1,234.50", "RM 10",
 * European "1.234,56" / "12,50" / "0,5" and signed coordinates. A lone separator
 * followed by 1-2 digits is a decimal comma; 3 digits is a thousands group.
 */
export function parseNumber(value: string): number | null {
  const raw = String(value ?? '').trim();
  if (raw === '') return null;
  let s = raw.replace(/[^0-9.,+\-]/g, '');
  if (!/[0-9]/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(/,/g, '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const firstComma = s.indexOf(',');
    // A single comma is a decimal comma (coordinates have 3-7 decimals; European distances/fares
    // often carry 3). Only repeated commas are treated as thousands groups.
    if (firstComma === lastComma) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if ((s.match(/\./g)?.length ?? 0) > 1) {
    if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseCoord(value: string, limit: number): number | null {
  const n = parseNumber(value);
  return n !== null && Math.abs(n) <= limit ? n : null;
}

type DistUnit = 'km' | 'mi';

/** Unit written inside a distance cell, e.g. "5.2 km" or "3.4 miles" (wins over the header). */
function unitFromCell(text: string): DistUnit | null {
  if (/\b(?:km|kms|kilomet(?:er|re)s?)\b/i.test(text)) return 'km';
  if (/\b(?:mi|mile|miles)\b/i.test(text)) return 'mi';
  return null;
}

/** Unit named by a recognised distance header; null when the header is just "Distance". */
function unitFromHeader(header: string): DistUnit | null {
  if (/km|kilomet/i.test(header)) return 'km';
  if (/mile|miles|\(mi\)|\bmi\b/i.test(header)) return 'mi';
  return null;
}

interface DistanceColumn { header: string; unit: DistUnit | null }

/**
 * Every header that is a recognised trip-distance column (not request_to_begin_distance),
 * so a file that carries both km and miles columns can use whichever one a row fills in.
 */
function distanceColumns(headers: readonly string[]): DistanceColumn[] {
  const aliases = new Set<string>(COLUMN_ALIASES.distance as readonly string[]);
  return headers
    .filter((h) => aliases.has(normHeader(h)))
    .map((header) => ({ header, unit: unitFromHeader(header) }));
}

/** B.1.1: rows missing coordinates / distance / fare are kept with nulls; only rows with no timestamp are rejected. */
export function normalise(rows: readonly Record<string, string>[], headers: readonly string[]): NormaliseResult {
  const cols = detectCols(headers);
  const distCols = distanceColumns(headers);
  const get = (row: Record<string, string>, key: ColKey): string => {
    const header = cols[key];
    return header === undefined ? '' : (row[header] ?? '');
  };
  const trips: TripBase[] = [];
  let rejected = 0;
  let assumedMiles = false;

  for (const row of rows) {
    const t0 = parseTime(get(row, 'beginTime')) ?? parseTime(get(row, 'requestTime'));
    if (t0 === null) {
      rejected++;
      continue;
    }
    const t1 = parseTime(get(row, 'dropoffTime'));

    let km: number | null = null;
    for (const c of distCols) {
      const raw = row[c.header] ?? '';
      if (raw.trim() === '') continue;
      const n = parseNumber(raw);
      if (n === null || n < 0) continue;
      const unit = unitFromCell(raw) ?? c.unit;
      if (unit === 'km') km = n;
      else if (unit === 'mi') km = n * 1.609344;
      else { km = n * 1.609344; assumedMiles = true; }
      break;
    }

    const status = get(row, 'status').trim().toLowerCase().slice(0, 64);
    if (trips.length >= MAX_TRIPS) throw new LoadError('too-big');
    trips.push({
      t0,
      t1,
      lat0: parseCoord(get(row, 'beginLat'), 90),
      lng0: parseCoord(get(row, 'beginLng'), 180),
      lat1: parseCoord(get(row, 'dropoffLat'), 90),
      lng1: parseCoord(get(row, 'dropoffLng'), 180),
      km,
      fare: parseNumber(get(row, 'fareAmount')),
      currency: get(row, 'fareCurrency').trim().toUpperCase().slice(0, 8),
      provider: 'uber',
      product: get(row, 'product').trim().replace(/\s+/g, ' ').slice(0, MAX_FIELD_CHARS),
      city: get(row, 'city').trim().replace(/\s+/g, ' ').slice(0, MAX_FIELD_CHARS),
      status,
      cancelled: /cancel/i.test(status),
    });
  }

  const warnings: string[] = [];
  if (rejected > 0) warnings.push(`rejected ${rejected} row(s) without a usable timestamp`);
  return { trips, rejected, warnings, assumedMiles, distanceEstimated: false };
}
