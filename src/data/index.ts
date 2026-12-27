/**
 * Data pipeline entry point: loadTrips(bytes, fileName) -> { trips, warnings, rejected, assumedMiles, distanceEstimated }.
 * Order: empty -> size/type caps (limits.ts) -> ZIP (filter before inflation, actual-byte caps) or
 * plain CSV (line cap incl. CR-only) -> header detection (aliases.ts) -> normalise (UTC only,
 * decimal comma, units, per-row currency) -> derive() -> merge duplicate trip CSVs. Throws
 * LoadError(kind) for F.3 boot copy. Never uploads/logs/stores data. See docs/ARCHITECTURE.md §4.
 */
import { isTripsHeader } from './aliases';
import { isBoltHeader, normaliseBolt } from './bolt';
import { parseCsv } from './csv';
import { derive } from './derive';
import { MAX_CSV_CELLS, MAX_CSV_COLUMNS, MAX_CSV_HEADER_CHARS, MAX_CSV_LINES, MAX_TRIPS, guardCsvSize, guardFileSize } from './limits';
import { normalise } from './normalize';
import { LoadError } from './types';
import type { LoadResult, TripBase } from './types';
import { csvEntriesFromZip, isZipHeader, pickTripCsvs } from './unzip';

/** File types people sometimes pick by mistake; tell them plainly instead of "unreadable". */
const UNSUPPORTED_EXT = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'svg',
  'doc', 'docx', 'xls', 'xlsx', 'numbers', 'pages', 'ppt', 'pptx', 'rtf',
  'json', 'xml', 'html', 'htm', 'js', 'css', 'mp3', 'mp4', 'mov', 'wav', 'zipx', 'rar', '7z', 'gz', 'tar',
]);

function extensionOf(fileName: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return m ? m[1].toLowerCase() : '';
}

function hasMagic(bytes: Uint8Array, magic: number[], offset = 0): boolean {
  if (bytes.length < offset + magic.length) return false;
  for (let i = 0; i < magic.length; i++) if (bytes[offset + i] !== magic[i]) return false;
  return true;
}

function isKnownBinary(bytes: Uint8Array): boolean {
  if (hasMagic(bytes, [0x25, 0x50, 0x44, 0x46])) return true; // %PDF
  if (hasMagic(bytes, [0x89, 0x50, 0x4e, 0x47])) return true; // PNG
  if (hasMagic(bytes, [0xff, 0xd8, 0xff])) return true; // JPEG
  if (hasMagic(bytes, [0x47, 0x49, 0x46, 0x38])) return true; // GIF8
  if (hasMagic(bytes, [0x52, 0x49, 0x46, 0x46]) && hasMagic(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return true; // RIFF/WEBP
  if (hasMagic(bytes, [0x50, 0x4b])) return true; // any other PK archive
  return false;
}

/** NUL bytes never appear in a real CSV; catching them early avoids nonsense header errors. */
function hasNul(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 4096);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

/** One CSV's normalised rows, before the cross-file merge and derive(). */
function parseTripText(text: string, warnings: string[]): { trips: TripBase[]; rejected: number; assumedMiles: boolean; distanceEstimated: boolean } {
  // Bound physical lines, per-record width and total cells in one quote-aware pass
  // before PapaParse allocates anything: a tiny 24 MB blob of newlines must not
  // become millions of objects, and a single 24 MB row of commas must not become
  // millions of fields. Record boundaries honour quotes, escaped quotes ("") and
  // quoted newlines, and CRLF counts as one terminator.
  let lines = 1;
  let prevCR = false;
  let crTerminator = false;
  let inQuotes = false;
  let fields = 1;
  let totalCells = 0;
  let headerEnd = text.length;
  let inHeader = true;
  let pendingRecord = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (inHeader && i > MAX_CSV_HEADER_CHARS) throw new LoadError('too-big');
    // Physical line cap: quoted newlines still count as lines, as before.
    if (ch === 13) { lines += 1; prevCR = true; }
    else if (ch === 10) { if (!prevCR) lines += 1; prevCR = false; }
    else { prevCR = false; }
    if (lines > MAX_CSV_LINES) throw new LoadError('too-big');

    if (ch === 34) {
      crTerminator = false;
      pendingRecord = true;
      if (inQuotes && text.charCodeAt(i + 1) === 34) { i += 1; continue; } // escaped quote
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) { crTerminator = false; pendingRecord = true; continue; }
    if (ch === 44) {
      crTerminator = false;
      pendingRecord = true;
      fields += 1;
      if (fields > MAX_CSV_COLUMNS) throw new LoadError('too-big');
      continue;
    }
    if (ch === 13 || ch === 10) {
      if (ch === 10 && crTerminator) { crTerminator = false; continue; } // CRLF's LF
      crTerminator = ch === 13;
      if (inHeader) { headerEnd = i; inHeader = false; }
      totalCells += fields;
      if (totalCells > MAX_CSV_CELLS) throw new LoadError('too-big');
      fields = 1;
      pendingRecord = false;
      continue;
    }
    crTerminator = false;
    pendingRecord = true;
  }
  if (headerEnd > MAX_CSV_HEADER_CHARS) throw new LoadError('too-big');
  if (pendingRecord) {
    totalCells += fields;
    if (totalCells > MAX_CSV_CELLS) throw new LoadError('too-big');
  }
  const { headers, rows } = parseCsv(text);
  if (headers.length > MAX_CSV_COLUMNS) throw new LoadError('too-big');
  if (isBoltHeader(headers)) {
    const result = normaliseBolt(rows, headers);
    warnings.push(...result.warnings);
    return { trips: result.trips, rejected: result.rejected, assumedMiles: false, distanceEstimated: result.distanceEstimated };
  }
  if (!isTripsHeader(headers)) throw new LoadError('not-uber');
  const result = normalise(rows, headers);
  warnings.push(...result.warnings);
  return { trips: result.trips, rejected: result.rejected, assumedMiles: result.assumedMiles, distanceEstimated: result.distanceEstimated };
}

/** Exact-identity key used only when merging more than one trip CSV (duplicate chunks/files). */
function tripKey(t: TripBase): string {
  return JSON.stringify([t.provider, t.t0, t.t1, t.lat0, t.lng0, t.lat1, t.lng1, t.km, t.fare, t.currency, t.product, t.status]);
}

function loadFromTexts(texts: readonly string[], warnings: string[]): LoadResult {
  const all: TripBase[] = [];
  let rejected = 0;
  let assumedMiles = false;
  let distanceEstimated = false;
  let index = 0;
  let parsedAny = false;
  let skippedHeaders = 0;
  for (const text of texts) {
    index += 1;
    let part: { trips: TripBase[]; rejected: number; assumedMiles: boolean; distanceEstimated: boolean };
    try {
      part = parseTripText(text, warnings);
    } catch (err) {
      // With several candidate files, one non-trip CSV shouldn't sink the good one(s).
      if (texts.length > 1 && err instanceof LoadError && err.kind === 'not-uber') {
        warnings.push(`skipped CSV ${index}: no trips header`);
        skippedHeaders += 1;
        continue;
      }
      throw err;
    }
    parsedAny = true;
    all.push(...part.trips);
    rejected += part.rejected;
    assumedMiles = assumedMiles || part.assumedMiles;
    distanceEstimated = distanceEstimated || part.distanceEstimated;
  }
  if (all.length === 0) {
    if (!parsedAny && skippedHeaders > 0 && rejected === 0) throw new LoadError('not-uber');
    throw new LoadError(rejected > 0 ? 'no-usable-trips' : 'no-trips');
  }

  let merged = all;
  if (texts.length > 1) {
    const seen = new Set<string>();
    merged = [];
    let duplicates = 0;
    for (const t of all) {
      const key = tripKey(t);
      if (seen.has(key)) { duplicates += 1; continue; }
      seen.add(key);
      merged.push(t);
    }
    if (duplicates > 0) warnings.push(`removed ${duplicates} duplicate trip row(s) across trip CSVs`);
  }
  if (merged.length > MAX_TRIPS) throw new LoadError('too-big');
  const trips = derive(merged);
  return { trips, warnings, rejected, assumedMiles, distanceEstimated };
}

/**
 * B.1.7: the only public entry point for turning uploaded bytes into Trip[].
 * Order of defence: empty → size cap → obviously wrong file type → ZIP (filtered,
 * capped, corrupt → corrupt) → plain CSV (size/NUL cap) → header/rows errors.
 */
export function loadTrips(bytes: Uint8Array, fileName: string): LoadResult {
  try {
    const warnings: string[] = [];
    const name = fileName.trim();
    const ext = extensionOf(name);
    if (bytes.length === 0) throw new LoadError('empty');
    guardFileSize(bytes.length);
    if (UNSUPPORTED_EXT.has(ext)) throw new LoadError('unsupported');

    if (isZipHeader(bytes)) {
      const entries = csvEntriesFromZip(bytes, warnings);
      const picked = pickTripCsvs(entries, warnings);
      const decoder = new TextDecoder('utf-8');
      return loadFromTexts(picked.map((e) => decoder.decode(e.bytes)), warnings);
    }
    if (ext === 'zip') throw new LoadError('corrupt');
    if (isKnownBinary(bytes)) throw new LoadError('unsupported');
    guardCsvSize(bytes.length);
    if (hasNul(bytes)) throw new LoadError('unreadable');
    return loadFromTexts([new TextDecoder('utf-8').decode(bytes)], warnings);
  } catch (err) {
    if (err instanceof LoadError) throw err;
    throw new LoadError('unreadable');
  }
}
