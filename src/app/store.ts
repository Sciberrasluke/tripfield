/**
 * Pure app state: immutable AppState, actions and reduce(). No DOM, three, audio or storage.
 * Actions include LOADED, RESTORE (shared-link boot: availability-fallback preset, clamped
 * cutoff/camera, sound/led reset), FAILED, SET_TIMEFRAME (active trips re-selected from
 * allTrips), SET_PRESET/CUTOFF/CAMERA/SOUND/LED, sheet actions.
 * Controllers dispatch here; side effects live in actions.ts. Tests: tests/store.test.ts.
 */
import { availability } from '../data/summary';
import { isTimeframeId, selectTimeframe, type TimeframeId } from '../data/timeframe';
import type { LoadErrorKind, Trip } from '../data/types';
import { clampCam, type CamState } from '../render/camera';
import { PRESETS } from '../render/presetCatalog';
import { artIndexForAct0, cameraForArt } from './scene';
import { initialPreset } from '../render/preset';
import type { PresetId } from '../render/types';

/** Own-property preset guard (rejects prototype keys such as 'toString' or '__proto__'). */
function isPresetId(id: unknown): id is PresetId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, id);
}

export type SheetName = 'onboarding' | 'more' | 'about';
export type ErrorKind = LoadErrorKind | 'damaged' | 'webgl' | 'render';

export interface AppState {
  phase: 'boot' | 'parsing' | 'piece' | 'error';
  /** Active trips for the current timeframe: every renderer/readout/audio/export reads this. */
  trips: Trip[];
  /** Every loaded trip, kept so switching timeframe back to 'all' is lossless. */
  allTrips: Trip[];
  timeframe: TimeframeId;
  presetId: PresetId;
  /** View to return to when a timeframe that hid it makes it available again. */
  restorePreset: PresetId | null;
  cutoff: number;
  camera: CamState;
  seed: number;
  sound: boolean;
  led: boolean;
  sheet: SheetName | null;
  errorKind: ErrorKind | null;
}

export type Action =
  | { type: 'PARSING' }
  | { type: 'LOADED'; trips: Trip[] }
  | { type: 'FAILED'; kind: ErrorKind }
  | { type: 'SET_TIMEFRAME'; id: TimeframeId }
  | { type: 'SET_PRESET'; id: PresetId }
  | { type: 'SET_CUTOFF'; ms: number }
  | { type: 'SET_CAMERA'; cam: CamState }
  | { type: 'SET_SOUND'; on: boolean }
  | { type: 'SET_LED'; on: boolean }
  | { type: 'OPEN_SHEET'; name: SheetName }
  | { type: 'CLOSE_SHEET' }
  | { type: 'RESTORE'; trips: Trip[]; presetId: PresetId; camera: CamState; cutoff: number; allTrips?: Trip[]; timeframe?: TimeframeId; restorePreset?: PresetId | null }
  | { type: 'RESET' };

export function createInitialState(seed = 1): AppState {
  return {
    phase: 'boot', trips: [], allTrips: [], timeframe: 'all', presetId: 'roads', restorePreset: null, cutoff: 0, camera: { az: 0, pol: 0, dist: 1 },
    seed, sound: false, led: false, sheet: null, errorKind: null,
  };
}

export function maxT0(trips: Trip[]): number {
  let m = -Infinity;
  for (const t of trips) if (t.t0 > m) m = t.t0;
  return trips.length ? m : 0;
}

export function minT0(trips: Trip[]): number {
  let m = Infinity;
  for (const t of trips) if (t.t0 < m) m = t.t0;
  return trips.length ? m : 0;
}

/** Memoised per trips array (pure: min/max t0 depend only on the array's contents). */
const tripRangeCache = new WeakMap<Trip[], { lo: number; hi: number }>();
function tripRange(trips: Trip[]): { lo: number; hi: number } {
  let range = tripRangeCache.get(trips);
  if (!range) {
    range = { lo: minT0(trips), hi: maxT0(trips) };
    tripRangeCache.set(trips, range);
  }
  return range;
}

/** Default camera for a preset, taken from the scene its builder returns (B.6/B.10). */
export function presetCamera(trips: Trip[], id: PresetId, _cutoff: number, _seed: number): CamState {
  // Frame the art work the controller actually displays at act 0 (the programme's first work,
  // which is not necessarily canonical art index 0). Cameras are fixed per art form, so the
  // default comes straight from the metadata registry and never needs to build scene geometry.
  return cameraForArt(id, artIndexForAct0(trips, id));
}

/** B.6 pure reducer. */
export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'PARSING':
      return { ...state, phase: 'parsing', errorKind: null };
    case 'LOADED': {
      if (action.trips.length === 0) {
        return {
          ...state, phase: 'error', errorKind: 'no-trips', trips: [], allTrips: [], timeframe: 'all', presetId: 'roads', restorePreset: null, cutoff: 0, camera: { az: 0, pol: 0, dist: 1 }, sheet: null,
        };
      }
      const cutoff = maxT0(action.trips);
      const presetId = initialPreset(action.trips);
      return {
        ...state, phase: 'piece', trips: action.trips, allTrips: action.trips, timeframe: 'all', presetId, restorePreset: null, cutoff,
        camera: presetCamera(action.trips, presetId, cutoff, state.seed),
        errorKind: null, sheet: null,
      };
    }
    case 'FAILED':
      return {
        ...state, phase: 'error', errorKind: action.kind, trips: [], allTrips: [], timeframe: 'all', presetId: 'roads', restorePreset: null,
        cutoff: 0, camera: { az: 0, pol: 0, dist: 1 }, sheet: null,
      };
    case 'SET_TIMEFRAME': {
      if (!isTimeframeId(action.id)) return state;
      if (state.allTrips.length === 0) return state;
      if (state.timeframe === action.id) return state;
      const selected = selectTimeframe(state.allTrips, action.id);
      // selectTimeframe never empties a non-empty source; if it ever did, stay on the full set.
      const empty = selected.length === 0;
      const trips: Trip[] = empty ? state.allTrips : (selected as Trip[]);
      const timeframe: TimeframeId = empty ? 'all' : action.id;
      const avail = availability(trips);
      let presetId = state.presetId;
      let restorePreset = state.restorePreset;
      if (avail[state.presetId]) {
        if (restorePreset && avail[restorePreset]) {
          presetId = restorePreset;
          restorePreset = null;
        }
      } else {
        restorePreset = restorePreset ?? state.presetId;
        presetId = initialPreset(trips);
      }
      const cutoff = maxT0(trips);
      return {
        ...state, trips, timeframe, presetId, restorePreset, cutoff,
        camera: presetCamera(trips, presetId, cutoff, state.seed),
      };
    }
    case 'RESTORE': {
      if (action.trips.length === 0) {
        return {
          ...state, phase: 'error', errorKind: 'no-trips', trips: [], allTrips: [], timeframe: 'all', presetId: 'roads', restorePreset: null, cutoff: 0, camera: { az: 0, pol: 0, dist: 1 }, sheet: null,
        };
      }
      const avail = availability(action.trips);
      const presetId = isPresetId(action.presetId) && avail[action.presetId] ? action.presetId : initialPreset(action.trips);
      const { lo, hi } = tripRange(action.trips);
      const cutoff = Number.isFinite(action.cutoff) ? Math.max(lo, Math.min(hi, action.cutoff)) : hi;
      const camera = presetId === action.presetId && action.camera
        ? clampCam(action.camera)
        : presetCamera(action.trips, presetId, cutoff, state.seed);
      const allTrips = action.allTrips && action.allTrips.length >= action.trips.length ? action.allTrips : action.trips;
      const timeframe = isTimeframeId(action.timeframe) ? action.timeframe : 'all';
      const restorePreset = isPresetId(action.restorePreset) ? action.restorePreset : null;
      return {
        ...state, phase: 'piece', trips: action.trips, allTrips, timeframe, presetId, restorePreset, cutoff, camera,
        errorKind: null, sheet: null, sound: false, led: false,
      };
    }
    case 'SET_PRESET': {
      if (!isPresetId(action.id)) return state;
      if (!availability(state.trips)[action.id]) return state;
      return {
        ...state, presetId: action.id, restorePreset: null,
        camera: presetCamera(state.trips, action.id, state.cutoff, state.seed),
      };
    }
    case 'SET_CUTOFF': {
      if (!Number.isFinite(action.ms)) return state;
      if (state.trips.length === 0) return { ...state, cutoff: action.ms };
      // SET_CUTOFF fires every reveal frame: reuse the memoised range instead of rescanning trips.
      const { lo, hi } = tripRange(state.trips);
      return { ...state, cutoff: Math.max(lo, Math.min(hi, action.ms)) };
    }
    case 'SET_CAMERA':
      return { ...state, camera: clampCam(action.cam) };
    case 'SET_SOUND':
      return state.sound === action.on ? state : { ...state, sound: action.on };
    case 'SET_LED':
      return state.led === action.on ? state : { ...state, led: action.on };
    case 'OPEN_SHEET':
      return state.sheet === action.name ? state : { ...state, sheet: action.name };
    case 'CLOSE_SHEET':
      return state.sheet === null ? state : { ...state, sheet: null };
    case 'RESET':
      return createInitialState(state.seed);
    default:
      return state;
  }
}

export interface Store {
  get(): AppState;
  dispatch(action: Action): void;
  subscribe(fn: (state: AppState) => void): () => void;
}

export function createStore(seed = 1): Store {
  let state = createInitialState(seed);
  const listeners = new Set<(s: AppState) => void>();
  return {
    get: () => state,
    dispatch(action) {
      const next = reduce(state, action);
      if (next === state) return;
      state = next;
      for (const fn of [...listeners]) fn(state);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}
