# TRIPFIELD Phase 1B — world shaders and audio-reactive screen FX

Status: **built and wired on local branch** (not pushed/deployed). Supersedes the literal chart-like forms from Phase 1.

## The correction

Phase 1's new forms (CIRCUIT, LUMINOUS FIELD, DATA RAIN, GROUND TERRAIN, WEATHER DELTA)
encoded trip data literally: axes, weekday rows, a contained text rectangle, a ground
diagram. Rendered with the same thin points/lines on black, they read as *charts in a 3D void*.
The owner's references (Ikeda, dwcminh, caroleann, hajnime, samuelpietri, babinunes, cnrd,
iamfesq) are immersive, full-bleed, volumetric, and constantly change; they are not dashboards.

## New rules

1. **Data is choreography, not a chart.** Trips set density, speed, palette, complexity,
   object types, cut rhythm and effect strength. No axes, rows, unit labels, legends or
   visible data tables in the art.
2. **Full-bleed worlds with depth and volume.** Every form fills the frame in 3D:
   raymarched tunnels, volumetric particle fields, fog-lit organic volumes, terrain horizons.
3. **A second language: 2D motion graphics / screen-space FX** reacting to the procedural
   audio (level, bass, high, beat): chromatic slices, RGB split, strobe flashes, palette
   breaks, feedback trails.
4. **Dramatic change.** Hard cuts, palette flips and effect bursts between acts; every act
   should look different from the last.
5. **Theme is feel, not diagram.** Flora / nature / sci-fi / ride–geography are the mood and
   the generative system; data shapes its behaviour.

## Architecture

- `src/render/worlds/worlds.ts` — `WorldId`, `WorldParams`, `WorldLayer` (a full-screen
  `Mesh` living in the engine's scene, `depthTest:false`, `renderOrder:-1000`, own
  fragment shader per world). Uniforms: `uTime, uSeed, uEnergy, uDensity, uSpeed, uPalette,
  uComplexity, uLevel, uBass, uHigh, uBeat, uCameraAz, uCameraPol`.
- `src/render/types.ts` — `PresetScene.world?: { id: WorldId; params: WorldParams }`.
- `src/render/engine.ts` — when a scene has `world`, the WorldLayer's mesh is shown and the
  point/line/glyph layers are skipped; legacy scenes hide the world mesh. `setMotionTime`
  feeds time; `setAudioReactive` feeds audio; camera az/pol feeds the world parallax.
- `src/render/post/fx.ts` — `FX_SHADER` (chroma slices, RGB split, beat flash, palette
  break) appended to the post pipeline and enabled only for world forms. Driven by audio.
- Phase 1's 8 forms are replaced by world forms; the four chart-like forms are gone.

## Worlds (first set)

SIGNAL: `ikedaTunnel` (infinite raymarched grid/bar tunnel), `asciiVoid` (perspective grid of
luminous glyph-like marks, dwcminh), `vectorStorm` (cnrd rotating rosettes/ladders, 2D).
GROWTH: `mycelialBloom` (domain-warped organic volume, warm), `deepField` (volumetric fog +
particle ocean, bioluminescent), `particleOcean` (layered parallax star/ocean field).
PLACE: `terraIncognita` (fogged ridgeline horizon with light routes), `auroraFront` (volumetric
luminous curtains over a dark horizon).
FX: `chromaBreak` (2D glitch/flash motion graphic) attached to selected worlds.

Each world uses the same params interface derived from trips:
`{ seed, energy, density, speed, palette, complexity }` — never a literal depiction of data.


## Phase 1C revision (owner feedback)

- **Removed the global horizontal slice shear** from the screen FX entirely. FX are now tailored per
  form via `uMode` (classic / chroma / scan / flash / blocks / poster / feedback); each world picks
  its own, and the original mark art types get the subtle `classic` treatment as an experiment.
- **Colour cohesion:** every FX mode blends toward the shared TRIPFIELD ramp (void → ink →
  acid/scan accent) so the worlds sit in one palette family; mode 6 is a full duotone/poster break
  for the 2D motion-graphics forms.
- **ikedaTunnel → BLOOM CORRIDOR:** the bars/rails tunnel is replaced by a receding corridor of
  **geometric flowers** — petal count, radius, rotation and spacing are picked from the trip
  params (density, energy, complexity, palette, seed) and drawn as precise rose-curve outlines,
  inner rings, spokes and seed dots. Still sci-fi/geometric, now on-theme.
- Next: further pull the organic/landscape worlds back toward the geometric sci-fi language and
  tune each form's FX by eye in the dev menu.


## Phase 1D — After Effects-style authored event slate

Replaces the glitch/block/strobe/chroma modes entirely with the research-backed slate:

- **Base finish (always on, every form old and new)**: in the grade pass — soft diffusion +
  thresholded halation, fine 24 fps grain, and a whisper of the active ART_STYLES ink/accent
  palette. This is the "texture is the glue" layer, never audio-pulsed.
- **Event moves (three, audio-triggered, one at a time, trimmed like AE adjustment layers)**:
  1. `zoomThrough` (0.34 s): eased zoom-in + 8-tap radial streak + glow lift + lens breathing.
  2. `displacementReveal` (0.30 s): animated 3-octave fbm displacement, chroma-split turbulence
     and a soft light-edge dissolve that resolves into the form.
  3. `chromaticPunch` (0.22 s): prism radial RGB split + small scale punch + glow, keyed back
     to zero.
- **Scheduling**: on a beat edge (`audioBeat > 0.55`, 160 ms cooldown) the form triggers ONE
  move, alternating between its two assigned moves; between moves the pass is an exact
  passthrough (uActive < 0.5). No audio, no FX. No continuous filters.
- **Assignments**: every art type gets a deterministic distinct pair from the three moves
  (`fxPairFor` in arttypes.ts); worlds have authored pairs (BLOOM CORRIDOR [1,3], ASCII VOID
  [2,3], VECTOR STORM [1,2], etc.) exposed as `PresetScene.fx`.
- Still to do: apply the full ART_STYLES palette to world shaders (currently the base finish
  carries style ink/accent), forward-zoom flower corridor, and the object-motion pass.


## Phase 1E — curation: keep two, cut six

- **Removed from the catalogue** (user direction): VECTOR STORM (circuit), ASCII VOID (dataRain),
  MYCELIAL BLOOM (volumetricBloom), DEEP FIELD (flock), TERRA INCOGNITA (groundTerrain),
  AURORA FRONT (horizonCity). The dormant shader code remains only for reference/tests.
- **BLOOM CORRIDOR**: now an endless FORWARD ZOOM through flower shapes — blooms fly toward the
  camera from the vanishing point and pass through the centre of frame; petal count, size,
  rotation and arrival cadence come from the trip params.
- **PARTICLE OCEAN**: rebuilt as native Three.js geometry (not a full-screen shader): trip-grown
  geometric flower rosettes (petal count/size from km) scattered through a 3D volume, mixed with
  the original point glyphs (disc/ring/diamond/plus) and sparse typographic symbols. Camera orbit,
  zoom and hover readout work exactly like the original art types.
- Next: new art-type ideas for the vacated slots, designed around the geometric-flora-sci-fi
  language, the art style system, native 3D orbit and audio-triggered FX pairs.


## Phase 1F — four new native-3D forms + TRIPFIELD flower shapes

- New art types, all native Three.js geometry (orbitable, hover readout, style system, beat FX pairs):
  - **TRELLIS** (roads/ROOTS): arched architectural trellis, geometric flowers at the joints.
  - **GLASSHOUSE** (city/CANOPY): ribbed wireframe dome over a golden-angle bed of flowers.
  - **SIGNAL GARDEN** (compass/HELIOTROPE): spherical array of flower-shaped receivers facing out.
  - **SEED ORBIT** (odo/RINGS): central bloom ringed by tilted orbital shells of seed pods.
- **BLOOM CORRIDOR** flowers reshaped to the TRIPFIELD bloom language: two layers of pointed
  leaf petals with midribs + a ring of pollen dots (not cosine rose curves), still a forward zoom.
- **PARTICLE OCEAN** now uses the original `bloom()` builder for **one flower per ride**:
  x/z from pickup geography (golden spiral fallback without coords), height from km,
  petal count/layers from hour + fare, size from km, accent from fare rank; mixed with point
  glyphs and sparse symbols.
- Data → Bloom Corridor: energy = mean km + night share, density = log trip count + city count,
  speed = mean km + span, complexity = city count + mean fare rank, palette = seed + cities +
  fare rank; these set zoom speed, bloom spacing, petal count, size, accent mix and colour.


## Phase 1G — bloom language everywhere, CHANDELIER, Particle Ocean layout rules, chapter fit

- GLASSHOUSE, SIGNAL GARDEN, SEED ORBIT (and CHANDELIER) now use the original `bloom()`
  builder (layered leaf petals + pollen) instead of custom rose rosettes.
- TRELLIS removed; replaced by **CHANDELIER** (roads/ROOTS): three tilted suspended rings with a
  bloom() flower hanging per ride, crystal drops, orbitable 3D mobile.
- PARTICLE OCEAN layout rules: geography x/z blended with golden-angle disc when data is corridor-
  shaped, 16-pass minimum-distance relaxation (>= 0.17), local particle clouds around each
  flower, sparse symbols, and a jittered full-volume dust grid (edges/corners populated).
- Chapter fit: BLOOM CORRIDOR moved clock -> roads (ROOTS, journeys); PARTICLE OCEAN moved
  odo -> city (CANOPY, places/geography). CLOCK and RINGS keep their own conceptual forms.
