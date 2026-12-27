> v2.35.0 note: FIELD LOG is now a single art type, FIELD LOG. FARE BLOOM, PRESSED WAYBILL and
> STAMP GARDEN were removed, so references to those three below are a record of that pass only.

# Art-direction pass: distinction, density and 3D fill

Revision pass after review of the personalised programme. Goal: every art type must read as its
own piece at first glance, fill the screen, and use the same procedural, data-driven language.
No photorealistic tiles, no new assets, no network. Everything below is pure geometry.

## Shared layer: `src/render/ambience.ts`

Every art form passes through `decorateScene(preset, id, scene, seed)` inside `buildArtScene`:

- Adds seeded ambient 3D marks that are **not** data readouts: drifting motes with spark
  crosses, floating cupped petals, tilted orbit arcs, wind wisps, hanging threads and ink
  flecks. Counts and mixes vary per form; all are deterministic and always visible at reveal.
- Extends ambient volume vertically beyond flat scenes (`hy >= 1.5`) so portrait screens, which
  see far more world height per width, still have pollen/petals/orbits above and below the art.
- Applies a per-form screen-fill factor and camera angle (`FILL` / `ANGLE` maps) so no form sits
  small in a void; angles vary between sister forms (distance, height, az/el).
- Ambient geometry stays inside (or surrounds) the authored bounds so the camera never zooms
  away from the data-driven shape.

## ROOTS

- **FIELDNOTES** rewritten: a dandelion clock of type. One stem, a Fibonacci sphere of fine
  filaments; each ride is a filament with a tiny km numeral at its seed tip (hour swaps in on
  beats). Loose hour numerals drift off the globe.
- **SPECIMEN** rewritten: one herbarium-case flower. Broad cupped petals carry tiny fare numerals
  along their veins; the stamen is a golden spiral of hour numerals; leaves carry date labels;
  fine double frame and typed plate.
- **ROAD BOUQUET** rewritten: a florist's vase holding one arcing route per stem, lifting blooms
  into a full 3D bouquet. Direction from bearing, height from distance, bloom size/colour from
  fare; side buds and baby's-breath fill the gaps. No longer a ground cluster.
- **LILY** rewritten: a night pond of large lily pads, ripples, broad lotus blooms and taller
  buds on curved stalks; no longer a dot cluster.
- **FERN** rewritten: one great crown of fronds in three D-swept layers; each ride is a frond
  angled by bearing and sized by km. Fixed the `frond()` primitive ignoring its `base` point,
  which had collapsed every frond to the origin and blown out the centre.
- **SEEDFALL** rewritten: floating dandelion clocks lifted high above the ground, plus detached
  pappus seeds drifting through the upper air; bounds raised so the top heads are never cropped.
- **MYCELIUM** brightened and widened: stronger root networks, root runners from each panel and
  a taller spore cloud, so it reads as a colony instead of a faint sketch.
- **VINE** and **GRASSWAY** kept as the anchors (VINE is the most distinctive ROOTS form);
  both receive only the shared ambience and a mild screen-fill adjustment.

## CANOPY

- **GREENHOUSE** rebuilt around bright ribbed glass domes (7 meridians, 4 latitude rings,
  oculus, glints) with taller raised plants and hanging bell baskets for drop-only places.
- **MEADOW** rebuilt as a low field of oversized daisies: broad ground leaves, 12 to 17 petals,
  dense pollen bosses, small drop-off buds; distinct from GRASSWAY's grass field.
- **MUSHROOM** rebuilt with much larger caps, ground halos, clusters of small companion caps
  and a denser spore cloud.
- **LIANA** rebuilt as a canopy curtain: two overhead boughs with leaves, data lianas hanging
  down with coiling tendrils, bells and a bloom at the foot; hairline empty vines fill gaps.
- **CITY IN BLOOM**, **CANOPY** and **REEF** keep their structures with the shared fill pass.

## HELIOTROPE

- **DANDELION** rewritten as a true 3D Fibonacci seed sphere (no longer a one-sided fan from
  daytime hours), with stem, leaves, tufts and a ring of detached seeds.
- **TENDRIL** rewritten as a climbing trellis: central pole and spiral vine, with each ride a
  helical tendril at a golden-ratio height around the mast ending in a bell.
- **FERNROSE** rewritten as a three-band pinwheel rose window: evenly spaced fronds twist by
  bearing and arc in 3D around a seed-head heart; scaffold rings and open centre.
- **LOTUS**, **HELIOTROPE**, **SEEDMOBILE** kept, with shared fill and closer framing.

## BLOOMCLOCK

- **PHENOLOGY** rewritten: a 7 x 24 calendar bed of small typographic flowers. Occupied hours
  are petal rings around tiny km numerals (count swaps in on beats); empty cells carry bud
  marks; strong tray lattice and day/hour labels; near top-down camera.
- **CHRONOBLOOM** rewritten: a double-helix clock tower. 24 hour numerals climb the spiral
  stair; weekday values bud between the rails as smaller numbers with tiny petals.
- **CIRCADIAN** now shows a full 24-hour wreath with radial spokes and ghost buds for sleeping
  hours; **TIDEPOOL** completes its clock with ghost pads, stars and spokes; **REEDBED** adds
  empty-hour reeds; **PHYLLOTAXIS** adds a guide spiral, ticks and dim leaf for all 168 slots
  with brighter occupied leaves; **CLOCKVINE** adds a counter-winding helix and ghost leaves
  at every empty hour so the full double helix fills the height.

## RINGS

- **RINGCOUNT** rewritten: cumulative distance winds up a wide 3D spiral stair; every step
  writes its running total in small numerals (ride km swapped in on beats), with spokes to
  the mast and a bloom at the top total.
- **HERBARIUM** rewritten: a hanging rack of long pressed specimen tags. Each ride hangs from
  a wire, hour stacked above fare and km, inside a pointed tag outline with a tiny pressed
  flower underneath; empty hairline tags fill the gaps.
- **RINGS**, **VINEGROWTH**, **FIDDLEHEAD**, **SEEDPODS**, **RIVERBEND**, **ROOTSPIRAL** keep
  their structures, receive shared fill and closer framing.

## FIELD LOG

FIELD LOG, FARE BLOOM, PRESSED WAYBILL and STAMP GARDEN keep their receipt/herbarium language;
they receive shared ambience (ink flecks, petals, motes) and tighter framing so they fill the
screen. No new map tiles, assets or external requests are introduced anywhere.

## Verification

- Unit suite: 32 files / 282 tests.
- Manual sweeps forced all 47 art types on the Long haul demo and exercised force/step/resume,
  tabs, mobile layout and zero console errors.
- Bundle at v2.33.0: initial JS ~239.5 KB gz; at v2.34.0 it is 240.9 KB gz; total ~282.0 KB gz (soft budget warning remains).


## 3D depth pass (v2.34.0)

After review of SPECIMEN as too flat, every procedural form that lived mostly in one plane
was rebuilt so it has volume on all three axes and stays interesting when orbited:

- **SPECIMEN** is no longer a herbarium card. Petals cover the whole sphere on Fibonacci
  directions, each petal a cupped leaf on its own tangent with fare numerals and an hour along
  its midrib, two-pronged tips, a seed head and 46 hour fluff filaments at the core, four
  leaves spiralling around the stem, roots at the base and 34 loose hour/fare numerals orbiting
  on every axis. Camera 3/4, closer fill. No flat frame or plate.
- **FERNROSE** (HELIOTROPE) is a spherical vortex: fronds leave a Fibonacci sphere in every
  direction, each curling off the surface along a tangent, arching outward along the radial;
  four tilted great-circle hoops give an armature and spores lift in all directions. It reads
  the same from any side.
- **HERBARIUM** (RINGS) is a circular hanging rotunda: three wire rings at different radii and
  heights around a central mast, specimen tags hanging all the way around (outer and inner
  rings), each tag stacking hour over fare and km inside a pointed outline in its local
  tangent-vertical plane, with a tiny pressed flower below; loose threads and petals fill depth.
- **PRESSED WAYBILL** (FIELD LOG) is now three curved paper leaves orbiting a tall stem in
  3D: each leaf is a folded arc with row rules, corner beads and a centre crease; fare rows
  pair a date with a fare on the leaf face, distributed across all three leaves; a full crown
  bloom, roots, leaves and loose numerals complete the volume.
- **STAMP GARDEN** (FIELD LOG) is a stamp lantern: one stamp per city or month wrapped around
  wire rings at staggered heights, each perforated frame in its tangent-vertical plane with
  radial ties, a flower growing straight outward and a seed-head crown on the mast. Stamps are
  bolder, larger and filled with perforation beads.
- **TIDEPOOL** (BLOOMCLOCK) lifts its water-lily pads onto slender stems at stepped heights
  (pad height = km plus weekday tier), with local ripples and hatching, so the clock is a
  tiered 3D pond rather than a flat disc.
- **BEARINGS** (HELIOTROPE) gains an elevated double bezel, 12 support posts with degree
  numerals, a central spindle and seed head, plus vertical drop lines from every ray tip to
  the floor, giving the compass height as well as a plan.
- **PHENOLOGY** returns to a 3/4 camera so the 7 by 24 bed reads as a raised calendar garden;
  **FERNROSE**, **SPECIMEN**, **HERBARIUM**, **STAMP GARDEN** and **PRESSED WAYBILL** received
  closer fill and brighter linework so they read in the darker finishes too.

Verification for this pass: orbit drags across SPECIMEN and HERBARIUM confirm the forms remain
full from the front, side and back; all 47 forms forced again with zero console errors.
