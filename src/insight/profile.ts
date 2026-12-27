/**
 * Data profile: turns a parsed Uber export into deterministic, evidence-weighted traits.
 * Pure and local. No DOM, network or storage. Traits drive the personalised art programme;
 * none of this is surfaced as a Wrapped-style card or persona UI.
 */
import type { Trip } from '../data/types';

export type TraitId =
  | 'nocturnal' | 'dawn' | 'daytime' | 'evening'
  | 'commuter' | 'weekend' | 'seasonal'
  | 'hub' | 'scatter' | 'multicity' | 'corridor'
  | 'longhaul' | 'shorthop' | 'marathon'
  | 'directional' | 'splurge' | 'frugal' | 'fleet';

export interface ProfileFacts {
  rides: number;
  spatial: number;
  withKm: number;
  withFare: number;
  withCity: number;
  cities: number;
  currencies: number;
  products: number;
  totalKm: number;
  p90Km: number;
  medianKm: number;
  longestKm: number;
  nightShare: number;
  dawnShare: number;
  daytimeShare: number;
  eveningShare: number;
  weekendShare: number;
  commuterShare: number;
  repeatPlaceShare: number;
  corridorShare: number;
  topCityShare: number;
  topProductShare: number;
  dominantBearingShare: number;
  farePerKm: number | null;
}

export interface Profile {
  seed: number;
  facts: ProfileFacts;
  traits: Record<TraitId, number>;
  /** 0..1 confidence per trait based on field availability and sample size. */
  confidence: Record<TraitId, number>;
  /** Best-matching finish id from the style catalogue. */
  signatureStyle: string;
}

const TRAIT_IDS: readonly TraitId[] = [
  'nocturnal', 'dawn', 'daytime', 'evening', 'commuter', 'weekend', 'seasonal',
  'hub', 'scatter', 'multicity', 'corridor', 'longhaul', 'shorthop', 'marathon',
  'directional', 'splurge', 'frugal', 'fleet',
];

function emptyTraits(): Record<TraitId, number> {
  const o = {} as Record<TraitId, number>;
  for (const id of TRAIT_IDS) o[id] = 0;
  return o;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[i];
}

function fnv(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function topShare(counts: Map<string, number>, total: number): { share: number; top: string; distinct: number } {
  let top = '';
  let best = 0;
  for (const [k, n] of counts) {
    if (n > best || (n === best && k < top)) { best = n; top = k; }
  }
  return { share: total > 0 ? best / total : 0, top, distinct: counts.size };
}

/**
 * Build a profile from trips. Deterministic: identical rows always produce the same profile.
 * Handles empty/partial exports without throwing; missing fields simply lower confidence.
 */
export function buildProfile(trips: readonly Trip[]): Profile {
  const n = trips.length;
  let spatial = 0, withKm = 0, withFare = 0, withCity = 0;
  let night = 0, dawn = 0, daytime = 0, evening = 0, weekend = 0, commuter = 0;
  const kms: number[] = [];
  const cities = new Map<string, number>();
  const products = new Map<string, number>();
  const currencies = new Set<string>();
  const places = new Map<string, number>();
  const routes = new Map<string, number>();
  const cityPlaces = new Map<string, Map<string, number>>();
  const cityRoutes = new Map<string, Map<string, number>>();
  const citySpatial = new Map<string, number>();
  const bearings = new Array<number>(8).fill(0);
  let totalFare = 0;
  let totalKm = 0;
  let fareKm = 0;
  let paidKm = 0;
  let fareRankSum = 0;
  let fareRankN = 0;
  let directionalCount = 0;

  for (const t of trips) {
    if (t.hour >= 21 || t.hour < 5) night++;
    else if (t.hour < 9) dawn++;
    else if (t.hour < 17) daytime++;
    else evening++;
    if (t.weekday >= 5) weekend++;
    if (t.weekday < 5 && ((t.hour >= 6 && t.hour < 9) || (t.hour >= 16 && t.hour < 19))) commuter++;
    if (t.city.trim()) { withCity++; cities.set(t.city.trim().toLowerCase(), (cities.get(t.city.trim().toLowerCase()) ?? 0) + 1); }
    if (t.product.trim()) products.set(t.product.trim().toLowerCase(), (products.get(t.product.trim().toLowerCase()) ?? 0) + 1);
    if (t.currency.trim()) currencies.add(t.currency.trim().toUpperCase());
    if (t.km !== null && Number.isFinite(t.km) && t.km >= 0) { withKm++; kms.push(t.km); totalKm += t.km; }
    if (t.fare !== null && Number.isFinite(t.fare) && t.fare >= 0) {
      withFare++; totalFare += t.fare;
      if (t.km !== null && t.km > 0) { fareKm++; paidKm += t.km; }
      if (t.fareRank !== null && Number.isFinite(t.fareRank)) { fareRankSum += t.fareRank; fareRankN++; }
    }
    const hasPickup = t.lat0 !== null && t.lng0 !== null;
    const hasDrop = t.lat1 !== null && t.lng1 !== null;
    if (hasPickup && hasDrop) spatial++;
    const cityKey = t.city.trim().toLowerCase();
    if (hasPickup) {
      const k = `${Math.round((t.lat0 as number) / 0.005)}:${Math.round((t.lng0 as number) / 0.005)}`;
      places.set(k, (places.get(k) ?? 0) + 1);
      let cm = cityPlaces.get(cityKey);
      if (!cm) { cm = new Map(); cityPlaces.set(cityKey, cm); }
      cm.set(k, (cm.get(k) ?? 0) + 1);
    }
    if (hasPickup && hasDrop) {
      const a = `${Math.round((t.lat0 as number) / 0.01)}:${Math.round((t.lng0 as number) / 0.01)}`;
      const b = `${Math.round((t.lat1 as number) / 0.01)}:${Math.round((t.lng1 as number) / 0.01)}`;
      const k = a < b ? `${a}>${b}` : `${b}>${a}`;
      routes.set(k, (routes.get(k) ?? 0) + 1);
      let rm = cityRoutes.get(cityKey);
      if (!rm) { rm = new Map(); cityRoutes.set(cityKey, rm); }
      rm.set(k, (rm.get(k) ?? 0) + 1);
      citySpatial.set(cityKey, (citySpatial.get(cityKey) ?? 0) + 1);
    }
    if (t.bearing !== null && Number.isFinite(t.bearing)) {
      directionalCount++;
      bearings[((Math.round(t.bearing / 45) % 8) + 8) % 8]++;
    }
  }

  kms.sort((a, b) => a - b);
  const medianKm = percentile(kms, 0.5);
  const p90Km = percentile(kms, 0.9);
  const longestKm = kms.length ? kms[kms.length - 1] : 0;
  const topCity = topShare(cities, withCity);
  const topProduct = topShare(products, n);
  const placeShare = topShare(places, Math.max(1, [...places.values()].reduce((a, b) => a + b, 0)));
  // Repeat/corridor affinity is measured inside each city, then weighted by volume, so a
  // multi-city traveller with a regular hub in every city still reads as hub-bound.
  let repeatPlaceShare = placeShare.share;
  if (cityPlaces.size > 0) {
    let weighted = 0, totalPlaces = 0;
    for (const cm of cityPlaces.values()) {
      const w = [...cm.values()].reduce((a, b) => a + b, 0);
      const { share } = topShare(cm, w);
      weighted += share * w;
      totalPlaces += w;
    }
    if (totalPlaces > 0) repeatPlaceShare = weighted / totalPlaces;
  }
  let bestRoute = 0;
  for (const v of routes.values()) if (v > bestRoute) bestRoute = v;
  let corridorShare = spatial ? bestRoute / spatial : 0;
  if (cityRoutes.size > 0) {
    let weighted = 0, totalS = 0;
    for (const [ck, rm] of cityRoutes) {
      let best = 0;
      for (const v of rm.values()) if (v > best) best = v;
      const w = citySpatial.get(ck) ?? 0;
      if (w > 0) { weighted += (best / w) * w; totalS += w; }
    }
    if (totalS > 0) corridorShare = weighted / totalS;
  }
  let maxBearing = 0;
  for (const v of bearings) if (v > maxBearing) maxBearing = v;

  const facts: ProfileFacts = {
    rides: n, spatial, withKm, withFare, withCity,
    cities: cities.size, currencies: currencies.size, products: products.size,
    totalKm, p90Km, medianKm, longestKm,
    nightShare: n ? night / n : 0,
    dawnShare: n ? dawn / n : 0,
    daytimeShare: n ? daytime / n : 0,
    eveningShare: n ? evening / n : 0,
    weekendShare: n ? weekend / n : 0,
    commuterShare: n ? commuter / n : 0,
    repeatPlaceShare,
    corridorShare,
    topCityShare: topCity.share,
    topProductShare: topProduct.share,
    dominantBearingShare: directionalCount ? maxBearing / directionalCount : 0,
    // Summing fares across currencies is meaningless: only report a single-currency fare/km.
    farePerKm: currencies.size <= 1 && fareKm > 0 && paidKm > 0 ? totalFare / paidKm : null,
  };

  const t = emptyTraits();
  const conf = emptyTraits();
  const timeConf = clamp01(n / 12);
  const spatialConf = clamp01(spatial / 12);
  const kmConf = clamp01(withKm / 12);
  const fareConf = clamp01(withFare / 12);
  const cityConf = clamp01(withCity / 12);
  // Rhythm: contrast shares against neutral baselines so a normal daytime export is not "daytime 1".
  t.nocturnal = clamp01((facts.nightShare - 0.12) / 0.5);
  t.dawn = clamp01((facts.dawnShare - 0.12) / 0.45);
  t.daytime = clamp01((facts.daytimeShare - 0.25) / 0.5);
  t.evening = clamp01((facts.eveningShare - 0.18) / 0.45);
  t.weekend = clamp01((facts.weekendShare - 0.2) / 0.5);
  t.commuter = clamp01((facts.commuterShare - 0.18) / 0.45) * (0.6 + 0.4 * clamp01(facts.corridorShare / 0.3));
  t.seasonal = 0;
  // Territory.
  t.hub = clamp01((facts.repeatPlaceShare - 0.12) / 0.5);
  t.scatter = clamp01(1 - (facts.repeatPlaceShare - 0.05) / 0.45);
  t.multicity = clamp01((facts.cities - 1) / 5);
  t.corridor = clamp01((facts.corridorShare - 0.05) / 0.4);
  // Scale.
  t.longhaul = clamp01((Math.log1p(facts.p90Km) - Math.log1p(14)) / 2.6);
  t.shorthop = clamp01((14 - facts.medianKm) / 10);
  t.marathon = clamp01((Math.log1p(facts.totalKm) - Math.log1p(120)) / 5.5);
  // Direction.
  t.directional = clamp01((facts.dominantBearingShare - 0.18) / 0.55);
  // Value / fleet. Splurge uses fare rank inside each trip's own currency, never a cross-currency sum.
  const avgFareRank = fareRankN > 0 ? fareRankSum / fareRankN : 0.5;
  t.splurge = fareConf * clamp01((avgFareRank - 0.35) / 0.4);
  t.frugal = clamp01(1 - t.splurge * 1.25);
  t.fleet = clamp01(((facts.products - 1) / 4 + (facts.currencies - 1) / 3 + (facts.cities - 1) / 5) / 2.4);

  conf.nocturnal = conf.dawn = conf.evening = conf.daytime = timeConf;
  conf.weekend = timeConf;
  conf.seasonal = timeConf;
  conf.commuter = timeConf * spatialConf;
  conf.hub = spatialConf;
  conf.scatter = spatialConf;
  conf.corridor = spatialConf;
  conf.multicity = cityConf;
  conf.longhaul = kmConf;
  conf.shorthop = kmConf;
  conf.marathon = kmConf;
  conf.directional = clamp01(directionalCount / 12);
  conf.splurge = fareConf * kmConf;
  conf.frugal = fareConf * kmConf;
  conf.fleet = Math.max(cityConf, kmConf) * timeConf;

  for (const id of TRAIT_IDS) {
    if (conf[id] <= 0) t[id] = 0;
    else t[id] *= conf[id];
  }

  const sig = fnv([
    n, Math.round(facts.totalKm), Math.round(facts.p90Km * 10), facts.cities, facts.currencies, facts.products,
    Math.round(facts.nightShare * 100), Math.round(facts.weekendShare * 100),
    Math.round(facts.repeatPlaceShare * 100), Math.round(facts.dominantBearingShare * 100),
    Math.round(facts.commuterShare * 100),
  ].join('|'));

  // Signature finish: direct trait -> finish preferences (stable, explainable, no random lottery).
  const score: Record<string, number> = {
    LUNAR: t.nocturnal * 1.2 + t.evening * 0.3,
    CHLOROPHYLL: t.commuter * 0.9 + t.daytime * 0.7 + t.shorthop * 0.35 + t.hub * 0.3,
    MOSS: t.hub * 0.8 + t.commuter * 0.55 + t.corridor * 0.5,
    RAIN: t.longhaul * 0.95 + t.multicity * 0.8 + t.marathon * 0.35 + t.directional * 0.25,
    BONE: t.frugal * 0.5 + (0.35 * (1 - timeConf)) + t.marathon * 0.25 + (0.2 * (1 - fareConf)),
    NECTAR: t.weekend * 0.75 + t.splurge * 0.65 + t.evening * 0.3,
    EMBER: t.splurge * 1.0 + t.evening * 0.45,
    PETAL: t.scatter * 0.95 + t.weekend * 0.4 + t.shorthop * 0.25,
    SPORE: t.scatter * 0.7 + t.multicity * 0.65 + t.nocturnal * 0.4,
    IRIS: t.directional * 0.95 + t.nocturnal * 0.5 + t.multicity * 0.3,
    SOLAR: t.dawn * 1.0 + t.daytime * 0.55 + t.shorthop * 0.25,
    GHOST: 0.16,
  };
  let signatureStyle = 'GHOST';
  let bestScore = -1;
  for (const id of ['CHLOROPHYLL', 'SPORE', 'NECTAR', 'BONE', 'PETAL', 'IRIS', 'RAIN', 'MOSS', 'LUNAR', 'EMBER', 'SOLAR', 'GHOST']) {
    const s = score[id] ?? 0;
    if (s > bestScore) { bestScore = s; signatureStyle = id; }
  }

  return { seed: sig, facts, traits: t, confidence: conf, signatureStyle };
}
