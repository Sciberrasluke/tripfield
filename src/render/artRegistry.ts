/**
 * Art-type catalogue metadata shared by the entry runtime (programme, labels, camera defaults)
 * and the lazy geometry builders. Nothing here imports a builder or Three.js, so the boot/landing
 * bundle stays free of scene geometry code; `arttypes.ts` attaches the `build` functions.
 */
import type { PresetId } from './types';

export interface ArtMeta {
  id: string;
  name: string;
  /** Legend line for the rail; empty falls back to the preset's canonical legend. */
  legend: string;
  /** Default camera of the art form's scene (keep in sync with the builders; arttypes.test.ts checks). */
  camera: { azimuthDeg: number; polarDeg: number; distanceMul: number };
  /** Phase-1 register (docs/2026-12-29-phase1-registers-design.md §2). Absent = legacy GROWTH. */
  register?: 'signal' | 'growth' | 'place';
  /** Phase-1 post material (see render/post/shaders.ts). Absent = default (no post). */
  material?: 'bloom' | 'volume' | 'field' | 'line' | 'macro' | 'world';
}

const CAM = (azimuthDeg: number, polarDeg: number, distanceMul: number): ArtMeta['camera'] => ({ azimuthDeg, polarDeg, distanceMul });

export const ART_META: Record<PresetId, readonly ArtMeta[]> = {
  roads: [
    { id: 'bloomChandelier', name: 'CHANDELIER', legend: "a suspended mobile of rings · one bloom hangs from each ride, petals = hour and fare", camera: CAM(22, 62, 1.9) },
    { id: 'rootwork', name: 'ROOTWORK', legend: "each vine = one ride · flowers = drop-offs sized by distance and fare · roots = pickups", camera: CAM(18, 58, 1.72 * 0.86) },
    { id: 'vine', name: 'VINE', legend: "each climbing vine = one ride · height = distance and fare rank · bells = arrivals", camera: CAM(22, 64, 1.8 * 0.98) },
    { id: 'mycelium', name: 'MYCELIUM', legend: "each root web = one ride grown across the ground · bright tips = drop-offs", camera: CAM(32, 26, 1.62 * 0.8) },
    { id: 'fern', name: 'FERN', legend: "one great crown of fronds · each frond = one ride, bearing sets its angle and km its length", camera: CAM(16, 56, 1.62 * 0.78) },
    { id: 'seedfall', name: 'SEEDFALL', legend: "each floating dandelion clock = one ride lifted by its distance · free seeds drift above the ground", camera: CAM(30, 40, 1.72 * 0.8) },
    { id: 'lily', name: 'LILY', legend: "a night pond of ripples and lily pads · each pad and lotus bloom = one ride sized by distance and fare", camera: CAM(22, 56, 1.68 * 0.78) },
    { id: 'fieldnotes', name: 'FIELDNOTES', legend: "each filament = one ride on a dandelion clock of type · its tiny km numeral sits at the seed tip · hours swap in on beats", camera: CAM(24, 55, 1.7 * 0.72) },
    { id: 'specimen', name: 'SPECIMEN', legend: "a three-dimensional protea of type · petals radiate over the whole sphere, each carrying fare numerals and an hour · leaves and roots turn around the stem", camera: CAM(26, 60, 1.86 * 0.68) },
    { id: 'grassway', name: 'GRASSWAY', legend: "each blade = the field · pressed paths = your routes · flowers = drop-offs sized by distance and fare · roots = pickups", camera: CAM(26, 62, 1.9 * 0.9) },
    { id: 'roadbouquet', name: 'ROAD BOUQUET', legend: "six florist vases holding one route per stem · bloom = the arrival sized by fare · seed heads = long rides", camera: CAM(22, 57, 1.58 * 1.02) },
    { id: 'luminousField', name: 'BLOOM CORRIDOR', legend: "a corridor of geometric flowers, each bloom chosen and spaced by your rides", camera: CAM(0, 60, 1.8), register: 'signal', material: 'world' },
  ],
  city: [
    { id: 'glasshouseDome', name: 'GLASSHOUSE', legend: "a ribbed wireframe dome over a bed of geometric flowers · each bloom = a ride", camera: CAM(30, 58, 1.95) },
    { id: 'canopy', name: 'CANOPY', legend: "each tree = a pickup place, height = rides · flowers = arrivals · mushrooms = drop-offs only · pollen trails = every ride", camera: CAM(26, 60, 1.82 * 0.88) },
    { id: 'greenhouse', name: 'GREENHOUSE', legend: "a ribbed glass dome over each city · each plant = a pickup place, flower size = rides · hanging bells = drop-offs", camera: CAM(34, 62, 1.88 * 0.76) },
    { id: 'meadow', name: 'MEADOW', legend: "a low field of oversized daisies · each daisy = a pickup place, size = rides · small buds = drop-offs", camera: CAM(16, 66, 1.72 * 0.82) },
    { id: 'mushroom', name: 'MUSHROOM', legend: "a glowing mushroom grove · each big cap = a pickup place, height = rides · halos and spores fill the grove", camera: CAM(26, 64, 1.74 * 0.78) },
    { id: 'liana', name: 'LIANA', legend: "lianas hang from an overhead bough · each strand = a pickup place, bells = visits · bloom = the busiest place", camera: CAM(6, 78, 1.8 * 0.82) },
    { id: 'reef', name: 'REEF', legend: "each branch fan = a pickup place · anemone tips = drop-offs · pollen currents = every ride", camera: CAM(20, 52, 1.8 * 0.74) },
    { id: 'pollen', name: 'POLLEN', legend: "each pickup place is an allium of type · one fine filament per digit of its rides · the heart writes its count, km swaps in on beats", camera: CAM(28, 58, 1.82 * 0.68) },
    { id: 'bloomdates', name: 'BLOOMDATES', legend: "each column = one ride time (HHMM) · fares swap in on beats · hanging by drop-off", camera: CAM(24, 60, 1.85 * 0.74) },
    { id: 'cityinbloom', name: 'CITY IN BLOOM', legend: "each block = a pickup or drop-off cluster · height = rides · roof flowers = arrivals · city names = the places", camera: CAM(36, 60, 2.15 * 0.72) },
    { id: 'weatherDelta', name: 'PARTICLE OCEAN', legend: "a 3D bloom-field of flowers and symbols drifting like plankton; orbit it", camera: CAM(12, 68, 1.95), register: 'growth' },
  ],
  compass: [
    { id: 'signalGarden', name: 'SIGNAL GARDEN', legend: "a spherical array of flower receivers · each rosette = a ride, facing outward", camera: CAM(26, 50, 1.95) },
    { id: 'heliotrope', name: 'HELIOTROPE', legend: "each petal = one ride · bearing = direction, hour = lift · length = km · core = seed head", camera: CAM(20, 46, 1.86 * 0.76) },
    { id: 'dandelion', name: 'DANDELION', legend: "one floating dandelion clock · each filament = one ride, bearing twists its angle, km its length", camera: CAM(24, 58, 1.8 * 0.84) },
    { id: 'tendril', name: 'TENDRIL', legend: "a climbing trellis · each curling tendril = one ride, bearing starts its coil, km and fare reach · bells = arrivals", camera: CAM(14, 68, 1.86 * 0.84) },
    { id: 'lotus', name: 'LOTUS', legend: "each petal = one ride on a floating lotus · bearing = petal angle, hour = lift · length = km", camera: CAM(30, 50, 1.84 * 0.74) },
    { id: 'fernrose', name: 'FERNROSE', legend: "a three-dimensional rose of fronds · each frond leaves the sphere along its own tangent · bearing twists it, km sets its length", camera: CAM(18, 54, 1.88 * 0.82) },
    { id: 'seedmobile', name: 'SEEDMOBILE', legend: "each hanging seed = one ride · bearing = place around the ring · hour = hanging height", camera: CAM(20, 66, 1.9 * 0.78) },
    { id: 'bearings', name: 'BEARINGS', legend: "a navigational floor · cardinal letters stand on the horizon · each ray carries its tiny bearing number, km swaps in on beats", camera: CAM(22, 42, 1.9 * 0.86) },
    { id: 'polaris', name: 'POLARIS', legend: "an armillary sphere of type · hours orbit the equator rings · every ride writes its km on the meridian of its bearing and hour", camera: CAM(28, 56, 1.86 * 0.86) },
  ],
  clock: [
    { id: 'bloomclock', name: 'BLOOMCLOCK', legend: "seven wreath rings = weekdays · petals = hours · stem height = km · tallest bloom glows", camera: CAM(22, 58, 1.9 * 0.74) },
    { id: 'phyllotaxis', name: 'PHYLLOTAXIS', legend: "168 hours spiral on the golden angle · each leaf = one hour slot · length = km", camera: CAM(24, 36, 1.76 * 0.86) },
    { id: 'circadian', name: 'CIRCADIAN', legend: "24 hour blossoms ring seven quiet weekday circles · blossom size = km · the busiest hour glows", camera: CAM(18, 44, 1.86 * 0.84) },
    { id: 'reedbed', name: 'REEDBED', legend: "seven weekday beds · each stand of reeds = one occupied hour · height = km · pollen heads brighten with use", camera: CAM(24, 62, 1.86 * 0.82) },
    { id: 'tidepool', name: 'TIDEPOOL', legend: "seven weekday ripples · each lily pad = one hour slot · pad and bloom size = km", camera: CAM(28, 44, 1.82 * 0.82) },
    { id: 'clockvine', name: 'CLOCKVINE', legend: "168 hours climb one helix, seven coils for seven days · leaves = hours · blooms = distance", camera: CAM(12, 66, 1.8 * 0.82) },
    { id: 'phenology', name: 'PHENOLOGY', legend: "a 7 by 24 calendar bed · every occupied hour flowers around its tiny km numeral · ride counts swap in on beats", camera: CAM(24, 56, 1.9 * 0.88) },
    { id: 'chronobloom', name: 'CHRONOBLOOM', legend: "24 hour numerals climb a double helix · weekday values bud between the rails · counts swap in on beats", camera: CAM(30, 50, 1.86 * 0.86) },
  ],
  odo: [
    { id: 'seedOrbit', name: 'SEED ORBIT', legend: "a central bloom ringed by tilted orbits of seed pods · each pod = a ride", camera: CAM(24, 44, 1.9) },
    { id: 'rings', name: 'RINGS', legend: "each ring = one ride · ring width = distance · outer edge = total so far · glowing bloom = longest ride", camera: CAM(26, 40, 1.72 * 0.9) },
    { id: 'vinegrowth', name: 'VINEGROWTH', legend: "cumulative distance climbs one flowering helix · each leaf = one ride · bells mark milestones", camera: CAM(30, 48, 1.78 * 0.86) },
    { id: 'fiddlehead', name: 'FIDDLEHEAD', legend: "cumulative distance unwinds a single fern spiral · leaflets = rides · outer bloom = current total", camera: CAM(20, 48, 1.7 * 0.86) },
    { id: 'seedpods', name: 'SEEDPODS', legend: "each glowing pod = one ride on the rising stalk · pod size = distance and fare · top bloom = total so far", camera: CAM(22, 64, 1.75 * 0.7) },
    { id: 'riverbend', name: 'RIVERBEND', legend: "the double bank traces time · each reed clump and bloom = one ride · root = longest ride", camera: CAM(18, 64, 1.78 * 0.72) },
    { id: 'rootspiral', name: 'ROOTSPIRAL', legend: "distance coils upward as roots · leaves = rides · blooms = milestones · top = total so far", camera: CAM(30, 44, 1.82 * 0.84) },
    { id: 'ringcount', name: 'RINGCOUNT', legend: "cumulative distance winds up a spiral stair · each step writes the running total · ride km swaps in on beats", camera: CAM(24, 52, 1.88 * 0.78) },
    { id: 'herbarium', name: 'HERBARIUM', legend: "a circular hanging rack of specimen tags · each ride stacks its hour over its fare and km · wire rings, threads and pressed flowers wrap the full space", camera: CAM(24, 60, 1.92 * 0.82) },
  ],
  receipt: [
    { id: 'fieldlog', name: 'FIELD LOG', legend: "one line = one specimen record · printed in time order", camera: CAM(0, 90, 2.6 * 0.72) },
  ],
};

export function artMetaCount(preset: PresetId): number {
  return ART_META[preset].length;
}
export function artMetaAt(preset: PresetId, index: number): ArtMeta {
  const list = ART_META[preset];
  return list[((Math.trunc(index) % list.length) + list.length) % list.length];
}
