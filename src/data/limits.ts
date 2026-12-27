import { LoadError } from './types';

/**
 * Hard limits for untrusted uploads. Kept generous for real exports (the real
 * lifetime export is ~0.2 MB / 200 trips) while bounding memory and CPU on a
 * phone: no single upload over 64 MB, no decompressed CSV over 24 MB (and no
 * more than 48 MB of CSVs inflated from one ZIP), no more than 500 CSV entries
 * in a ZIP, no CSV over 100,000 lines, and at most 20,000 trips (the same cap
 * the share payload uses). Every limit throws LoadError('too-big').
 */
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_CSV_BYTES = 24 * 1024 * 1024;
export const MAX_TRIPS = 20_000;
export const MAX_CSV_LINES = 100_000;
export const MAX_ZIP_CSVS = 500;
export const MAX_ZIP_CSV_TOTAL_BYTES = 48 * 1024 * 1024;
/** Reject pathologically wide CSVs before PapaParse materialises a row object per column. */
export const MAX_CSV_COLUMNS = 256;
export const MAX_CSV_HEADER_CHARS = 32_768;
/** Header × row budget, rejected before PapaParse allocates millions of cell strings. */
export const MAX_CSV_CELLS = 3_000_000;
/** Per-cell text cap for untrusted trip strings (product/city); keeps DOM and summaries bounded. */
export const MAX_FIELD_CHARS = 256;

/** Guard an upload's byte length without allocating anything. */
export function guardFileSize(bytes: number): void {
  if (bytes > MAX_FILE_BYTES) throw new LoadError('too-big');
}

/** Guard one decompressed/plain CSV's byte length. */
export function guardCsvSize(bytes: number): void {
  if (bytes > MAX_CSV_BYTES) throw new LoadError('too-big');
}
