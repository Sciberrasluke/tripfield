import { describe, expect, it } from 'vitest';
import { packHdrPqToYuv420p10 } from '../src/render/hdr';
import { patchHdr10Mp4, DEFAULT_HDR10_METADATA } from '../src/render/hdrMp4';

describe('native HDR master packing', () => {
  it('packs top-down 10-bit limited-range I420 and reports peak/average nits', () => {
    const W = 4, H = 4;
    const px = new Float32Array(W * H * 4);
    const set = (x: number, yTop: number, rgb: number, peak: number): void => {
      const i = ((H - 1 - yTop) * W + x) * 4; // source buffer is bottom-up
      px[i] = rgb; px[i + 1] = rgb; px[i + 2] = rgb; px[i + 3] = peak;
    };
    for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) set(x, y, x < 2 ? 0.5 : 0.25, x < 2 ? 0.5 : 1.0);
    const out = packHdrPqToYuv420p10(px, W, H);
    expect(out.yuv.length).toBe(W * H + 2 * (W / 2) * (H / 2));
    // Y plane is top-down: top-left block = 0.5 -> 64 + 0.5*876 = 502; top-right = 283.
    expect(out.yuv[0]).toBe(502);
    expect(out.yuv[2]).toBe(283);
    // Bottom row was never filled: black -> limited-range floor 64, still at the bottom.
    expect(out.yuv[3 * W]).toBe(64);
    // Neutral grays have zero chroma -> 512.
    expect(out.yuv[W * H]).toBe(512);
    expect(out.yuv[W * H + (W / 2) * (H / 2)]).toBe(512);
    expect(out.maxNits).toBeCloseTo(1000, 3);
    expect(out.avgNits).toBeCloseTo(375, 3);
  });

  it('ignores non-finite values and out-of-range peaks, and reuses a provided buffer', () => {
    const W = 2, H = 2;
    const px = new Float32Array(W * H * 4);
    px[0] = 0.25; px[1] = 0.25; px[2] = 0.25; px[3] = Number.POSITIVE_INFINITY;
    px[4] = 0.5; px[5] = Number.NaN; px[6] = 0.5; px[7] = 2.0;
    px[8] = Number.NEGATIVE_INFINITY; px[9] = 0.5; px[10] = 0.5; px[11] = -1;
    const buf = new Uint16Array(W * H + 2);
    const out = packHdrPqToYuv420p10(px, W, H, buf);
    expect(out.yuv).toBe(buf);
    expect(Number.isFinite(out.maxNits)).toBe(true);
    expect(out.maxNits).toBeLessThanOrEqual(1000);
    expect(Array.from(out.yuv).every((v) => Number.isInteger(v) && v >= 64 && v <= 960)).toBe(true);
  });

  it('uses the BT.2020 Cr denominator 1.4746 for coloured pixels', () => {
    const W = 2, H = 2;
    const px = new Float32Array(W * H * 4);
    for (let i = 0; i < W * H; i++) { px[i * 4] = 0.5; px[i * 4 + 1] = 0; px[i * 4 + 2] = 0; px[i * 4 + 3] = 0.5; }
    const out = packHdrPqToYuv420p10(px, W, H);
    const Y = 0.2627 * 0.5;
    const Cr = (0.5 - Y) / 1.4746;
    expect(out.yuv[0]).toBe((64 + Y * 876 + 0.5) | 0);
    expect(out.yuv[W * H]).toBe((512 + (-Y / 1.8814) * 896 + 0.5) | 0);
    expect(out.yuv[W * H + 1]).toBe((512 + Cr * 896 + 0.5) | 0);
  });

  it('rejects odd dimensions instead of mis-packing', () => {
    expect(() => packHdrPqToYuv420p10(new Float32Array(3 * 4 * 4), 3, 4)).toThrow(/even/);
    expect(() => packHdrPqToYuv420p10(new Float32Array(4 * 3 * 4), 4, 3)).toThrow(/even/);
    expect(() => packHdrPqToYuv420p10(new Float32Array(4), 1, 1)).toThrow(/even/);
  });
});

/** Tiny box builder for the patcher test. */
function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const len = 8 + payload.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  new DataView(out.buffer).setUint32(0, len);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let p = 8;
  for (const part of payload) { out.set(part, p); p += part.length; }
  return out;
}
function u32(n: number): Uint8Array { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; }
function zeros(n: number): Uint8Array { return new Uint8Array(n); }
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  return out;
}

function syntheticMp4(layout: 'moov-first' | 'moov-last' = 'moov-first'): { buffer: ArrayBuffer; oldOffset: number } {
  // ftyp + moov(trak/mdia/minf/stbl/stsd/hvc1[hvcC] + stco[1 entry]) + mdat
  const ftyp = box('ftyp', new TextEncoder().encode('isom'), u32(0), new TextEncoder().encode('isom'));
  const hvcC = box('hvcC', zeros(8));
  const hvc1 = box('hvc1', zeros(78), hvcC);
  const stsd = box('stsd', u32(0), u32(1), hvc1); // fullbox version/flags + entry_count
  // stco fullbox (version/flags = 0), entry_count = 1, placeholder offset filled below.
  const stcoLen = 8 + 4 + 4 + 4;
  const stco = new Uint8Array(stcoLen);
  new DataView(stco.buffer).setUint32(0, stcoLen);
  stco.set(new TextEncoder().encode('stco'), 4);
  new DataView(stco.buffer).setUint32(12, 1); // entry_count at offset 12
  const stbl = box('stbl', stsd, stco);
  const minf = box('minf', stbl);
  const mdia = box('mdia', minf);
  const trak = box('trak', mdia);
  const moov = box('moov', trak);
  const mdat = box('mdat', zeros(16));
  const ftypLen = ftyp.length;
  const moovLen = moov.length;
  const oldOffset = layout === 'moov-first' ? ftypLen + moovLen + 8 : ftypLen + 8;
  const raw = layout === 'moov-first' ? concat(ftyp, moov, mdat) : concat(ftyp, mdat, moov);
  // Locate the single stco payload by its ascii marker.
  let at = -1;
  for (let i = 0; i + 4 <= raw.length; i++) {
    if (raw[i] === 0x73 && raw[i + 1] === 0x74 && raw[i + 2] === 0x63 && raw[i + 3] === 0x6f) { at = i; break; }
  }
  expect(at).toBeGreaterThan(0);
  new DataView(raw.buffer).setUint32(at + 12, oldOffset);
  const ab = new ArrayBuffer(raw.byteLength);
  new Uint8Array(ab).set(raw);
  return { buffer: ab, oldOffset };
}

describe('HDR10 MP4 metadata patcher', () => {
  it('injects colr/mdcv/clli in correct order, fixes ancestor sizes and shifts chunk offsets', () => {
    const { buffer, oldOffset } = syntheticMp4();
    const patched = patchHdr10Mp4(buffer, { maxCll: 900, maxFall: 42 });
    expect(patched.byteLength).toBeGreaterThan(buffer.byteLength);
    const delta = patched.byteLength - buffer.byteLength;
    const view = new DataView(patched);
    const bytes = new Uint8Array(patched);
    const find = (tag: string): number => {
      for (let i = 0; i + 4 <= bytes.length; i++) {
        if (bytes[i] === tag.charCodeAt(0) && bytes[i + 1] === tag.charCodeAt(1) && bytes[i + 2] === tag.charCodeAt(2) && bytes[i + 3] === tag.charCodeAt(3)) return i;
      }
      return -1;
    };
    const colr = find('colr');
    expect(colr).toBeGreaterThan(0);
    expect(String.fromCharCode(...bytes.subarray(colr + 4, colr + 8))).toBe('nclx');
    expect(view.getUint16(colr + 8)).toBe(9); // BT.2020 primaries
    expect(view.getUint16(colr + 10)).toBe(16); // PQ
    expect(view.getUint16(colr + 12)).toBe(9); // BT.2020 nc
    expect(view.getUint8(colr + 14) & 0x80).toBe(0); // limited range

    const mdcv = find('mdcv');
    expect(mdcv).toBeGreaterThan(0);
    const base = mdcv + 4;
    // Interleaved pairs in G, B, R order.
    expect(view.getUint16(base + 0)).toBe(8500);
    expect(view.getUint16(base + 2)).toBe(39850);
    expect(view.getUint16(base + 4)).toBe(6550);
    expect(view.getUint16(base + 6)).toBe(2300);
    expect(view.getUint16(base + 8)).toBe(35400);
    expect(view.getUint16(base + 10)).toBe(14600);
    expect(view.getUint16(base + 12)).toBe(15635);
    expect(view.getUint16(base + 14)).toBe(16450);
    expect(view.getUint32(base + 16)).toBe(10000000);
    expect(view.getUint32(base + 20)).toBe(1);

    const clli = find('clli');
    expect(clli).toBeGreaterThan(0);
    expect(view.getUint16(clli + 4)).toBe(900);
    expect(view.getUint16(clli + 6)).toBe(42);

    // stco offset must have moved by the inserted byte delta (moov precedes mdat).
    const stco = find('stco');
    expect(view.getUint32(stco + 12)).toBe(oldOffset + delta);
    // mdat is still at the end and its size field is intact.
    const mdat = find('mdat');
    expect(mdat).toBeGreaterThan(0);
    expect(view.getUint32(mdat - 4)).toBe(24);

    // Idempotent: a second call finds the boxes already present and returns the same buffer.
    const again = patchHdr10Mp4(patched, { maxCll: 900, maxFall: 42 });
    expect(again).toBe(patched);
    expect(DEFAULT_HDR10_METADATA.transfer).toBe(16);
  });

  it('patches a moov-last file without shifting chunk offsets and keeps mdat intact', () => {
    const { buffer, oldOffset } = syntheticMp4('moov-last');
    const patched = patchHdr10Mp4(buffer, { maxCll: 800, maxFall: 30 });
    const view = new DataView(patched);
    const bytes = new Uint8Array(patched);
    const find = (tag: string): number => {
      for (let i = 0; i + 4 <= bytes.length; i++) {
        if (bytes[i] === tag.charCodeAt(0) && bytes[i + 1] === tag.charCodeAt(1) && bytes[i + 2] === tag.charCodeAt(2) && bytes[i + 3] === tag.charCodeAt(3)) return i;
      }
      return -1;
    };
    expect(find('mdcv')).toBeGreaterThan(0);
    expect(view.getUint32(find('stco') + 12)).toBe(oldOffset);
    expect(String.fromCharCode(...bytes.subarray(4, 8))).toBe('ftyp'); // ftyp still first
  });
});

