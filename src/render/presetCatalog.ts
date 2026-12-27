/**
 * Light preset catalogue metadata for the entry runtime (labels, legends, aggregate flags,
 * readout formatting). The canonical geometry builders in ./presets/index.ts are only imported
 * by the lazy art chunk, so boot/landing JS does not carry biome/preset geometry code.
 */
import { formatReadout } from './preset';
import type { PresetDef, PresetId } from './types';

export type PresetMeta = Pick<PresetDef, 'id' | 'name' | 'legend' | 'aggregate' | 'voice' | 'readout'>;

export const PRESET_ORDER: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];

function meta(id: PresetId, name: string, legend: string, aggregate: boolean): PresetMeta {
  return { id, name, legend, aggregate, voice: id, readout: formatReadout };
}

export const PRESETS: Record<PresetId, PresetMeta> = {
  roads: meta('roads', 'trips.roots', 'each vine = one ride · flowers = drop-offs sized by distance and fare · roots = pickups', false),
  city: meta('city', 'trips.canopy', 'each tree = a pickup place, height = rides · flowers = arrivals · mushrooms = drop-offs only · pollen trails = every ride', true),
  compass: meta('compass', 'trips.heliotrope', 'each petal = one ride · bearing = direction, hour = lift · length = km · core = seed head', false),
  clock: meta('clock', 'trips.bloomclock', 'seven wreath rings = weekdays · petals = hours · stem height = km · tallest bloom glows', true),
  odo: meta('odo', 'trips.rings', 'each ring = one ride · ring width = distance · outer edge = total so far · glowing bloom = longest ride', false),
  receipt: meta('receipt', 'trips.fieldlog', 'one line = one specimen record · printed in time order', false),
};
