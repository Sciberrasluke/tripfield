/**
 * hdrMp4.ts: self-contained HDR10 signalling patcher for MP4 files.
 *
 * `patchHdr10Mp4(buffer, metadata)` takes a finished (non-fragmented) MP4 whose video track uses a
 * `hvc1` (or `hev1`/configurable) sample entry — e.g. the output of WebCodecs HEVC Main10 +
 * mp4-muxer — and injects the three HDR10 boxes into that video sample entry:
 *
 *   colr  (nclx: primaries 9 = BT.2020, transfer 16 = PQ / SMPTE ST 2084, matrix 9 = BT.2020 nc,
 *          limited range)
 *   mdcv  (SMPTE ST 2086 mastering display colour volume: interleaved pairs in G,B,R order, 1/50000, 1/10000 nit)
 *   clli  (Content Light Level: maxCLL, maxFALL in nits)
 *
 * Any pre-existing colr/mdcv/clli boxes in that sample entry are replaced (no duplicates).
 *
 * The patcher does not assume the file layout. It parses the box tree, splices the new sample
 * entry in place and then:
 *   - fixes the size of every ancestor box (stsd, stbl, minf, mdia, trak, moov; 32- or 64-bit),
 *   - fixes the stsd entry size,
 *   - shifts every stco/co64 chunk offset that points past the insertion point by the byte delta,
 *     so a moov-first (fastStart) file keeps playing: mdat moved forward by the inserted bytes.
 * For a moov-last file every chunk offset is before the insertion point, so nothing is shifted.
 *
 * Pure TypeScript / plain JS, no imports, no DOM, no Node APIs. Works on ArrayBuffer; the input
 * buffer is never mutated (a new ArrayBuffer is returned).
 */

export interface Hdr10Metadata {
  /** colr/nclx colour_primaries. 9 = BT.2020. */
  primaries: number;
  /** colr/nclx transfer_characteristics. 16 = PQ (SMPTE ST 2084). */
  transfer: number;
  /** colr/nclx matrix_coefficients. 9 = BT.2020 non-constant luminance. */
  matrix: number;
  /** colr/nclx full_range_flag. false = limited (narrow) range. */
  fullRange: boolean;
  /** Mastering display primaries x in 1/50000 units, order [R, G, B]. */
  displayPrimariesX: [number, number, number];
  /** Mastering display primaries y in 1/50000 units, order [R, G, B]. */
  displayPrimariesY: [number, number, number];
  whitePointX: number;
  whitePointY: number;
  /** Peak mastering luminance in 1/10000 nit (10000000 = 1000 nits). */
  maxDisplayMasteringLuminance: number;
  /** Minimum mastering luminance in 1/10000 nit (1 = 0.0001 nits). */
  minDisplayMasteringLuminance: number;
  /** Content light level maxCLL in nits. */
  maxCll: number;
  /** Content light level maxFALL in nits. */
  maxFall: number;
  /** Sample entry fourccs that are patched. Default ['hvc1', 'hev1']. */
  sampleEntryTypes: string[];
}

export type Hdr10MetadataInput = Partial<Hdr10Metadata>;

/** BT.2020 / PQ / limited, 1000-nit mastering display, 1000/60 content light level. */
export const DEFAULT_HDR10_METADATA: Hdr10Metadata = {
  primaries: 9,
  transfer: 16,
  matrix: 9,
  fullRange: false,
  displayPrimariesX: [35400, 8500, 6550],
  displayPrimariesY: [14600, 39850, 2300],
  whitePointX: 15635,
  whitePointY: 16450,
  maxDisplayMasteringLuminance: 10000000,
  minDisplayMasteringLuminance: 1,
  maxCll: 1000,
  maxFall: 60,
  sampleEntryTypes: ['hvc1', 'hev1'],
};

/** Boxes whose payload is (only) other boxes, for the paths we need to walk. */
const CONTAINER_TYPES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);
/** Boxes in a sample entry that this patcher owns and replaces. */
const HDR_BOX_TYPES = new Set(['colr', 'mdcv', 'clli']);
/** VisualSampleEntry fixed fields following the 8-byte box header. */
const VISUAL_SAMPLE_ENTRY_FIXED = 78;
/** Defensive cap on how many sample entries a single call will patch. */
const MAX_ENTRIES = 8;

interface BoxNode {
  type: string;
  start: number;
  size: number;
  headerSize: number;
  payloadStart: number;
  end: number;
}

function fourccAt(view: DataView, off: number): string {
  return String.fromCharCode(
    view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3),
  );
}

function writeFourcc(view: DataView, off: number, text: string): void {
  for (let i = 0; i < 4; i++) view.setUint8(off + i, text.charCodeAt(i));
}

/** Read one box header at `off` inside [.., limit). Returns null when malformed / truncated. */
function readBox(view: DataView, off: number, limit: number): BoxNode | null {
  if (off + 8 > limit) return null;
  const raw = view.getUint32(off);
  const type = fourccAt(view, off + 4);
  let size = raw;
  let headerSize = 8;
  if (raw === 1) {
    if (off + 16 > limit) return null;
    const hi = view.getUint32(off + 8);
    const lo = view.getUint32(off + 12);
    size = hi * 4294967296 + lo;
    headerSize = 16;
  } else if (raw === 0) {
    size = limit - off; // box runs to the end of its container / the file
  }
  if (size < headerSize || off + size > limit) return null;
  return { type, start: off, size, headerSize, payloadStart: off + headerSize, end: off + size };
}

function childBoxes(view: DataView, parent: BoxNode): BoxNode[] {
  const out: BoxNode[] = [];
  let p = parent.payloadStart;
  while (p + 8 <= parent.end) {
    const b = readBox(view, p, parent.end);
    if (!b) break;
    out.push(b);
    p = b.end;
  }
  return out;
}

function topLevelBoxes(view: DataView, total: number): BoxNode[] {
  const out: BoxNode[] = [];
  let p = 0;
  while (p + 8 <= total) {
    const b = readBox(view, p, total);
    if (!b) break;
    out.push(b);
    p = b.end;
  }
  return out;
}

/** Children of a VisualSampleEntry (they start after the 78 fixed bytes). */
function sampleEntryChildren(view: DataView, entry: BoxNode): BoxNode[] {
  const out: BoxNode[] = [];
  let p = entry.payloadStart + VISUAL_SAMPLE_ENTRY_FIXED;
  if (p > entry.end) return out;
  while (p + 8 <= entry.end) {
    const b = readBox(view, p, entry.end);
    if (!b) break;
    out.push(b);
    p = b.end;
  }
  return out;
}

interface FoundEntry {
  entry: BoxNode;
  /** Ancestor boxes from the outermost (moov) down to stsd. */
  path: BoxNode[];
}

/** Locate sample entries of interest inside stsd boxes anywhere under `moov`. */
function findSampleEntries(view: DataView, moov: BoxNode, types: string[]): FoundEntry[] {
  const found: FoundEntry[] = [];
  const walk = (parent: BoxNode, ancestors: BoxNode[]): void => {
    for (const b of childBoxes(view, parent)) {
      if (b.type === 'stsd') {
        // FullBox: 1 byte version, 3 bytes flags, 4 bytes entry_count, then entries.
        let q = b.payloadStart + 8;
        while (q + 8 <= b.end) {
          const e = readBox(view, q, b.end);
          if (!e) break;
          if (types.indexOf(e.type) !== -1) found.push({ entry: e, path: ancestors.concat(b) });
          q = e.end;
        }
      } else if (CONTAINER_TYPES.has(b.type)) {
        walk(b, ancestors.concat(b));
      }
    }
  };
  walk(moov, [moov]);
  return found;
}

function isHdrPatched(view: DataView, entry: BoxNode): boolean {
  const kids = sampleEntryChildren(view, entry);
  let hasMdcv = false;
  let hasClli = false;
  let hasNclx = false;
  for (const k of kids) {
    if (k.type === 'mdcv') hasMdcv = true;
    else if (k.type === 'clli') hasClli = true;
    else if (k.type === 'colr' && k.size >= 19 && fourccAt(view, k.payloadStart) === 'nclx') hasNclx = true;
  }
  return hasMdcv && hasClli && hasNclx;
}

/** colr box, nclx flavour: 8-byte header + 'nclx' + 3 x u16 + 1 byte (full_range_flag << 7). */
function buildColr(m: Hdr10Metadata): Uint8Array {
  const bytes = new Uint8Array(19);
  const v = new DataView(bytes.buffer);
  v.setUint32(0, 19);
  writeFourcc(v, 4, 'colr');
  writeFourcc(v, 8, 'nclx');
  v.setUint16(12, m.primaries & 0xffff);
  v.setUint16(14, m.transfer & 0xffff);
  v.setUint16(16, m.matrix & 0xffff);
  v.setUint8(18, m.fullRange ? 0x80 : 0x00);
  return bytes;
}

/**
 * mdcv box (ISO/IEC 14496-12 MasteringDisplayColourVolumeBox):
 * header(8) + three interleaved (x, y) primary pairs in G, B, R order (u16 each, 1/50000)
 * + white_point_x (u16) + white_point_y (u16) + max_display_mastering_luminance (u32)
 * + min_display_mastering_luminance (u32) = 32 bytes. The metadata input keeps R, G, B order.
 */
function buildMdcv(m: Hdr10Metadata): Uint8Array {
  const bytes = new Uint8Array(32);
  const v = new DataView(bytes.buffer);
  v.setUint32(0, 32);
  writeFourcc(v, 4, 'mdcv');
  const x = [m.displayPrimariesX[1], m.displayPrimariesX[2], m.displayPrimariesX[0]];
  const y = [m.displayPrimariesY[1], m.displayPrimariesY[2], m.displayPrimariesY[0]];
  for (let i = 0; i < 3; i++) {
    v.setUint16(8 + i * 4, x[i] & 0xffff);
    v.setUint16(10 + i * 4, y[i] & 0xffff);
  }
  v.setUint16(20, m.whitePointX & 0xffff);
  v.setUint16(22, m.whitePointY & 0xffff);
  v.setUint32(24, m.maxDisplayMasteringLuminance >>> 0);
  v.setUint32(28, m.minDisplayMasteringLuminance >>> 0);
  return bytes;
}

/** clli box: header(8) + max_content_light_level (u16) + max_pic_average_light_level (u16). */
function buildClli(m: Hdr10Metadata): Uint8Array {
  const bytes = new Uint8Array(12);
  const v = new DataView(bytes.buffer);
  v.setUint32(0, 12);
  writeFourcc(v, 4, 'clli');
  v.setUint16(8, Math.max(0, Math.min(0xffff, Math.round(m.maxCll))));
  v.setUint16(10, Math.max(0, Math.min(0xffff, Math.round(m.maxFall))));
  return bytes;
}

/** Concatenate byte arrays. */
function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/**
 * Rebuild a VisualSampleEntry: header + 78 fixed bytes + kept child boxes (colr/mdcv/clli dropped)
 * + fresh colr, mdcv, clli.
 */
function buildPatchedEntry(view: DataView, entry: BoxNode, m: Hdr10Metadata): Uint8Array {
  const fixedStart = entry.payloadStart;
  const fixedEnd = fixedStart + VISUAL_SAMPLE_ENTRY_FIXED;
  if (fixedEnd > entry.end) throw new Error('hdr10 patcher: sample entry truncated');
  const parts: Uint8Array[] = [];
  parts.push(new Uint8Array(view.buffer, view.byteOffset + entry.start, 8)); // old header (re-written below)
  parts.push(new Uint8Array(view.buffer, view.byteOffset + fixedStart, VISUAL_SAMPLE_ENTRY_FIXED));
  for (const k of sampleEntryChildren(view, entry)) {
    if (HDR_BOX_TYPES.has(k.type)) continue;
    parts.push(new Uint8Array(view.buffer, view.byteOffset + k.start, k.size));
  }
  parts.push(buildColr(m));
  parts.push(buildMdcv(m));
  parts.push(buildClli(m));
  const out = concatBytes(parts);
  // Rewrite the box header: mp4-muxer never writes largesize entries, so 8-byte header is safe.
  if (entry.headerSize !== 8) throw new Error('hdr10 patcher: largesize sample entry unsupported');
  const ov = new DataView(out.buffer);
  ov.setUint32(0, out.length);
  writeFourcc(ov, 4, entry.type);
  return out;
}

/** Add `delta` to a box's size field (32-bit or 64-bit largesize; size==0 = "to end" left alone). */
function bumpBoxSize(view: DataView, box: BoxNode, delta: number): void {
  const raw = view.getUint32(box.start);
  if (raw === 1) {
    const hi = view.getUint32(box.start + 8);
    const lo = view.getUint32(box.start + 12);
    const size = hi * 4294967296 + lo + delta;
    view.setUint32(box.start + 8, Math.floor(size / 4294967296));
    view.setUint32(box.start + 12, size >>> 0);
  } else if (raw === 0) {
    // Open-ended box (extends to end of file); its size is implicit, nothing to rewrite.
  } else {
    const size = raw + delta;
    if (size > 0xffffffff) throw new Error('hdr10 patcher: box size overflow');
    view.setUint32(box.start, size);
  }
}

/**
 * Shift every stco / co64 chunk offset >= `threshold` by `delta`.
 * Offsets are file-absolute, so this must run on the freshly assembled buffer; the stored values
 * are still in pre-patch coordinates, which is exactly what `threshold` is expressed in.
 */
function fixChunkOffsets(view: DataView, parent: BoxNode, threshold: number, delta: number): number {
  let shifted = 0;
  for (const b of childBoxes(view, parent)) {
    if (b.type === 'stco' || b.type === 'co64') {
      if (b.payloadStart + 8 > b.end) continue;
      const count = view.getUint32(b.payloadStart + 4);
      let p = b.payloadStart + 8;
      const stride = b.type === 'stco' ? 4 : 8;
      for (let i = 0; i < count && p + stride <= b.end; i++, p += stride) {
        if (b.type === 'stco') {
          const off = view.getUint32(p);
          if (off >= threshold) {
            const next = off + delta;
            if (next > 0xffffffff) {
              throw new Error('hdr10 patcher: stco offset overflow (co64 would be required)');
            }
            view.setUint32(p, next);
            shifted++;
          }
        } else {
          const hi = view.getUint32(p);
          const lo = view.getUint32(p + 4);
          let off = hi * 4294967296 + lo;
          if (off >= threshold) {
            off += delta;
            view.setUint32(p, Math.floor(off / 4294967296));
            view.setUint32(p + 4, off >>> 0);
            shifted++;
          }
        }
      }
    } else if (CONTAINER_TYPES.has(b.type)) {
      shifted += fixChunkOffsets(view, b, threshold, delta);
    }
  }
  return shifted;
}

interface SinglePatchResult {
  buffer: ArrayBuffer;
  delta: number;
  shiftedOffsets: number;
  entriesPatched: number;
}

/**
 * Patch the first not-yet-patched matching sample entry. Returns null when every matching sample
 * entry already carries colr(nclx) + mdcv + clli. Throws when no matching sample entry exists.
 */
function patchNextEntry(buffer: ArrayBuffer, m: Hdr10Metadata, requireEntry: boolean): SinglePatchResult | null {
  const view = new DataView(buffer);
  const top = topLevelBoxes(view, buffer.byteLength);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) throw new Error('hdr10 patcher: no moov box found');
  if (top.some((b) => b.type === 'moof')) {
    throw new Error('hdr10 patcher: fragmented MP4 (moof) is not supported');
  }
  const matches = findSampleEntries(view, moov, m.sampleEntryTypes);
  if (matches.length === 0 && requireEntry) {
    throw new Error('hdr10 patcher: no ' + m.sampleEntryTypes.join('/') + ' sample entry found');
  }
  const target = matches.find((e) => !isHdrPatched(view, e.entry));
  if (!target) return null;

  const { entry, path } = target;
  const newEntry = buildPatchedEntry(view, entry, m);
  const delta = newEntry.length - entry.size;
  if (delta <= 0) {
    // Replacing boxes with equal-or-smaller ones would require negative offset shifts; the
    // patched entry always adds mdcv+clli, so this cannot happen with the default writers.
    throw new Error('hdr10 patcher: sample entry did not grow (delta=' + delta + ')');
  }

  const src = new Uint8Array(buffer);
  const out = new Uint8Array(buffer.byteLength + delta);
  out.set(src.subarray(0, entry.start), 0);
  out.set(newEntry, entry.start);
  out.set(src.subarray(entry.end), entry.start + newEntry.length);

  const outView = new DataView(out.buffer);
  for (const anc of path) bumpBoxSize(outView, anc, delta);

  // Re-read moov in the new buffer (its start is unchanged, its end grew by delta) and shift offsets.
  const newMoov = readBox(outView, moov.start, out.byteLength);
  if (!newMoov) throw new Error('hdr10 patcher: internal error re-reading moov');
  const shifted = fixChunkOffsets(outView, newMoov, entry.start, delta);
  return { buffer: out.buffer, delta, shiftedOffsets: shifted, entriesPatched: 1 };
}

/**
 * Inject HDR10 boxes (colr nclx BT.2020/PQ, mdcv, clli) into the video sample entry of an MP4.
 *
 * @param buffer   Complete MP4 file bytes.
 * @param metadata Overrides for DEFAULT_HDR10_METADATA (all fields optional).
 * @returns A new ArrayBuffer with the HDR10 boxes inserted; the input is not modified.
 */
export function patchHdr10Mp4(buffer: ArrayBuffer, metadata: Hdr10MetadataInput = {}): ArrayBuffer {
  const m: Hdr10Metadata = { ...DEFAULT_HDR10_METADATA, ...metadata };
  let current: ArrayBuffer = buffer;
  let patchedAny = false;
  for (let i = 0; i < MAX_ENTRIES; i++) {
    const r = patchNextEntry(current, m, i === 0);
    if (!r) break;
    current = r.buffer;
    patchedAny = true;
  }
  return patchedAny ? current : buffer;
}

/** Optional helper: quick structural summary of HDR signalling in an MP4 (for tests / diagnostics). */
export function describeHdr10Mp4(buffer: ArrayBuffer): {
  topLevel: { type: string; start: number; size: number }[];
  entries: { type: string; start: number; size: number; children: { type: string; size: number }[]; colr: string | null }[];
  chunkOffsets: number[];
} {
  const view = new DataView(buffer);
  const top = topLevelBoxes(view, buffer.byteLength);
  const moov = top.find((b) => b.type === 'moov');
  const entries: { type: string; start: number; size: number; children: { type: string; size: number }[]; colr: string | null }[] = [];
  const chunkOffsets: number[] = [];
  if (moov) {
    for (const fe of findSampleEntries(view, moov, ['hvc1', 'hev1'])) {
      const e = fe.entry;
      const kids = sampleEntryChildren(view, e);
      let colr: string | null = null;
      const cs = kids.find((k) => k.type === 'colr');
      if (cs && cs.size >= 19) {
        let txt = fourccAt(view, cs.payloadStart);
        if (txt === 'nclx') {
          txt += ' ' + view.getUint16(cs.payloadStart + 4) + '/' + view.getUint16(cs.payloadStart + 6)
            + '/' + view.getUint16(cs.payloadStart + 8) + ' range=' + ((view.getUint8(cs.payloadStart + 10) & 0x80) ? 'full' : 'limited');
        }
        colr = txt;
      }
      entries.push({ type: e.type, start: e.start, size: e.size, children: kids.map((k) => ({ type: k.type, size: k.size })), colr });
    }
    const collect = (parent: BoxNode): void => {
      for (const b of childBoxes(view, parent)) {
        if (b.type === 'stco') {
          const count = view.getUint32(b.payloadStart + 4);
          for (let i = 0, p = b.payloadStart + 8; i < count && p + 4 <= b.end; i++, p += 4) chunkOffsets.push(view.getUint32(p));
        } else if (b.type === 'co64') {
          const count = view.getUint32(b.payloadStart + 4);
          for (let i = 0, p = b.payloadStart + 8; i < count && p + 8 <= b.end; i++, p += 8) {
            chunkOffsets.push(view.getUint32(p) * 4294967296 + view.getUint32(p + 4));
          }
        } else if (CONTAINER_TYPES.has(b.type)) collect(b);
      }
    };
    collect(moov);
  }
  return { topLevel: top.map((b) => ({ type: b.type, start: b.start, size: b.size })), entries, chunkOffsets };
}
