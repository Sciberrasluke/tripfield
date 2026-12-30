/**
 * Personalised programme: a data-scored but bounded lottery per view. Art types and finishes
 * are ranked by how well they fit the export's insight profile, then drawn with rank weights
 * limited to a narrow band around uniform (best form 1.25x, least-fit 0.75x; best finish 1.15x,
 * least-fit 0.85x). Every eligible art type and finish keeps a real chance, no form or finish
 * is ever locked out, and the best data matches still lead the odds. For a 3-form view the role
 * counts keep the 2 visual + 1 typographic mix as often as balanced odds allow. FIELD LOG holds
 * a single Art Type (FIELD LOG), so its chapter is 3 works in 3 finishes. Pure and deterministic.
 */
import type { Trip } from '../data/types';
import { ART_META, artMetaAt } from './artRegistry';
import { ART_STYLES, type ArtStyle, type AssignedWork } from './cycle';
import type { PresetId } from './types';
import { buildProfile, type Profile, type TraitId } from '../insight/profile';
import { mulberry32, type Rng } from '../util/seeded';

export type FormRole = 'visual' | 'typographic';
export type FormNeed = 'coords' | 'fare';

export interface FormMeta {
  role: FormRole;
  needs?: readonly FormNeed[];
  tags: Partial<Record<TraitId, number>>;
}

export interface ChapterPlan {
  /** Eligible art type indexes from ART_TYPES[preset], ordered by data fit. */
  forms: readonly number[];
  /** Works in play order: 9 (3 forms x 3) except FIELD LOG, 3 works from its single form. */
  works: readonly AssignedWork[];
}

export interface Programme {
  profile: Profile;
  chapters: Record<PresetId, ChapterPlan>;
}

export const FORMS: Record<string, FormMeta> = {
  /* ROOTS */
  bloomChandelier: { role: 'visual', tags: { hub: 0.5, splurge: 0.4, evening: 0.4, commuter: 0.5, longhaul: 0.7, marathon: 0.45 } },
  rootwork: { role: 'visual', tags: { corridor: 1, hub: 0.8, shorthop: 0.4, commuter: 0.6 } },
  vine: { role: 'visual', tags: { corridor: 0.8, hub: 0.5, longhaul: 0.3 } },
  mycelium: { role: 'visual', tags: { scatter: 0.8, nocturnal: 0.6, hub: 0.25, shorthop: 0.4 } },
  fern: { role: 'visual', tags: { scatter: 0.7, corridor: 0.4, directional: 0.4 } },
  seedfall: { role: 'visual', tags: { longhaul: 1, marathon: 0.6, scatter: 0.5 } },
  lily: { role: 'visual', tags: { shorthop: 0.8, hub: 0.5, daytime: 0.3, frugal: 0.2 } },
  grassway: { role: 'visual', needs: ['coords'], tags: { scatter: 0.85, longhaul: 0.55, weekend: 0.4, shorthop: 0.25 } },
  roadbouquet: { role: 'visual', needs: ['coords'], tags: { corridor: 1, longhaul: 0.45, hub: 0.4, splurge: 0.3 } },
  fieldnotes: { role: 'typographic', tags: { longhaul: 0.4, directional: 0.5, marathon: 0.4 } },
  specimen: { role: 'typographic', tags: { splurge: 0.7, shorthop: 0.3, frugal: 0.2, fleet: 0.3 } },

  /* CANOPY */
  glasshouseDome: { role: 'visual', needs: ['coords'], tags: { hub: 0.7, multicity: 0.6, commuter: 0.4 } },
  canopy: { role: 'visual', tags: { hub: 0.8, multicity: 0.4, corridor: 0.3 } },
  greenhouse: { role: 'visual', tags: { hub: 0.9, commuter: 0.4 } },
  meadow: { role: 'visual', tags: { scatter: 0.9, multicity: 0.6, shorthop: 0.4 } },
  mushroom: { role: 'visual', tags: { nocturnal: 0.7, scatter: 0.5, hub: 0.2 } },
  liana: { role: 'visual', tags: { hub: 0.7, longhaul: 0.3, splurge: 0.3 } },
  reef: { role: 'visual', tags: { multicity: 0.8, scatter: 0.5 } },
  cityinbloom: { role: 'visual', needs: ['coords'], tags: { multicity: 0.8, hub: 0.7, weekend: 0.3 } },
  pollen: { role: 'typographic', tags: { hub: 0.5, fleet: 0.4 } },
  bloomdates: { role: 'typographic', tags: { weekend: 0.6, evening: 0.4, seasonal: 0.3 } },
  // Phase 1 PLACE register (city/CANOPY): the real ground + a brutalist horizon.

  /* HELIOTROPE */
  signalGarden: { role: 'visual', tags: { directional: 0.8, commuter: 0.5, fleet: 0.4, nocturnal: 0.3 } },
  heliotrope: { role: 'visual', tags: { directional: 1, longhaul: 0.4 } },
  dandelion: { role: 'visual', tags: { longhaul: 0.7, directional: 0.8, scatter: 0.3 } },
  tendril: { role: 'visual', tags: { directional: 0.8, corridor: 0.4 } },
  lotus: { role: 'visual', tags: { shorthop: 0.5, daytime: 0.4, directional: 0.5 } },
  fernrose: { role: 'visual', tags: { directional: 0.7, scatter: 0.5 } },
  seedmobile: { role: 'visual', tags: { directional: 0.6, longhaul: 0.5, marathon: 0.4 } },
  bearings: { role: 'typographic', tags: { directional: 0.7, fleet: 0.4 } },
  polaris: { role: 'typographic', tags: { directional: 0.6, nocturnal: 0.3 } },

  /* BLOOMCLOCK */
  bloomclock: { role: 'visual', tags: { commuter: 0.7, daytime: 0.5, shorthop: 0.3 } },
  phyllotaxis: { role: 'visual', tags: { marathon: 0.5, longhaul: 0.4, fleet: 0.3 } },
  circadian: { role: 'visual', tags: { nocturnal: 0.9, evening: 0.4 } },
  reedbed: { role: 'visual', tags: { commuter: 0.8, seasonal: 0.3 } },
  tidepool: { role: 'visual', tags: { evening: 0.6, weekend: 0.5 } },
  clockvine: { role: 'visual', tags: { seasonal: 0.5, marathon: 0.4 } },
  phenology: { role: 'typographic', tags: { seasonal: 0.7, commuter: 0.4 } },
  chronobloom: { role: 'typographic', tags: { nocturnal: 0.5, weekend: 0.4 } },
  // Phase 1 SIGNAL register (clock/BLOOMCLOCK): the weekday x hour heat field + data-rain columns.
  luminousField: { role: 'visual', tags: { commuter: 0.9, weekend: 0.5, fleet: 0.4, evening: 0.3, longhaul: 0.55, marathon: 0.4 } },

  /* RINGS */
  seedOrbit: { role: 'visual', tags: { marathon: 0.7, longhaul: 0.5, seasonal: 0.4 } },
  rings: { role: 'visual', tags: { marathon: 0.8, longhaul: 0.6, splurge: 0.2 } },
  vinegrowth: { role: 'visual', tags: { marathon: 1, longhaul: 0.5 } },
  fiddlehead: { role: 'visual', tags: { longhaul: 0.7, marathon: 0.5 } },
  seedpods: { role: 'visual', tags: { splurge: 0.6, longhaul: 0.5, shorthop: 0.2 } },
  riverbend: { role: 'visual', tags: { scatter: 0.5, marathon: 0.6 } },
  rootspiral: { role: 'visual', tags: { hub: 0.4, marathon: 0.8 } },
  ringcount: { role: 'typographic', tags: { marathon: 0.8, fleet: 0.3 } },
  herbarium: { role: 'typographic', tags: { splurge: 0.4, fleet: 0.5, seasonal: 0.4 } },
  // Phase 1 GROWTH register (odo/RINGS): river delta + weather front.
  weatherDelta: { role: 'visual', tags: { longhaul: 0.5, scatter: 0.5, seasonal: 0.4 } },

  /* FIELD LOG */
  fieldlog: { role: 'typographic', tags: { fleet: 0.5, splurge: 0.4, frugal: 0.3 } },
};

/** Metadata for one art type, used by selection inspectors and programme tests. */
export function formMetaFor(preset: PresetId, artIndex: number): FormMeta {
  const item = ART_META[preset]?.[artIndex] ? artMetaAt(preset, artIndex) : undefined;
  return (item && FORMS[item.id]) || { role: 'visual', tags: {} };
}

const PRESETS: readonly PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];
export const STYLE_IDS = ['CHLOROPHYLL', 'SPORE', 'NECTAR', 'BONE', 'PETAL', 'IRIS', 'RAIN', 'MOSS', 'LUNAR', 'EMBER', 'SOLAR', 'GHOST'] as const;
/** Rank-weight spread around uniform: 1 +- spread. Best form 1.25x, worst 0.75x; finishes 1.15x / 0.85x. */
export const FORM_WEIGHT_SPREAD = 0.25;
export const STYLE_WEIGHT_SPREAD = 0.15;

function styleFromId(id: string): ArtStyle {
  return ART_STYLES.find((s) => s.id === id) ?? ART_STYLES[0];
}

function traitValue(profile: Profile, id: TraitId): number {
  return profile.traits[id] ?? 0;
}

function scoreForm(meta: FormMeta, profile: Profile): number {
  let s = 0;
  for (const [k, w] of Object.entries(meta.tags) as [TraitId, number][]) {
    s += traitValue(profile, k) * w;
  }
  // Small diversity nudge from the data seed so near-ties do not always pick the same form.
  return s + ((profile.seed >>> 8) % 97) / 97 * 0.035;
}

function formAvailable(meta: FormMeta, facts: Profile['facts']): boolean {
  for (const need of meta.needs ?? []) {
    if (need === 'coords' && facts.spatial === 0) return false;
    if (need === 'fare' && facts.withFare === 0) return false;
  }
  return true;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rngFor(profile: Profile, preset: PresetId, salt: string): Rng {
  return mulberry32((profile.seed ^ Math.imul(hashStr(`${preset}:${salt}`), 0x9e3779b1)) >>> 0);
}

/**
 * Rank weights: best-ranked item gets 1 + spread, worst gets 1 - spread, linearly spaced and
 * centred on 1. Ties share the same rank band position deterministically by input order.
 */
function rankWeights(indices: readonly number[], score: (i: number) => number, spread: number): Map<number, number> {
  const sorted = [...indices].sort((a, b) => score(b) - score(a) || a - b);
  const n = sorted.length;
  const map = new Map<number, number>();
  sorted.forEach((idx, rank) => {
    const t = n <= 1 ? 0.5 : 1 - rank / (n - 1); // 1 = best, 0 = worst
    map.set(idx, 1 + spread * (2 * t - 1));
  });
  return map;
}

/** Draw k distinct items without replacement, probability proportional to each item's weight. */
function weightedSample(indices: readonly number[], weights: ReadonlyMap<number, number>, k: number, rng: Rng): number[] {
  const pool = [...indices];
  const picked: number[] = [];
  const count = Math.max(0, Math.min(k, pool.length));
  while (picked.length < count && pool.length > 0) {
    let total = 0;
    for (const i of pool) total += Math.max(0, weights.get(i) ?? 1);
    let r = rng() * total;
    let chosen = pool[pool.length - 1];
    for (const i of pool) {
      r -= Math.max(0, weights.get(i) ?? 1);
      if (r <= 0) { chosen = i; break; }
    }
    picked.push(chosen);
    pool.splice(pool.indexOf(chosen), 1);
  }
  return picked;
}

/** Base affinity of a finish for the profile, used only to order/pair finishes, never to pick membership. */
function styleAffinity(profile: Profile, formMeta: FormMeta, styleId: string): number {
  const t = profile.traits;
  const base: Record<string, number> = {
    LUNAR: t.nocturnal * 1.2 + t.evening * 0.25,
    CHLOROPHYLL: t.daytime * 0.8 + t.commuter * 0.8 + t.shorthop * 0.35,
    MOSS: t.hub * 0.8 + t.commuter * 0.5 + t.corridor * 0.4,
    RAIN: t.longhaul * 0.9 + t.multicity * 0.8 + t.marathon * 0.35,
    BONE: t.frugal * 0.6 + t.marathon * 0.3,
    NECTAR: t.weekend * 0.8 + t.splurge * 0.6 + t.evening * 0.3,
    EMBER: t.splurge * 0.9 + t.evening * 0.5,
    PETAL: t.scatter * 0.9 + t.weekend * 0.4 + t.shorthop * 0.25,
    SPORE: t.scatter * 0.7 + t.multicity * 0.6 + t.nocturnal * 0.35,
    IRIS: t.directional * 0.9 + t.nocturnal * 0.35 + t.multicity * 0.3,
    SOLAR: t.dawn * 1 + t.daytime * 0.5,
    GHOST: 0.12 + ((profile.seed >>> 4) % 11) / 110,
  };
  let score = base[styleId] ?? 0;
  // A tiny form affinity keeps splurge-linked forms leaning toward warm finishes in sequencing.
  for (const [trait, weight] of Object.entries(formMeta.tags) as [TraitId, number][]) {
    if (trait === 'splurge') score += t.splurge * weight * 0.15;
  }
  return score;
}

/** Order three finishes for a form: the signature finish leads when drawn, then data affinity. */
function orderFinishTriad(styles: ArtStyle[], profile: Profile, formMeta: FormMeta): ArtStyle[] {
  return [...styles].sort((a, b) => {
    const aSig = a.id === profile.signatureStyle, bSig = b.id === profile.signatureStyle;
    if (aSig !== bSig) return aSig ? -1 : 1;
    const diff = styleAffinity(profile, formMeta, b.id) - styleAffinity(profile, formMeta, a.id);
    return Math.abs(diff) > 1e-9 ? diff : a.id.localeCompare(b.id);
  });
}

/**
 * Bounded data-led draw. Eligibility filters by data needs. Visual and typographic counts use
 * the balanced expectation k*Nt/N randomised between floor and ceil, so the 2 visual + 1
 * typographic mix survives most exports without making typographic forms more common. Inside
 * each role, forms are ranked by trait fit; rank weights lie in [1-spread, 1+spread], so the
 * best matches are more likely but every eligible form keeps a real probability.
 */
function pickForms(preset: PresetId, profile: Profile): { forms: number[]; metas: FormMeta[] } {
  const list = ART_META[preset];
  if (!list || list.length === 0) return { forms: [], metas: [] };
  const metaList = list.map((item) => FORMS[item.id] ?? { role: 'visual' as FormRole, tags: {} });
  const all = list.map((_, i) => i);
  const eligible = all.filter((i) => formAvailable(metaList[i], profile.facts));
  const pool = eligible.length > 0 ? eligible : all;
  const visual = pool.filter((i) => metaList[i].role === 'visual');
  const typo = pool.filter((i) => metaList[i].role === 'typographic');
  const k = Math.min(3, pool.length);
  const rng = rngFor(profile, preset, 'forms');
  let chosen: number[];
  if (pool.length <= k) {
    chosen = [...pool];
  } else {
    const expectedT = (k * typo.length) / pool.length;
    let nT = Math.floor(expectedT);
    const frac = expectedT - nT;
    if (frac > 0 && rng() < frac) nT += 1;
    nT = Math.max(Math.max(0, k - visual.length), Math.min(Math.min(k, typo.length), nT));
    const nV = k - nT;
    const score = (i: number): number => scoreForm(metaList[i], profile);
    const visualPick = weightedSample(visual, rankWeights(visual, score, FORM_WEIGHT_SPREAD), nV, rng);
    const typoPick = weightedSample(typo, rankWeights(typo, score, FORM_WEIGHT_SPREAD), nT, rng);
    chosen = [...visualPick, ...typoPick];
  }
  // Order selected forms by fit: the strongest data match opens the chapter.
  chosen.sort((a, b) => scoreForm(metaList[b], profile) - scoreForm(metaList[a], profile) || a - b);
  return { forms: chosen, metas: chosen.map((i) => metaList[i]) };
}

/**
 * Build the 6-chapter programme for a trip list. Five chapters return 3 forms and 9 works;
 * FIELD LOG has one art type and returns its single form with 3 finishes. Form and finish
 * membership use bounded rank-weighted draws; data fit orders forms and finish triads too.
 */
export function buildProgramme(trips: readonly Trip[]): Programme {
  const profile = buildProfile(trips);
  const chapters = {} as Record<PresetId, ChapterPlan>;
  for (const preset of PRESETS) {
    const { forms, metas } = pickForms(preset, profile);
    const rng = rngFor(profile, preset, 'styles');
    // Every work in the view receives a different finish: a 3-form view shows 9 of the 12
    // finishes, FIELD LOG shows 3 of 12. Finishes are ranked by profile affinity and drawn
    // without replacement with rank weights in [0.85, 1.15], so every finish stays in play while
    // the best matches are more likely to appear.
    const styleScore = (i: number): number => styleAffinity(profile, { role: 'visual', tags: {} }, STYLE_IDS[i]);
    const deck = weightedSample(STYLE_IDS.map((_, i) => i), rankWeights(STYLE_IDS.map((_, i) => i), styleScore, STYLE_WEIGHT_SPREAD), forms.length * 3, rng);
    const picked = deck.map((i) => STYLE_IDS[i]);
    const triads: ArtStyle[][] = [];
    for (let f = 0; f < forms.length; f++) {
      const group = picked.slice(f * 3, f * 3 + 3).map(styleFromId);
      triads.push(orderFinishTriad(group, profile, metas[f] ?? { role: 'visual', tags: {} }));
    }
    const works: AssignedWork[] = [];
    for (let row = 0; row < 3; row++) {
      for (let f = 0; f < forms.length; f++) {
        const style = triads[f][row] ?? triads[f][0] ?? ART_STYLES[0];
        works.push({ artIndex: forms[f], style });
      }
    }
    chapters[preset] = { forms, works };
  }
  return { profile, chapters };
}

const ART_CHAPTERS: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo'];

/**
 * Phase 1M unified "Art" programme: every assigned work from the five art chapters (3 forms x 3
 * styles per chapter = 15 art types / 45 works) merged and shuffled into one random-order reel.
 * FIELD LOG stays its own chapter. Backend chapters and assignment are unchanged.
 */
export function unifiedWorks(programme: Programme, seed: number, available: Partial<Record<PresetId, boolean>>): AssignedWork[] {
  const all: AssignedWork[] = [];
  for (const preset of ART_CHAPTERS) {
    if (available[preset] === false) continue;
    const ch = programme.chapters[preset];
    if (!ch) continue;
    for (const w of ch.works) all.push({ artIndex: w.artIndex, style: w.style, presetId: preset });
  }
  let h = (Math.imul((seed | 0) + 17, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  for (let i = all.length - 1; i > 0; i--) {
    h = (Math.imul(h ^ (h >>> 15), 0x85ebca6b) + 0x7f4a7c15) >>> 0;
    const j = h % (i + 1);
    const t = all[i]; all[i] = all[j]; all[j] = t;
  }
  return all;
}