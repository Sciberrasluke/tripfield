/**
 * Pure scene/camera helpers extracted from the actions controller (M5.0): sceneFor, cameraOf,
 * parallaxModeFor, depthFor, crossesTrip, plus the shared programme lookups and story/reveal
 * decision helpers (artIndexForAct0, storySegmentsFor, aggregateRevealDue). No DOM/three
 * imports; unit-tested in tests/scene.test.ts and tests/state-audit.test.ts.
 */
import type { Trip } from '../data/types';
import type { CamState } from '../render/camera';
import { artMetaAt, artMetaCount } from '../render/artRegistry';
import { buildArtSceneNow } from '../render/artRuntime';
import { actRef, styleForAct, styleIndexOf, type ArtStyle, type AssignedWork } from '../render/cycle';
import { buildProgramme, type Programme } from '../render/programme';
import type { PresetId, PresetScene, Vec3 } from '../render/types';

/**
 * Complete scenes retained per trips array. The cache exists so the store's default-camera build
 * (presetCamera) is reused by the controller's first scene build, not to retain every scene the
 * cycle has ever shown; keep it small so aggregate reveal rebuilds do not pile up geometry.
 */
const SCENE_CACHE_MAX = 6;

/** Scene construction + camera default for a preset (one source of truth for actions/store). */
const sceneCache = new WeakMap<object[], Map<string, PresetScene>>();

/** True when two cache keys describe the same (preset, art index, seed) and differ only by cutoff. */
function sameSceneSlot(key: string, presetId: PresetId, artIndex: number, seed: number): boolean {
  const parts = key.split('|');
  return parts.length === 4
    && parts[0] === presetId
    && parts[1] === String(artIndex)
    && parts[3] === String(seed);
}

export function sceneFor(presetId: PresetId, trips: readonly Trip[], cutoff: number, seed: number, artIndex = 0): PresetScene {
  const keyRoot = trips as unknown as object[];
  let cache = sceneCache.get(keyRoot);
  if (!cache) { cache = new Map(); sceneCache.set(keyRoot, cache); }
  const key = `${presetId}|${artIndex}|${cutoff}|${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const scene = buildArtSceneNow(presetId, artIndex, trips as Trip[], cutoff, seed);
  // The store computes the default camera via sceneFor and the controller immediately builds the
  // same scene; caching returns that exact object instead of running the builder twice.
  // A scene for the same (preset, art, seed) differs only by its cutoff, and aggregate presets
  // get a new cutoff on every reveal step: drop the superseded cutoff entry so old reveal scenes
  // are not retained while the current one stays available for the controller.
  for (const existing of cache.keys()) {
    if (existing !== key && sameSceneSlot(existing, presetId, artIndex, seed)) cache.delete(existing);
  }
  cache.set(key, scene);
  while (cache.size > SCENE_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return scene;
}

/** Personalised programme per trips array (deterministic; memoised so store + controller share one). */
const programmeCache = new WeakMap<object[], Programme>();
export function programmeForTrips(trips: readonly Trip[]): Programme {
  const keyRoot = trips as unknown as object[];
  let programme = programmeCache.get(keyRoot);
  if (!programme) {
    programme = buildProgramme(trips);
    programmeCache.set(keyRoot, programme);
  }
  return programme;
}

/**
 * Art index the controller displays for act 0 of a preset: the programme's first work (which is
 * not necessarily canonical art index 0), or 0 when there are no programme works. The store's
 * presetCamera must use this so the default camera frames the work that is actually displayed.
 */
export function artIndexForAct0(trips: readonly Trip[], presetId: PresetId): number {
  if (trips.length === 0) return 0;
  const works = programmeForTrips(trips).chapters[presetId]?.works;
  // actRef(0, n, seed, works) is works[0]; keep the same lookup the controller's refFor uses.
  return works && works.length > 0 ? works[0].artIndex : 0;
}

export interface StoryCycleView {
  /** Act the cycle clock counts (still the outgoing act during the 1.2 s pre-boundary dissolve). */
  clockAct: number;
  /** Incoming act whose scene/style are already on screen during the dissolve, else -1. */
  incomingAct: number;
  /** Art type index currently on screen. */
  sceneArtIndex: number;
  /** Style currently on screen. */
  style: ArtStyle;
}

export interface StorySegmentPlan {
  artIndex: number;
  style: ArtStyle;
  styleIndex: number;
}

/**
 * Three story acts starting from what the visitor is looking at. During the 1.2 s pre-boundary
 * dissolve enterIncomingAct() has already put the incoming work's art and style on screen while
 * the cycle clock (cycleAct) still names the outgoing act, so segment 0 must come from the
 * on-screen art/style and the remaining acts continue from that on-screen act — never from the
 * outgoing work, which would export the wrong geometry for the first clip.
 */
export function storySegmentsFor(
  presetId: PresetId,
  seed: number,
  works: readonly AssignedWork[] | undefined,
  view: StoryCycleView,
): StorySegmentPlan[] {
  // incomingAct wins wherever it is valid: at the cycle wrap it is 0 while clockAct is the last
  // act, so max() would replay the incoming act as segment 1 instead of advancing to act 1.
  const shownAct = view.incomingAct >= 0 ? view.incomingAct : view.clockAct;
  if (works && works.length >= 3) {
    const segs: StorySegmentPlan[] = [{
      artIndex: view.sceneArtIndex, style: { ...view.style }, styleIndex: styleIndexOf(view.style),
    }];
    for (let k = 1; k < 3; k++) {
      const ref = actRef(shownAct + k, works.length, seed, works);
      segs.push({ artIndex: ref.artTypeIndex, style: ref.style, styleIndex: ref.styleIndex });
    }
    return segs;
  }
  const count = Math.max(1, artMetaCount(presetId));
  const keyOf = (st: ArtStyle): string => `${st.accent}|${st.ink}|${st.glyph}`;
  const segs: StorySegmentPlan[] = [{
    artIndex: view.sceneArtIndex, style: { ...view.style }, styleIndex: view.style.phase,
  }];
  const usedTypes = new Set<number>([view.sceneArtIndex]);
  const usedStyles = new Set<string>([keyOf(view.style)]);
  for (let k = 1; k < 3; k++) {
    const act = shownAct + k;
    let ai = actRef(act, count, seed).artTypeIndex;
    if (usedTypes.has(ai)) {
      for (let d = 1; d <= count; d++) {
        const cand = (ai + d) % count;
        if (!usedTypes.has(cand)) { ai = cand; break; }
      }
    }
    usedTypes.add(ai);
    let st = styleForAct(act, seed);
    for (let g = 0; g < 12 && usedStyles.has(keyOf(st)); g++) st = styleForAct(act + (g + 1) * 13, seed);
    usedStyles.add(keyOf(st));
    segs.push({ artIndex: ai, style: st, styleIndex: st.phase });
  }
  return segs;
}

/** Reveal step for aggregate presets (CITY, CLOCK): rebuild every 25% of the revealed span. */
export const AGGREGATE_REVEAL_STEP = 0.25;

/**
 * True when an aggregate preset should rebuild its cutoff-shaped geometry for the first-act
 * reveal cutoff. Full history always rebuilds; otherwise the cutoff must have moved at least
 * AGGREGATE_REVEAL_STEP of the span since the last build. The ~9 s act-0 reveal therefore
 * rebuilds ~4 times instead of ~10 while the shader cutoff and reveal animation stay smooth.
 */
export function aggregateRevealDue(
  cutoff: number,
  builtCutoff: number | null,
  tMax: number,
  span: number,
): boolean {
  if (builtCutoff === null) return true;
  if (cutoff >= tMax - 0.5) return true;
  const width = Number.isFinite(span) ? Math.max(1, span) : 1;
  return Math.abs(cutoff - builtCutoff) >= width * AGGREGATE_REVEAL_STEP;
}

export function cameraOf(scene: PresetScene): CamState {
  return { az: scene.camera.azimuthDeg, pol: scene.camera.polarDeg, dist: scene.camera.distanceMul };
}

/** Default camera for one art form straight from the metadata registry (no geometry build). */
export function cameraForArt(presetId: PresetId, artIndex: number): CamState {
  const c = artMetaAt(presetId, artIndex).camera;
  return { az: c.azimuthDeg, pol: c.polarDeg, dist: c.distanceMul };
}

export function parallaxModeFor(id: PresetId): 'roads' | 'city' | null {
  return id === 'roads' ? 'roads' : id === 'city' ? 'city' : null;
}

export function depthFor(id: PresetId, v: Vec3): number {
  if (id === 'roads') return Math.max(-1, Math.min(1, v[1] / 0.42));
  if (id === 'city') return Math.max(-1, Math.min(1, v[1] / 0.62));
  return 0;
}

/** True when the cutoff crossed at least one trip's t0 in the interval (a, b]. */
export function crossesTrip(trips: readonly Trip[], a: number, b: number): boolean {
  if (a === b) return false;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (const t of trips) if (t.t0 > lo && t.t0 <= hi) return true;
  return false;
}
