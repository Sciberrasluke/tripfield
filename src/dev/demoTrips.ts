/**
 * Developer-only demo exports. Generated deterministically in the browser so every art type and
 * programme branch can be checked without changing the visitor's own export. No network, no
 * storage: these are ordinary Trip arrays built from the same schema as a parsed CSV.
 */
import { derive } from '../data/derive';
import type { Trip, TripBase } from '../data/types';
import { mulberry32 } from '../util/seeded';

export type DemoId = 'longhaul' | 'commuter' | 'nightowl' | 'scatter' | 'marathon' | 'partial' | 'nofare' | 'tiny';

export interface DemoDef {
  id: DemoId;
  label: string;
  detail: string;
  count: number;
  group: 'profiles' | 'edge';
}

export const DEMOS: readonly DemoDef[] = [
  { id: 'longhaul', label: 'Long haul', detail: '120 rides · 4 countries · long daytime trips · high fares', count: 120, group: 'profiles' },
  { id: 'commuter', label: 'Hub commuter', detail: '140 rides · one city · weekday rush hour · short hops', count: 140, group: 'profiles' },
  { id: 'nightowl', label: 'Night owl', detail: '100 rides · late nights and weekends · medium hops', count: 100, group: 'profiles' },
  { id: 'scatter', label: 'Wide scatter', detail: '110 rides · many pickup places · one city · no corridor', count: 110, group: 'profiles' },
  { id: 'marathon', label: 'Marathon road', detail: '60 rides · very long weekend runs · high fares', count: 60, group: 'profiles' },
  { id: 'partial', label: 'No coordinates', detail: '70 rides · times, km and fares only · 3 views available', count: 70, group: 'edge' },
  { id: 'nofare', label: 'No fares', detail: '80 rides · coordinates and km present · fares missing', count: 80, group: 'edge' },
  { id: 'tiny', label: 'Tiny export', detail: '5 rides · minimum density · all fields present', count: 5, group: 'edge' },
];

export function demoById(id: DemoId): DemoDef {
  return DEMOS.find((d) => d.id === id) ?? DEMOS[0];
}

interface City {
  name: string;
  lat: number;
  lng: number;
  currency: string;
  fareBase: number;
  farePerKm: number;
}

const CITIES: Record<string, City> = {
  london: { name: 'London', lat: 51.5074, lng: -0.1278, currency: 'GBP', fareBase: 4.2, farePerKm: 1.35 },
  paris: { name: 'Paris', lat: 48.8566, lng: 2.3522, currency: 'EUR', fareBase: 4.0, farePerKm: 1.25 },
  berlin: { name: 'Berlin', lat: 52.52, lng: 13.405, currency: 'EUR', fareBase: 3.8, farePerKm: 1.2 },
  amsterdam: { name: 'Amsterdam', lat: 52.3676, lng: 4.9041, currency: 'EUR', fareBase: 4.1, farePerKm: 1.3 },
  kualaLumpur: { name: 'Kuala Lumpur', lat: 3.1466, lng: 101.695, currency: 'MYR', fareBase: 4.0, farePerKm: 1.4 },
  tokyo: { name: 'Tokyo', lat: 35.6762, lng: 139.6503, currency: 'JPY', fareBase: 520, farePerKm: 145 },
  sydney: { name: 'Sydney', lat: -33.8688, lng: 151.2093, currency: 'AUD', fareBase: 4.3, farePerKm: 1.45 },
};

const PRODUCTS = ['UberX', 'Uber Comfort', 'UberXL', 'Uber Black'];

function dateAt(dayOffset: number, hour: number, minute = 0): number {
  // 2024-06-03 is a Monday, so weekday/weekend demo assumptions line up with UTC weekdays.
  return Date.UTC(2024, 5, 3) + dayOffset * 86400000 + hour * 3600000 + minute * 60000;
}

function offsetPoint(lat: number, lng: number, km: number, bearingDeg: number): [number, number] {
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (km / 111.32) * Math.cos(rad);
  const dLng = (km / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)))) * Math.sin(rad);
  return [lat + dLat, lng + dLng];
}

function productFor(i: number): string {
  return PRODUCTS[i % PRODUCTS.length];
}

function makeTrip(
  seed: number,
  i: number,
  city: City,
  t0: number,
  km: number,
  pickup: [number, number],
  drop: [number, number] | null,
  fareMult = 1,
): TripBase {
  const rng = mulberry32((seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0);
  const mins = Math.max(6, Math.round((km / (18 + rng() * 26)) * 60));
  const t1 = t0 + mins * 60000;
  const fare = Math.max(2.5, (city.fareBase + city.farePerKm * km) * (0.82 + rng() * 0.36) * fareMult);
  const fareRounded = city.currency === 'JPY' ? Math.round(fare / 10) * 10 : Math.round(fare * 100) / 100;
  return {
    t0, t1,
    lat0: pickup[0], lng0: pickup[1],
    lat1: drop ? drop[0] : null, lng1: drop ? drop[1] : null,
    km: Math.round(km * 10) / 10,
    fare: fareRounded,
    currency: city.currency,
    provider: 'uber',
    product: productFor(i),
    city: city.name,
    status: 'completed',
    cancelled: false,
  };
}

function jitter(rng: () => number, lat: number, lng: number, spreadKm: number): [number, number] {
  return offsetPoint(lat, lng, rng() * spreadKm, rng() * 360);
}

function buildLongHaul(): TripBase[] {
  const out: TripBase[] = [];
  const rng = mulberry32(0x10a6a11);
  const cities = [CITIES.london, CITIES.paris, CITIES.tokyo, CITIES.sydney];
  for (let i = 0; i < 120; i++) {
    const city = cities[i % cities.length];
    const day = Math.floor(rng() * 510);
    const weekend = i % 5 !== 0;
    let date = new Date(dateAt(day, 9 + Math.floor(rng() * 9), Math.floor(rng() * 60)));
    if (weekend && (date.getUTCDay() === 0 || date.getUTCDay() === 6)) {
      date = new Date(date.getTime() + 86400000);
    }
    const km = 9 + rng() * 38 + (i % 7 === 0 ? 18 : 0);
    const hub = i % 11 === 0 ? jitter(rng, city.lat, city.lng, 4) : [city.lat, city.lng] as [number, number];
    const drop = offsetPoint(city.lat, city.lng, km, rng() * 360);
    out.push(makeTrip(0x10a6a11, i, city, date.getTime(), km, hub, drop, 1.15 + (i % 4) * 0.08));
  }
  return out;
}

function buildCommuter(): TripBase[] {
  const out: TripBase[] = [];
  const city = CITIES.kualaLumpur;
  const rng = mulberry32(0xc0a3a3);
  for (let i = 0; i < 140; i++) {
    const week = Math.floor(i / 10);
    const dayInWeek = i % 10 < 5 ? 0 : 1;
    const morning = i % 2 === 0;
    const dayOffset = week * 7 + dayInWeek;
    const t0 = dateAt(dayOffset, morning ? (i % 5 === 0 ? 7 : 8) : (i % 5 === 0 ? 17 : 18), Math.floor(rng() * 50));
    const home: [number, number] = [city.lat + 0.018, city.lng + 0.012];
    const office: [number, number] = [city.lat - 0.012, city.lng - 0.02];
    const start = morning ? home : office;
    const end = morning ? office : home;
    const km = 2.5 + rng() * 8.5;
    const pick: [number, number] = [start[0] + (rng() - 0.5) * 0.001, start[1] + (rng() - 0.5) * 0.001];
    const drop: [number, number] = [end[0] + (rng() - 0.5) * 0.001, end[1] + (rng() - 0.5) * 0.001];
    out.push(makeTrip(0xc0a3a3, i, city, t0, km, pick, drop, 0.9));
  }
  return out;
}

function buildNightOwl(): TripBase[] {
  const out: TripBase[] = [];
  const city = CITIES.berlin;
  const rng = mulberry32(0x907a1);
  for (let i = 0; i < 100; i++) {
    const day = Math.floor(rng() * 500);
    const hour = i % 3 === 0 ? 0 + Math.floor(rng() * 4) : 21 + Math.floor(rng() * 3);
    let t0 = dateAt(day, hour, Math.floor(rng() * 60));
    if (i % 5 !== 0) {
      const d = new Date(t0);
      if (d.getUTCDay() !== 5 && d.getUTCDay() !== 6) t0 += (5 - d.getUTCDay() + 7) % 7 * 86400000;
    }
    const km = 2.5 + rng() * 21;
    const pickup = jitter(rng, city.lat, city.lng, 7);
    const drop = jitter(rng, city.lat, city.lng, 9);
    out.push(makeTrip(0x907a1, i, city, t0, km, pickup, drop, 1.0));
  }
  return out;
}

function buildScatter(): TripBase[] {
  const out: TripBase[] = [];
  const city = CITIES.amsterdam;
  const rng = mulberry32(0x5ca77e);
  for (let i = 0; i < 110; i++) {
    const day = Math.floor(rng() * 480);
    const t0 = dateAt(day, 8 + Math.floor(rng() * 12), Math.floor(rng() * 60));
    const ang = (i * 137.5 + rng() * 30) * Math.PI / 180;
    const rad = 1.5 + rng() * 10;
    const pickup = offsetPoint(city.lat, city.lng, rad, (ang * 180) / Math.PI);
    const drop = offsetPoint(pickup[0], pickup[1], 2 + rng() * 17, rng() * 360);
    out.push(makeTrip(0x5ca77e, i, city, t0, 2 + rng() * 17, pickup, drop, 1.0));
  }
  return out;
}

function buildMarathon(): TripBase[] {
  const out: TripBase[] = [];
  const city = CITIES.london;
  const rng = mulberry32(0x3a2a7a0);
  for (let i = 0; i < 60; i++) {
    const day = Math.floor(rng() * 470);
    let t0 = dateAt(day, 9 + Math.floor(rng() * 6), Math.floor(rng() * 60));
    const d = new Date(t0);
    if (i % 6 !== 0 && d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      t0 += ((6 - d.getUTCDay() + 7) % 7) * 86400000;
    }
    const km = 26 + rng() * 38;
    const pickup: [number, number] = i % 5 === 0 ? jitter(rng, city.lat, city.lng, 3) : [city.lat, city.lng];
    const drop = offsetPoint(city.lat, city.lng, km, rng() * 360);
    out.push(makeTrip(0x3a2a7a0, i, city, t0, km, pickup, drop, 1.45 + (i % 3) * 0.1));
  }
  return out;
}

function buildPartial(): TripBase[] {
  const out: TripBase[] = [];
  const rng = mulberry32(0x9a471a1);
  const cities = [CITIES.london, CITIES.paris];
  for (let i = 0; i < 70; i++) {
    const city = cities[i % 2];
    const day = Math.floor(rng() * 500);
    const t0 = dateAt(day, Math.floor(rng() * 24), Math.floor(rng() * 60));
    const km = 4 + rng() * 38;
    out.push(makeTrip(0x9a471a1, i, city, t0, km, [0, 0], null, 1.0));
    const row = out[out.length - 1];
    row.lat0 = null; row.lng0 = null; row.lat1 = null; row.lng1 = null;
  }
  return out;
}

function buildNoFare(): TripBase[] {
  const out: TripBase[] = [];
  const city = CITIES.london;
  const rng = mulberry32(0x0fa4e);
  for (let i = 0; i < 80; i++) {
    const day = Math.floor(rng() * 500);
    const t0 = dateAt(day, Math.floor(rng() * 24), Math.floor(rng() * 60));
    const km = 3 + rng() * 27;
    const pickup = jitter(rng, city.lat, city.lng, 10);
    const drop = offsetPoint(pickup[0], pickup[1], km, rng() * 360);
    const row = makeTrip(0x0fa4e, i, city, t0, km, pickup, drop, 1);
    row.fare = null;
    row.currency = '';
    if (i % 11 === 0) { row.status = 'cancelled'; row.cancelled = true; row.km = null; row.t1 = null; }
    out.push(row);
  }
  return out;
}

function buildTiny(): TripBase[] {
  const city = CITIES.london;
  const out: TripBase[] = [];
  const specs: [number, number, number][] = [
    [0, 8, 6.4], [17, 18, 3.1], [64, 12, 19.8], [142, 21, 8.7], [270, 7, 4.9],
  ];
  for (let i = 0; i < specs.length; i++) {
    const [day, hour, km] = specs[i];
    const pickup: [number, number] = [city.lat + (i - 2) * 0.012, city.lng + (i % 2 ? 0.018 : -0.014)];
    const drop = offsetPoint(city.lat, city.lng, km, 40 + i * 67);
    out.push(makeTrip(0x71a7, i, city, dateAt(day, hour, i * 9), km, pickup, drop, 1 + i * 0.08));
  }
  return out;
}

const BUILDERS: Record<DemoId, () => TripBase[]> = {
  longhaul: buildLongHaul,
  commuter: buildCommuter,
  nightowl: buildNightOwl,
  scatter: buildScatter,
  marathon: buildMarathon,
  partial: buildPartial,
  nofare: buildNoFare,
  tiny: buildTiny,
};

/** Deterministic Trip[] for the requested demo export, in chronological order. */
export function demoTrips(id: DemoId): Trip[] {
  const base = BUILDERS[id]();
  return derive(base).sort((a, b) => a.t0 - b.t0);
}
