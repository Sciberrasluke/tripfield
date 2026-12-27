/**
 * Share fragment codec: `#v=1&p=<preset>&s=<seed>&c=<az,pol,dist>[&t=<sec>]&d=<base64url>`.
 * encodeHash returns null when the state cannot be encoded or base+hash > 48,000 chars;
 * decodeHash never throws (null -> damaged-link boot). Camera ranges mirror clampCam; cutoff
 * seconds round down so a share never reveals a ride the sender had not reached. See ADR 0003.
 */
import type { CamState } from '../render/camera';
import type { PresetId } from '../render/types';
import { decodeTrips } from './decode';
import { encodeTrips, fromBase64Url, toBase64Url } from './encode';
import type { SharedState } from './types';

const MAX_URL_CHARS = 48000;
const MAX_SEED = 0xffffffff;
const MAX_TRIPS = 20000;
const PRESET_IDS: ReadonlySet<string> = new Set(['roads', 'city', 'compass', 'clock', 'odo', 'receipt']);
const PARAM_KEYS: ReadonlySet<string> = new Set(['v', 'p', 's', 'c', 't', 'd']);

// Wide enough for legitimate camera states plus rounding; absurd values are rejected.
// Same ranges as clampCam (render/camera.ts): share links only carry states the renderer can restore.
const CAM_AZ_MIN = 0;
const CAM_AZ_MAX = 360;
const CAM_POL_MIN = 0;
const CAM_POL_MAX = 85;
const CAM_DIST_MIN = 0.35;
const CAM_DIST_MAX = 4;

function resolveBase(base?: string): string {
  if (typeof base === 'string') return base;
  try {
    if (typeof location !== 'undefined' && typeof location.origin === 'string' && typeof location.pathname === 'string') {
      return location.origin + location.pathname;
    }
  } catch {
    /* location can be unavailable or throw in restricted frames */
  }
  return 'http://localhost/';
}

function round2(v: number): number {
  if (!Number.isFinite(v)) return NaN;
  const r = Math.round(v * 100) / 100;
  return r === 0 ? 0 : r;
}

function cameraInRange(az: number, pol: number, dist: number): boolean {
  return Number.isFinite(az) && az >= CAM_AZ_MIN && az <= CAM_AZ_MAX
    && Number.isFinite(pol) && pol >= CAM_POL_MIN && pol <= CAM_POL_MAX
    && Number.isFinite(dist) && dist >= CAM_DIST_MIN && dist <= CAM_DIST_MAX;
}

function parseCamera(raw: string): CamState | null {
  const parts = raw.split(',');
  if (parts.length !== 3) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^-?(?:\d+|\d+\.\d+|\.\d+)$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isFinite(n)) return null;
    nums.push(n === 0 ? 0 : n);
  }
  if (!cameraInRange(nums[0], nums[1], nums[2])) return null;
  return { az: nums[0], pol: nums[1], dist: nums[2] };
}

function parseUint(text: string, max: number): number | null {
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < 0 || n > max) return null;
  return n;
}

/**
 * Build the Appendix C fragment (`#v=1&p=…&s=…&c=…[&t=…]&d=…`).
 * Returns null when the state cannot be encoded or `base + hash` exceeds 48000 chars.
 */
export function encodeHash(state: SharedState, base?: string): string | null {
  try {
    if (!state || !Array.isArray(state.trips) || state.trips.length === 0 || state.trips.length > MAX_TRIPS) return null;
    if (!PRESET_IDS.has(state.presetId)) return null;
    if (!Number.isInteger(state.seed) || state.seed < 0 || state.seed > MAX_SEED) return null;
    if (!Number.isFinite(state.cutoff)) return null;
    const cam = state.camera;
    if (!cam || typeof cam !== 'object') return null;
    const az = round2(cam.az);
    const pol = round2(cam.pol);
    const dist = round2(cam.dist);
    if (!cameraInRange(az, pol, dist)) return null;

    // A share never reveals a ride the sender had not reached: only trips up to the cutoff are
    // encoded in the fragment. The cutoff is clamped to the visible max, so editing `t` cannot
    // resurrect hidden trips.
    let maxAll = -Infinity;
    for (const trip of state.trips) if (trip.t0 > maxAll) maxAll = trip.t0;
    if (!Number.isFinite(maxAll)) return null;
    const visibleTrips = state.trips.filter((trip) => trip.t0 <= state.cutoff);
    if (visibleTrips.length === 0) return null;
    let maxT0 = -Infinity;
    for (const trip of visibleTrips) if (trip.t0 > maxT0) maxT0 = trip.t0;
    if (!Number.isFinite(maxT0)) return null;

    let payload: Uint8Array;
    try {
      payload = encodeTrips(visibleTrips);
    } catch {
      return null;
    }

    const parts = [
      'v=1',
      `p=${state.presetId}`,
      `s=${state.seed}`,
      `c=${az.toFixed(2)},${pol.toFixed(2)},${dist.toFixed(2)}`,
    ];
    if (state.cutoff < maxAll) {
      const sec = Math.floor(state.cutoff / 1000);
      if (!Number.isFinite(sec) || sec < 0) return null;
      parts.push(`t=${sec === 0 ? 0 : sec}`);
    }
    parts.push(`d=${toBase64Url(payload)}`);
    const hash = `#${parts.join('&')}`;
    if (resolveBase(base).length + hash.length > MAX_URL_CHARS) return null;
    return hash;
  } catch {
    return null;
  }
}

/** Parse a share fragment into state; returns null (never throws) on any malformed input. */
export function decodeHash(hash: string): SharedState | null {
  try {
    if (typeof hash !== 'string' || hash.length === 0 || hash.length > MAX_URL_CHARS) return null;
    const raw = hash.startsWith('#') ? hash.slice(1) : hash;
    if (raw.length === 0) return null;
    const params = new Map<string, string>();
    for (const part of raw.split('&')) {
      const eq = part.indexOf('=');
      if (eq <= 0) return null;
      const key = part.slice(0, eq);
      if (!PARAM_KEYS.has(key) || params.has(key)) return null;
      params.set(key, part.slice(eq + 1));
    }
    if (params.size < 5 || params.size > 6) return null;

    const v = params.get('v');
    const p = params.get('p');
    const s = params.get('s');
    const c = params.get('c');
    const d = params.get('d');
    if (v === undefined || p === undefined || s === undefined || c === undefined || d === undefined) return null;
    if (v !== '1') return null;
    if (!PRESET_IDS.has(p)) return null;
    const seed = parseUint(s, MAX_SEED);
    if (seed === null) return null;
    const camera = parseCamera(c);
    if (!camera) return null;

    let t: number | null = null;
    if (params.has('t')) {
      const parsed = parseUint(params.get('t') as string, Number.MAX_SAFE_INTEGER);
      if (parsed === null) return null;
      t = parsed;
    }

    if (d.length === 0 || d.length > MAX_URL_CHARS) return null;
    let trips;
    try {
      trips = decodeTrips(fromBase64Url(d));
    } catch {
      return null;
    }
    if (trips.length < 1 || trips.length > MAX_TRIPS) return null;

    let minT0 = Infinity;
    let maxT0 = -Infinity;
    for (const trip of trips) {
      if (trip.t0 < minT0) minT0 = trip.t0;
      if (trip.t0 > maxT0) maxT0 = trip.t0;
    }
    if (!Number.isFinite(minT0) || !Number.isFinite(maxT0)) return null;
    const cutoff = t === null ? maxT0 : Math.min(maxT0, Math.max(minT0, t * 1000));
    return { trips, presetId: p as PresetId, seed, camera, cutoff };
  } catch {
    return null;
  }
}
