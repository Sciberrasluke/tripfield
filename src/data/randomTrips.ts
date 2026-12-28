/**
 * Public sample data: a random but plausible set of synthetic ride trips (provider-neutral,
 * not tied to Uber or Bolt) generated entirely in the browser. No file, no network, no storage.
 * Used only when the visitor asks for random data from the landing page; every generated trip
 * has coordinates, distance, time and fare so all six views are available. Deterministic for a
 * given seed (unit-tested), random per click.
 */
import { mulberry32 } from '../util/seeded';
import { derive } from './derive';
import type { Trip, TripBase } from './types';

interface City {
  name: string;
  lat: number;
  lng: number;
  currency: string;
  fareBase: number;
  farePerKm: number;
}

const CITIES: readonly City[] = [
  { name: 'London', lat: 51.5074, lng: -0.1278, currency: 'GBP', fareBase: 4.2, farePerKm: 1.35 },
  { name: 'New York', lat: 40.7128, lng: -74.006, currency: 'USD', fareBase: 4.5, farePerKm: 1.4 },
  { name: 'Los Angeles', lat: 34.0522, lng: -118.2437, currency: 'USD', fareBase: 4.3, farePerKm: 1.5 },
  { name: 'Paris', lat: 48.8566, lng: 2.3522, currency: 'EUR', fareBase: 4.0, farePerKm: 1.25 },
  { name: 'Berlin', lat: 52.52, lng: 13.405, currency: 'EUR', fareBase: 3.8, farePerKm: 1.2 },
  { name: 'Amsterdam', lat: 52.3676, lng: 4.9041, currency: 'EUR', fareBase: 4.1, farePerKm: 1.3 },
  { name: 'Barcelona', lat: 41.3874, lng: 2.1686, currency: 'EUR', fareBase: 3.9, farePerKm: 1.25 },
  { name: 'Kuala Lumpur', lat: 3.1466, lng: 101.695, currency: 'MYR', fareBase: 4.0, farePerKm: 1.4 },
  { name: 'Singapore', lat: 1.3521, lng: 103.8198, currency: 'SGD', fareBase: 4.2, farePerKm: 1.3 },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503, currency: 'JPY', fareBase: 520, farePerKm: 145 },
  { name: 'Sydney', lat: -33.8688, lng: 151.2093, currency: 'AUD', fareBase: 4.3, farePerKm: 1.45 },
  { name: 'Melbourne', lat: -37.8136, lng: 144.9631, currency: 'AUD', fareBase: 4.1, farePerKm: 1.4 },
  { name: 'Toronto', lat: 43.6532, lng: -79.3832, currency: 'CAD', fareBase: 4.1, farePerKm: 1.35 },
  { name: 'Mexico City', lat: 19.4326, lng: -99.1332, currency: 'MXN', fareBase: 38, farePerKm: 12 },
];

const PRODUCTS = ['Standard', 'Standard', 'Comfort', 'XL', 'Black', 'Green', 'Van', 'Assist'];

type Archetype = 'commuter' | 'nightowl' | 'scatter' | 'longhaul' | 'weekender';
const ARCHETYPES: readonly Archetype[] = ['commuter', 'nightowl', 'scatter', 'longhaul', 'weekender'];

const DAY = 86400000;

function offsetPoint(lat: number, lng: number, km: number, bearingDeg: number): [number, number] {
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (km / 111.32) * Math.cos(rad);
  const dLng = (km / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)))) * Math.sin(rad);
  return [lat + dLat, lng + dLng];
}

function jitter(rng: () => number, lat: number, lng: number, spreadKm: number): [number, number] {
  return offsetPoint(lat, lng, Math.sqrt(rng()) * spreadKm, rng() * 360);
}

function pickCities(rng: () => number, count: number): City[] {
  const pool = [...CITIES];
  const out: City[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    const idx = Math.floor(rng() * pool.length);
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

function hourFor(rng: () => number, archetype: Archetype): number {
  const r = rng();
  switch (archetype) {
    case 'commuter':
      if (r < 0.42) return 7 + Math.floor(rng() * 3);
      if (r < 0.84) return 17 + Math.floor(rng() * 3);
      return 10 + Math.floor(rng() * 8);
    case 'nightowl':
      if (r < 0.34) return 20 + Math.floor(rng() * 4);
      if (r < 0.56) return Math.floor(rng() * 4);
      return 10 + Math.floor(rng() * 11);
    case 'scatter':
      return 9 + Math.floor(rng() * 12);
    case 'longhaul':
      return 8 + Math.floor(rng() * 10);
    case 'weekender':
      return 11 + Math.floor(rng() * 12);
  }
  return 12;
}

interface Shape {
  count: number;
  weekendBias: number;
  kmMin: number;
  kmMax: number;
  hubBias: number;
  scatterKm: number;
  fareMul: number;
}

function shapeFor(rng: () => number, archetype: Archetype): Shape {
  const base: Record<Archetype, Shape> = {
    commuter: { count: 110, weekendBias: 0.15, kmMin: 2, kmMax: 16, hubBias: 0.72, scatterKm: 6, fareMul: 0.98 },
    nightowl: { count: 100, weekendBias: 0.55, kmMin: 3, kmMax: 22, hubBias: 0.34, scatterKm: 9, fareMul: 1.24 },
    scatter: { count: 115, weekendBias: 0.35, kmMin: 2, kmMax: 28, hubBias: 0.07, scatterKm: 13, fareMul: 1.0 },
    longhaul: { count: 72, weekendBias: 0.52, kmMin: 12, kmMax: 58, hubBias: 0.12, scatterKm: 10, fareMul: 1.14 },
    weekender: { count: 104, weekendBias: 0.78, kmMin: 5, kmMax: 32, hubBias: 0.25, scatterKm: 11, fareMul: 1.06 },
  };
  const s = { ...base[archetype] };
  // Vary the size and spread a little around the archetype so repeat clicks differ.
  s.count = Math.max(48, Math.round(s.count * (0.78 + rng() * 0.46)));
  s.kmMax = s.kmMax * (0.85 + rng() * 0.3);
  s.scatterKm = s.scatterKm * (0.8 + rng() * 0.4);
  return s;
}

function randomSeed(): number {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const a = new Uint32Array(1);
      crypto.getRandomValues(a);
      return a[0];
    }
  } catch { /* fall through */ }
  return ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
}

/**
 * Generate a random complete trip set. Pass a seed for deterministic tests; omit it for a
 * fresh sample each click.
 */
export function randomTrips(seed?: number): Trip[] {
  const s = (seed ?? randomSeed()) >>> 0;
  const rng = mulberry32(s);
  const archetype = ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)];
  const shape = shapeFor(rng, archetype);
  const cityCount = 1 + Math.floor(rng() * 3);
  const cities = pickCities(rng, cityCount);
  const products = (() => {
    const pool = [...new Set(PRODUCTS)];
    const count = 3 + Math.floor(rng() * 4);
    const chosen: string[] = [];
    while (chosen.length < count && pool.length > 0) chosen.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    // Always give Standard a double slice so it leads most samples.
    if (chosen.includes('Standard')) chosen.push('Standard');
    return chosen;
  })();

  const hubsByCity = new Map<string, [number, number][]>();
  for (const city of cities) {
    const hubCount = 1 + Math.floor(rng() * 2);
    const hubs: [number, number][] = [];
    for (let h = 0; h < hubCount; h++) hubs.push(jitter(rng, city.lat, city.lng, 2.5 + rng() * 5));
    hubsByCity.set(city.name, hubs);
  }

  const today = new Date();
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - DAY;
  // At least 19 months: the oldest and newest rides are anchored to the ends of the span so
  // All time, Last 12 months and Last 6 months are always three distinct, populated ranges.
  const spanDays = 570 + Math.floor(rng() * 400);
  const start = end - spanDays * DAY;
  const rides: TripBase[] = [];

  for (let i = 0; i < shape.count; i++) {
    let city = cities[Math.floor(rng() * cities.length)];
    // Keep every selected city present even in small samples.
    if (cityCount > 1 && i < cityCount) city = cities[i];
    const hubs = hubsByCity.get(city.name)!;

    const wantWeekend = rng() < shape.weekendBias;
    let offset = Math.floor(rng() * spanDays);
    if (i === 0) offset = 0;
    else if (i === 1) offset = spanDays - 301;
    else if (i === 2) offset = spanDays - 61;
    else if (i === shape.count - 1) offset = spanDays - 1;
    else {
      for (let tries = 0; tries < 8; tries++) {
        const dow = new Date(start + offset * DAY).getUTCDay();
        const isWeekend = dow === 0 || dow === 6;
        if (isWeekend === wantWeekend) break;
        offset = (offset + 1) % spanDays;
      }
    }
    const hour = hourFor(rng, archetype);
    const minute = Math.floor(rng() * 60);
    const t0 = start + offset * DAY + hour * 3600000 + minute * 60000;

    const hub = hubs[Math.floor(rng() * hubs.length)];
    const pickup: [number, number] = rng() < shape.hubBias
      ? jitter(rng, hub[0], hub[1], 0.6)
      : jitter(rng, city.lat, city.lng, shape.scatterKm);
    let km = shape.kmMin + Math.pow(rng(), 1.4) * (shape.kmMax - shape.kmMin);
    if (rng() < 0.07) km *= 1.35;
    km = Math.max(1, Math.min(70, Math.round(km * 10) / 10));
    const bearing = rng() * 360;
    const drop = offsetPoint(pickup[0], pickup[1], km, bearing);
    const mins = Math.max(5, Math.round((km / (17 + rng() * 21)) * 60));
    const t1 = t0 + mins * 60000;
    const fare = Math.max(city.fareBase * 0.7, (city.fareBase + city.farePerKm * km) * shape.fareMul * (0.86 + rng() * 0.28));
    const roundedFare = city.currency === 'JPY' || city.currency === 'MXN'
      ? Math.round(fare / 10) * 10
      : Math.round(fare * 100) / 100;
    const product = products[Math.floor(rng() * products.length)] ?? 'Standard';
    rides.push({
      t0, t1,
      lat0: Math.round(pickup[0] * 1e5) / 1e5,
      lng0: Math.round(pickup[1] * 1e5) / 1e5,
      lat1: Math.round(drop[0] * 1e5) / 1e5,
      lng1: Math.round(drop[1] * 1e5) / 1e5,
      km,
      fare: roundedFare,
      currency: city.currency,
      provider: 'sample',
      product,
      city: city.name,
      status: 'completed',
      cancelled: false,
    });
  }
  rides.sort((a, b) => a.t0 - b.t0);
  return derive(rides);
}
