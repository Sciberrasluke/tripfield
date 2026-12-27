import { unzipSync, type UnzipFileInfo } from 'fflate';
import { isTripsHeader } from './aliases';
import { isBoltHeader } from './bolt';
import { parseCsv } from './csv';
import { MAX_CSV_BYTES, MAX_CSV_COLUMNS, MAX_ZIP_CSVS, MAX_ZIP_CSV_TOTAL_BYTES } from './limits';
import { LoadError } from './types';

export interface ZipCsvEntry {
  path: string;
  bytes: Uint8Array;
}

/** True for the two ZIP local-file/EOCD signatures a normal archive starts with. */
export function isZipHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
    && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
}

function normalPath(path: string): string {
  return path.replace(/\\/g, '/');
}

export function isPreferredTripPath(path: string): boolean {
  const p = normalPath(path);
  return /rider\/(trips_data|rider_lifetime_trips)[^/]*\.csv$/i.test(p)
    || /order history\/rides\.csv$/i.test(p);
}

/**
 * Unzip the archive and extract only its .csv entries. The filter runs before
 * inflation, so non-CSV entries (Uber's Eats orders, profile files) are never
 * decompressed and oversized CSVs are refused before they can allocate memory.
 * Any archive/CRC/encryption failure is 'corrupt'; a zip that is only too large
 * to read safely is 'too-big'.
 */
export function csvEntriesFromZip(bytes: Uint8Array, warnings: string[] = []): ZipCsvEntry[] {
  if (!isZipHeader(bytes)) throw new LoadError('corrupt');

  let csvCount = 0;
  let tooManyCsvs = false;
  let csvTotal = 0;
  const skipped: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file: UnzipFileInfo): boolean => {
        const path = normalPath(file.name);
        if (!/\.csv$/i.test(path)) return false;
        csvCount += 1;
        if (csvCount > MAX_ZIP_CSVS) { tooManyCsvs = true; return false; }
        const size = file.originalSize ?? 0;
        if (size > MAX_CSV_BYTES || csvTotal + size > MAX_ZIP_CSV_TOTAL_BYTES) {
          skipped.push(path);
          return false;
        }
        csvTotal += size;
        return true;
      },
    });
  } catch {
    throw new LoadError('corrupt');
  }
  if (tooManyCsvs) throw new LoadError('too-big');

  const entries = Object.keys(files)
    .filter((path) => /\.csv$/i.test(path))
    .map((path) => ({ path, bytes: files[path] }));

  // Trust actual inflated byte lengths, not the archive header: a stored entry with a forged
  // originalSize of 0 would otherwise bypass the per-CSV / total CSV caps.
  let actualTotal = 0;
  for (const e of entries) {
    if (e.bytes.length > MAX_CSV_BYTES || actualTotal + e.bytes.length > MAX_ZIP_CSV_TOTAL_BYTES) {
      throw new LoadError('too-big');
    }
    actualTotal += e.bytes.length;
  }

  if (skipped.length > 0) {
    const preferred = skipped.some((p) => isPreferredTripPath(p));
    if (preferred || entries.length === 0) throw new LoadError('too-big');
    warnings.push(`skipped ${skipped.length} oversized CSV(s) in the archive`);
  }
  return entries;
}

const HEADER_SNIFF_BYTES = 64 * 1024;

/** Sniff only the first CSV line; never decode or parse the whole entry just for headers. */
function entryHeaders(entry: ZipCsvEntry): string[] {
  const slice = entry.bytes.subarray(0, Math.min(entry.bytes.length, HEADER_SNIFF_BYTES));
  let text = new TextDecoder('utf-8').decode(slice);
  const nl = text.search(/[\r\n]/);
  if (nl >= 0) text = text.slice(0, nl);
  const headers = parseCsv(text).headers;
  if (headers.length > MAX_CSV_COLUMNS) throw new LoadError('too-big');
  return headers;
}

/**
 * All trip CSVs worth reading: every preferred path (Uber Rider trips_data*.csv or
 * rider_lifetime_trips*.csv; Bolt Order history/rides.csv), otherwise every CSV whose
 * header looks like Uber or Bolt trips data. Nothing qualifying → LoadError('not-uber').
 */
export function pickTripCsvs(entries: readonly ZipCsvEntry[], warnings: string[] = []): ZipCsvEntry[] {
  const byPath = entries.filter((e) => isPreferredTripPath(e.path));
  const headerOk = (e: ZipCsvEntry): boolean => {
    try {
      const headers = entryHeaders(e);
      return isTripsHeader(headers) || isBoltHeader(headers);
    } catch {
      return false;
    }
  };
  // Sniff preferred Rider paths first; only when none of them carries a trips header do we pay
  // for full-header parsing of every other CSV in the archive (e.g. Eats exports).
  const preferredGood = byPath.filter(headerOk);
  let candidates: ZipCsvEntry[];
  if (preferredGood.length > 0) {
    if (preferredGood.length < byPath.length) {
      warnings.push(`skipped ${byPath.length - preferredGood.length} preferred trip CSV(s): no trips header`);
    }
    candidates = preferredGood;
  } else {
    const byHeader = entries.filter(headerOk);
    // If a preferred file is junk/empty, fall back to any other CSV whose header looks like trips;
    // if none qualify, keep the preferred candidates so the loader reports the usual header error.
    candidates = byHeader.length > 0 ? byHeader : byPath;
  }
  if (candidates.length === 0) throw new LoadError('not-uber');
  if (candidates.length > 1) {
    warnings.push(`${candidates.length} trip CSV candidates; merging ${candidates.length} files`);
  }
  return candidates;
}

/** Backwards-compatible single pick: the first candidate (see pickTripCsvs for merging). */
export function pickTripsCsv(entries: readonly ZipCsvEntry[], warnings: string[] = []): ZipCsvEntry {
  return pickTripCsvs(entries, warnings)[0];
}
