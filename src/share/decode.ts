/**
 * Appendix C v1 decoder: streaming inflate with a 2 MB cap, strict bounds/varint/UTF-8/dictionary
 * checks and trailing-data rejection. Any malformed input throws ShareError (callers turn that
 * into the damaged-link copy) — never hangs. See src/share/url.ts for the fragment wrapper.
 */
import { Inflate } from 'fflate';
import { derive } from '../data/derive';
import type { Trip, TripBase } from '../data/types';
import { MAX_SHARE_PLAIN_BYTES, ShareError } from './types';

const MAX_TRIPS = 20000;
const MAX_STR_BYTES = 200;
/** Small enough that a compression bomb is cut off without allocating far past the cap. */
const INFLATE_CHUNK_BYTES = 4096;

/**
 * Raw DEFLATE inflate with a hard plain-size cap. Input is pushed in chunks and
 * each output piece is counted before being kept, so a bomb stops at the cap.
 */
function inflateLimited(compressed: Uint8Array, maxBytes = MAX_SHARE_PLAIN_BYTES): Uint8Array {
  if (compressed.length === 0) throw new ShareError('Empty share payload');
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflator = new Inflate();
  inflator.ondata = (chunk: Uint8Array) => {
    if (chunk.length === 0) return;
    total += chunk.length;
    if (total > maxBytes) throw new ShareError('Share payload too large');
    chunks.push(chunk);
  };
  try {
    for (let offset = 0; offset < compressed.length; offset += INFLATE_CHUNK_BYTES) {
      const end = Math.min(compressed.length, offset + INFLATE_CHUNK_BYTES);
      inflator.push(compressed.subarray(offset, end), end === compressed.length);
    }
  } catch (err) {
    if (err instanceof ShareError) throw err;
    throw new ShareError('Invalid compressed share payload');
  }
  // fflate 0.8's Inflate keeps unconsumed input in `p` and the bit position in
  // the current byte in `s.p`; that partially consumed byte is not trailing data.
  const internals = inflator as unknown as { p?: Uint8Array; s?: { p?: number } };
  const leftover = internals.p?.length ?? 0;
  const bitOffset = internals.s?.p ?? 0;
  if (leftover > (bitOffset > 0 ? 1 : 0)) throw new ShareError('Trailing bytes in share payload');
  const plain = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    plain.set(chunk, pos);
    pos += chunk.length;
  }
  return plain;
}

class Reader {
  private readonly view: DataView;
  pos = 0;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get remaining(): number {
    return this.data.length - this.pos;
  }

  private need(n: number, what: string): void {
    if (n < 0 || this.remaining < n) throw new ShareError(`Truncated share payload (${what})`);
  }

  u8(): number {
    this.need(1, 'u8');
    return this.view.getUint8(this.pos++);
  }

  u16(): number {
    this.need(2, 'u16');
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32(): number {
    this.need(4, 'u32');
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  i32(): number {
    this.need(4, 'i32');
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  bytes(n: number, what: string): Uint8Array {
    this.need(n, what);
    const out = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  /** Unsigned LEB128 limited to 32 bits, canonical (no overlong) encoding. */
  uvarint(): number {
    let value = 0;
    let multiplier = 1;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      if (i > 0 && b === 0) throw new ShareError('Bad varint');
      if (i === 4 && (b & 0xf0) !== 0) throw new ShareError('Bad varint');
      value += (b & 0x7f) * multiplier;
      if ((b & 0x80) === 0) return value;
      multiplier *= 128;
    }
    throw new ShareError('Bad varint');
  }
}

function readDict(r: Reader, n: number, wide: boolean, label: string): string[] {
  const count = r.u8();
  if (count === 0) return new Array<string>(n).fill('');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const dict: string[] = [];
  for (let i = 0; i < count; i++) {
    const len = r.u8();
    if (len > MAX_STR_BYTES) throw new ShareError(`Invalid ${label} string length`);
    const raw = r.bytes(len, label);
    let text: string;
    try {
      text = decoder.decode(raw);
    } catch {
      throw new ShareError(`Invalid UTF-8 in ${label}`);
    }
    dict.push(text);
  }
  const out = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    const index = wide ? r.u16() : r.u8();
    if (index >= count) throw new ShareError(`Bad ${label} dictionary index`);
    out[i] = dict[index];
  }
  return out;
}

/** Decode an uncompressed Appendix C payload into trips with derived channels. */
export function decodePlainTrips(plain: Uint8Array): Trip[] {
  const r = new Reader(plain);
  const version = r.u8();
  if (version !== 1) throw new ShareError('Unsupported share payload version');
  const n = r.u32();
  if (n < 1 || n > MAX_TRIPS) throw new ShareError('Trip count out of range');

  const secs = new Array<number>(n);
  secs[0] = r.u32();
  for (let i = 1; i < n; i++) {
    const next = secs[i - 1] + r.uvarint();
    if (next > 0xffffffff) throw new ShareError('Timestamp out of range');
    secs[i] = next;
  }

  const t0s = new Array<number>(n);
  const t1s = new Array<number | null>(n);
  for (let i = 0; i < n; i++) t0s[i] = secs[i] * 1000;
  for (let i = 0; i < n; i++) {
    const durationSec = r.u32();
    t1s[i] = durationSec === 0 ? null : t0s[i] + durationSec * 1000;
  }

  const flags = r.bytes(Math.ceil((2 * n) / 8), 'coordinate flags');
  const lat0 = new Array<number | null>(n).fill(null);
  const lng0 = new Array<number | null>(n).fill(null);
  const lat1 = new Array<number | null>(n).fill(null);
  const lng1 = new Array<number | null>(n).fill(null);
  for (let i = 0; i < n; i++) {
    const pickupBit = 2 * i;
    const dropoffBit = pickupBit + 1;
    if ((flags[pickupBit >> 3] & (1 << (pickupBit & 7))) !== 0) {
      lat0[i] = r.i32() / 1e5;
      lng0[i] = r.i32() / 1e5;
    }
    if ((flags[dropoffBit >> 3] & (1 << (dropoffBit & 7))) !== 0) {
      lat1[i] = r.i32() / 1e5;
      lng1[i] = r.i32() / 1e5;
    }
  }

  const km = new Array<number | null>(n);
  for (let i = 0; i < n; i++) {
    const v = r.u32();
    km[i] = v === 0xffffffff ? null : v / 100;
  }
  const fare = new Array<number | null>(n);
  for (let i = 0; i < n; i++) {
    const v = r.u32();
    fare[i] = v === 0xffffffff ? null : v / 100;
  }

  const currency = readDict(r, n, false, 'currency');
  const product = readDict(r, n, true, 'product');
  const status = readDict(r, n, false, 'status');
  if (r.remaining !== 0) throw new ShareError('Trailing bytes in share payload');

  const bases: TripBase[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = status[i];
    bases[i] = {
      t0: t0s[i],
      t1: t1s[i],
      lat0: lat0[i],
      lng0: lng0[i],
      lat1: lat1[i],
      lng1: lng1[i],
      km: km[i],
      fare: fare[i],
      currency: currency[i],
      provider: 'uber',
      product: product[i],
      city: '',
      status: s,
      cancelled: /cancel/i.test(s),
    };
  }
  for (const b of bases) {
    const bad = (v: number | null, lim: number): boolean => v !== null && (!Number.isFinite(v) || Math.abs(v) > lim);
    if (bad(b.lat0, 90) || bad(b.lng0, 180) || bad(b.lat1, 90) || bad(b.lng1, 180)) {
      throw new ShareError('Coordinate out of range');
    }
  }
  return derive(bases);
}

/** Decode a raw-DEFLATE Appendix C share payload. Every failure throws ShareError. */
export function decodeTrips(compressed: Uint8Array): Trip[] {
  try {
    if (!(compressed instanceof Uint8Array)) throw new ShareError('Invalid share payload');
    return decodePlainTrips(inflateLimited(compressed));
  } catch (err) {
    if (err instanceof ShareError) throw err;
    throw new ShareError('Invalid share payload');
  }
}
