/**
 * Preset registry and order for the six views. Add/remove a view only with a cross-cutting change
 * (share PRESET_IDS, availability keys, copy, audio preset type, plan Appendix F.4) — see
 * docs/ART_GUIDE.md §B and ADR 0002. Each preset itself lives in its own file in this folder.
 */
import type { PresetDef, PresetId } from '../types';
import { roads } from './roads';
import { city } from './city';
import { compass } from './compass';
import { clock } from './clock';
import { odo } from './odo';
import { receipt } from './receipt';

export const PRESET_ORDER: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];
export const PRESETS: Record<PresetId, PresetDef> = { roads, city, compass, clock, odo, receipt };
