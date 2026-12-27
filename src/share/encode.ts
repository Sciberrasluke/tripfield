/**
 * Appendix C v1 share payload encoder + base64url helpers. Format is a contract (ADR 0003,
 * plan Appendix C): byte layout, coordinate flags, UTF-8 truncation, dictionaries, constants.
 * Any format change must bump `v`, update decode/url/docs/tests and add an ADR.
 */
import { deflateSync } from 'fflate';
import type { Trip } from '../data/types';
import { ShareError } from './types';

const MAX_STR_BYTES = 200;

/** UTF-8 byte length of one code point (lone surrogates encode as U+FFFD = 3 bytes). */
function utf8Len(cp: number): number {
  return cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
}

/**
 * Truncate a string to at most `max` UTF-8 bytes without splitting a character. Linear in code
 * points (counts byte lengths, slices once) instead of re-encoding growing prefixes.
 */
export function truncateUtf8(s: string, max = MAX_STR_BYTES): string {
  let bytes = 0;
  let end = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    const b = utf8Len(cp);
    if (bytes + b > max) break;
    bytes += b;
    end += ch.length;
  }
  return end >= s.length ? s : s.slice(0, end);
}

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array {
  if (typeof text !== 'string' || text.length === 0 || !/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) {
    throw new ShareError('Invalid base64url');
  }
  let b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  let bin: string;
  try { bin = atob(b64); } catch { throw new ShareError('Invalid base64url'); }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pushU32(out: number[], v: number): void {
  out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
}

function pushI32(out: number[], v: number): void {
  const n = v < 0 ? v + 0x100000000 : v;
  pushU32(out, n);
}

function pushUvarint(out: number[], v: number): void {
  let n = v;
  while (n >= 128) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  out.push(n);
}

function writeDict(out: number[], values: readonly string[], wide: boolean, encoder: TextEncoder): void {
  const cache = new Map<string, string>();
  const truncated = values.map((v) => {
    const raw = v ?? '';
    let s = cache.get(raw);
    if (s === undefined) {
      s = truncateUtf8(raw);
      cache.set(raw, s);
    }
    return s;
  });
  const hasAny = truncated.some((v) => v !== '');
  if (!hasAny) { out.push(0); return; }
  const map = new Map<string, number>();
  const uniq: string[] = [];
  for (const s of truncated) {
    if (!map.has(s)) {
      if (uniq.length >= 255) throw new ShareError('Too many distinct strings');
      map.set(s, uniq.length);
      uniq.push(s);
    }
  }
  out.push(uniq.length);
  for (const s of uniq) {
    const b = encoder.encode(s);
    out.push(b.length);
    for (const x of b) out.push(x);
  }
  for (const s of truncated) {
    const idx = map.get(s) as number;
    if (wide) { out.push(idx & 255, (idx >>> 8) & 255); }
    else out.push(idx);
  }
}

/**
 * Appendix C plain payload (version 1, little-endian integers, uvarint t0 deltas).
 * Trips are sorted by t0; pickup/drop-off coordinate pairs have independent flags so
 * a pickup-only export keeps its pickup coordinates.
 */
export function encodePlainTrips(trips: readonly Trip[]): Uint8Array {
  const n = trips.length;
  if (n < 1 || n > 20000) throw new ShareError('Trip count out of range');
  const sorted = trips.map((t, i) => ({ t, i })).sort((a, b) => a.t.t0 - b.t.t0 || a.i - b.i).map((x) => x.t);
  const out: number[] = [];
  const enc = new TextEncoder();

  out.push(1);
  pushU32(out, n);

  let prevSec = 0;
  const secs: number[] = [];
  for (let i = 0; i < n; i++) {
    const sec = Math.round(sorted[i].t0 / 1000);
    if (!Number.isFinite(sec) || sec < 0 || sec > 0xFFFFFFFF) throw new ShareError('Timestamp out of range');
    if (i > 0 && sec < prevSec) throw new ShareError('Trips could not be sorted');
    secs.push(sec);
  }
  pushU32(out, secs[0]);
  for (let i = 1; i < n; i++) pushUvarint(out, secs[i] - secs[i - 1]);

  for (let i = 0; i < n; i++) {
    const t = sorted[i];
    const dur = t.t1 === null || !Number.isFinite(t.t1) ? 0 : Math.max(0, Math.min(0xFFFFFFFE, Math.round((t.t1 - t.t0) / 1000)));
    pushU32(out, dur);
  }

  const hasPair = (lat: number | null, lng: number | null): boolean =>
    lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);
  const flags = new Uint8Array(Math.ceil((2 * n) / 8));
  for (let i = 0; i < n; i++) {
    const t = sorted[i];
    if (hasPair(t.lat0, t.lng0)) flags[Math.floor((2 * i) / 8)] |= 1 << ((2 * i) % 8);
    if (hasPair(t.lat1, t.lng1)) flags[Math.floor((2 * i + 1) / 8)] |= 1 << ((2 * i + 1) % 8);
  }
  for (const b of flags) out.push(b);

  for (let i = 0; i < n; i++) {
    const t = sorted[i];
    if (hasPair(t.lat0, t.lng0)) {
      pushI32(out, Math.round(t.lat0! * 1e5));
      pushI32(out, Math.round(t.lng0! * 1e5));
    }
    if (hasPair(t.lat1, t.lng1)) {
      pushI32(out, Math.round(t.lat1! * 1e5));
      pushI32(out, Math.round(t.lng1! * 1e5));
    }
  }

  for (let i = 0; i < n; i++) {
    const km = sorted[i].km;
    pushU32(out, km !== null && Number.isFinite(km) && km >= 0 ? Math.min(0xFFFFFFFE, Math.round(km * 100)) : 0xFFFFFFFF);
  }
  for (let i = 0; i < n; i++) {
    const fare = sorted[i].fare;
    pushU32(out, fare !== null && Number.isFinite(fare) && fare >= 0 ? Math.min(0xFFFFFFFE, Math.round(fare * 100)) : 0xFFFFFFFF);
  }

  writeDict(out, sorted.map((t) => t.currency), false, enc);
  writeDict(out, sorted.map((t) => t.product), true, enc);
  writeDict(out, sorted.map((t) => t.status), false, enc);
  return new Uint8Array(out);
}

/**
 * Deflate-raw compressed trip payload used by the share link's `d=` parameter.
 * Level 3 keeps the same DEFLATE stream format as level 9 but is ~3x faster at 20k trips
 * (share links are capped at 48k chars, so the ~1% size difference is not worth 250 ms stalls).
 */
export function encodeTrips(trips: readonly Trip[]): Uint8Array {
  return deflateSync(encodePlainTrips(trips), { level: 3 });
}
