export const COLUMN_ALIASES = {
  city: ['city', 'cityname'],
  product: ['producttype', 'producttypename', 'product'],
  status: ['tripororderstatus', 'status', 'tripstatus'],
  requestTime: ['requesttime', 'requesttimestamputc'],
  beginTime: ['begintriptime', 'begintriptimestamputc'],
  beginLat: ['begintriplat', 'requestlat'],
  beginLng: ['begintriplng', 'requestlng'],
  beginAddress: ['begintripaddress'],
  dropoffTime: ['dropofftime', 'dropofftimestamputc'],
  dropoffLat: ['dropofflat', 'destinationlat'],
  dropoffLng: ['dropofflng', 'destinationlng'],
  dropoffAddress: ['dropoffaddress'],
  distance: [
    'distancemiles', 'distancemi', 'distancekilometers', 'distancekilometres', 'distancekm',
    'tripdistancemiles', 'tripdistancemi', 'tripdistancekilometers', 'tripdistancekilometres', 'tripdistancekm',
    'distance', 'tripdistance',
  ],
  fareAmount: ['fareamount', 'fare', 'clientupfrontfarelocal', 'originalfarelocal'],
  fareCurrency: ['farecurrency', 'currency', 'currencycode'],
} as const;

export type ColKey = keyof typeof COLUMN_ALIASES;
export type ColMap = Partial<Record<ColKey, string>>;

export function normHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Canonical column -> the actual header string in this file.
 * Each canonical key tries its aliases in priority order (so UTC beats local, whichever
 * column happens to appear first in the export), then matches the first header with that name.
 */
export function detectCols(headers: readonly string[]): ColMap {
  const cols: ColMap = {};
  const normed = headers.map((h) => [h, normHeader(h)] as const);
  for (const key of Object.keys(COLUMN_ALIASES) as ColKey[]) {
    for (const alias of COLUMN_ALIASES[key]) {
      const hit = normed.find(([, n]) => n === alias);
      if (hit) { cols[key] = hit[0]; break; }
    }
  }
  return cols;
}

export function isTripsHeader(headers: readonly string[]): boolean {
  const cols = detectCols(headers);
  return cols.city !== undefined && cols.product !== undefined && (cols.beginTime !== undefined || cols.requestTime !== undefined);
}
