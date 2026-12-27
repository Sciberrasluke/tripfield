/**
 * Story-video insight line: one view-specific observation drawn from the visitor's own ride trips.
 * Every line names Uber or Bolt (or stays neutral for a mixed set) so a viewer understands the data.
 * Pure, deterministic, tolerant of missing fields.
 */
import type { Trip } from './types';
import type { PresetId } from '../render/types';

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const DIRS = ['NORTH', 'NORTH-EAST', 'EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST'];
const MARATHON_KM = 42.195;

function int(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function kmStr(km: number): string {
  return km >= 100 ? `${int(km)} KM` : `${km.toFixed(1)} KM`;
}

function clip(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function pctStr(n: number, of: number): string {
  // Keep 0 < pct < 100 when the group is not unanimous; "100%" with a remainder reads wrong.
  const p = Math.max(1, Math.min(99, Math.round((n / of) * 100)));
  return `${p}%`;
}

function hour12(h: number): string {
  const hr = ((Math.trunc(h) % 24) + 24) % 24;
  if (hr === 0) return '12AM';
  if (hr === 12) return '12PM';
  return hr < 12 ? `${hr}AM` : `${hr - 12}PM`;
}

function providerPrefix(trips: readonly Trip[]): string {
  if (trips.length === 0) return '';
  const first = trips[0].provider;
  if (trips.some((t) => t.provider !== first)) return '';
  if (first === 'bolt') return 'BOLT ';
  return first === 'uber' ? 'UBER ' : '';
}

function providerRides(trips: readonly Trip[], n: number): string {
  return `${int(n)} ${providerPrefix(trips)}RIDE${n === 1 ? '' : 'S'}`;
}

function ridesFallback(trips: readonly Trip[]): string {
  return providerRides(trips, trips.length);
}

function longestRide(trips: readonly Trip[]): string | null {
  let best: Trip | null = null;
  for (const t of trips) {
    if (t.km === null || !Number.isFinite(t.km) || t.km <= 0) continue;
    if (!best || (best.km !== null && t.km > best.km)) best = t;
  }
  if (!best || best.km === null) return null;
  const city = best.city.trim();
  const place = city ? ` IN ${clip(city.toUpperCase(), 24)}` : '';
  return `LONGEST ${providerPrefix(trips)}RIDE · ${kmStr(best.km)}${place}`;
}

function topCity(trips: readonly Trip[]): string | null {
  const counts = new Map<string, number>();
  let cityTrips = 0;
  for (const t of trips) {
    const c = t.city.trim();
    if (!c) continue;
    cityTrips++;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  let best = '';
  let count = 0;
  for (const [c, n] of counts) {
    if (n > count || (n === count && c < best)) { best = c; count = n; }
  }
  const city = clip(best.toUpperCase(), 26);
  const p = providerPrefix(trips);
  if (count === trips.length) {
    return trips.length === 1 ? `ONE ${p}RIDE IN ${city}` : `EVERY ${p}RIDE IN ${city}`;
  }
  if (cityTrips < trips.length) {
    // Some rows have no city: state the count instead of a share of an unknown denominator.
    return `${providerRides(trips, count)} IN ${city}`;
  }
  return `${pctStr(count, trips.length)} OF ${p}RIDES IN ${city}`;
}

function dominantHeading(trips: readonly Trip[]): string | null {
  const valid = trips.filter((t) => t.bearing !== null && Number.isFinite(t.bearing));
  if (valid.length === 0) return null;
  // Anchor the direction to the city with the most bearing-bearing trips. If all trips share that
  // city the share is computed inside it, so "in London" is exact rather than an assumption.
  const cityCounts = new Map<string, number>();
  for (const t of valid) {
    const c = t.city.trim();
    if (!c) continue;
    cityCounts.set(c, (cityCounts.get(c) ?? 0) + 1);
  }
  let placeCity = '';
  let placeCount = 0;
  for (const [c, n] of cityCounts) {
    if (n > placeCount || (n === placeCount && c < placeCity)) { placeCity = c; placeCount = n; }
  }
  const scope = placeCity ? valid.filter((t) => t.city.trim() === placeCity) : valid;
  const count = new Array<number>(8).fill(0);
  for (const t of scope) {
    const sector = ((Math.round((t.bearing as number) / 45) % 8) + 8) % 8;
    count[sector]++;
  }
  let best = 0;
  for (let i = 1; i < 8; i++) if (count[i] > count[best]) best = i;
  const n = count[best];
  const dir = DIRS[best];
  const place = placeCity ? ` IN ${clip(placeCity.toUpperCase(), 22)}` : '';
  const p = providerPrefix(trips);
  if (n === scope.length) {
    return scope.length === 1
      ? `ONE ${p}RIDE${place} HEADS ${dir}`
      : `EVERY ${p}RIDE${place} HEADS ${dir}`;
  }
  return `${pctStr(n, scope.length)} OF ${p}RIDES${place} HEAD ${dir}`;
}

function peakTime(trips: readonly Trip[]): string | null {
  const cells = new Map<number, number>();
  for (const t of trips) {
    if (!Number.isFinite(t.t0)) continue;
    const key = (((t.weekday % 7) + 7) % 7) * 24 + (((t.hour % 24) + 24) % 24);
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  if (cells.size === 0) return null;
  let bestKey = -1;
  let best = 0;
  for (const [k, n] of cells) {
    if (n > best || (n === best && (bestKey === -1 || k < bestKey))) { best = n; bestKey = k; }
  }
  const day = DAYS[Math.floor(bestKey / 24) % 7];
  const hour = hour12(bestKey % 24);
  return `PEAK ${providerPrefix(trips)}TIME · ${day}S AT ${hour} UTC`;
}

function totalDistance(trips: readonly Trip[]): string | null {
  let total = 0;
  let has = false;
  for (const t of trips) {
    if (t.km !== null && Number.isFinite(t.km) && t.km > 0) { total += t.km; has = true; }
  }
  if (!has || total <= 0) return null;
  const km = kmStr(total);
  if (total >= MARATHON_KM) {
    const marathons = Math.max(1, Math.round(total / MARATHON_KM));
    return `${km} OF ${providerPrefix(trips)}RIDES · ${int(marathons)} MARATHON${marathons === 1 ? '' : 'S'}`;
  }
  return `${km} OF ${providerPrefix(trips)}RIDES · UNDER A MARATHON`;
}

function biggestFare(trips: readonly Trip[]): string | null {
  let best: Trip | null = null;
  for (const t of trips) {
    if (t.fare === null || !Number.isFinite(t.fare)) continue;
    if (!best || (best.fare !== null && t.fare > best.fare)) best = t;
  }
  if (!best || best.fare === null || best.fare <= 0) return null;
  const money = `${best.fare.toFixed(2)}${best.currency ? ` ${best.currency}` : ''}`;
  return `BIGGEST ${providerPrefix(trips)}FARE · ${money}`;
}

function topProduct(trips: readonly Trip[]): string | null {
  const counts = new Map<string, number>();
  const first = trips[0]?.provider;
  const generic = first === 'bolt' ? 'bolt' : first === 'uber' ? 'uber' : '';
  for (const t of trips) {
    const p = t.product.trim();
    if (!p || p.toLowerCase() === generic) continue;
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  let best = '';
  let count = 0;
  for (const [p, n] of counts) {
    if (n > count || (n === count && p < best)) { best = p; count = n; }
  }
  const name = clip(best.toUpperCase(), 22);
  return `${providerRides(trips, count)} · ${name}`;
}

export function storyInsight(presetId: PresetId, trips: readonly Trip[]): string {
  if (trips.length === 0) return '';
  let insight: string | null = null;
  switch (presetId) {
    case 'roads':
      insight = longestRide(trips) ?? topCity(trips);
      break;
    case 'city':
      insight = topCity(trips) ?? longestRide(trips);
      break;
    case 'compass':
      insight = dominantHeading(trips) ?? longestRide(trips);
      break;
    case 'clock':
      insight = peakTime(trips) ?? longestRide(trips);
      break;
    case 'odo':
      insight = totalDistance(trips) ?? longestRide(trips);
      break;
    case 'receipt':
      insight = biggestFare(trips) ?? topProduct(trips);
      break;
    default:
      insight = null;
  }
  return insight ?? ridesFallback(trips);
}
