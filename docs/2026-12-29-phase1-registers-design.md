# TRIPFIELD Phase 1 — registers, new families, cinematic pass, composed score

Status: **built on local branch `art/phase1-registers` (not pushed/deployed).** Phase 1 (the "get real variety, composed" pass).
Companion to `docs/2026-12-28-timeframe-controls-plan.md` (v2.46.0). This reopens the art
ambition that `docs/2026-12-21-art-direction-pass.md` started but did not finish.

## 0. The reframe (agreed with the owner)

Stop treating the ride as *raw material for flowers*. Treat the ride as **the place where
three things meet**, and stage that relationship as the piece:

- **SIGNAL** — technology: the machine's own record, made visible as a medium.
- **GROWTH** — nature: the record re-organised into living systems.
- **PLACE** — geography: the real ground the trips happened on.

The *flower* becomes one GROWTH form among many. The "movement" of the work is the
**cross-dissolve between the three registers**, governed by a single rule and a clear
narrative arc. That is what makes it *composed* instead of "a loop of one point cloud."

**Owner-relaxed constraints** (2026-12-29): the old hard caps "entry ≤ 200 KB", "60 fps on
mid Android", "reduced-motion honoured" and "audio click-gated" are **no longer ceilings**.
New targets: **optimise as best we can; 30 fps on mid Android is an acceptable floor**;
bundle may grow but stay sane; audio still only starts after a user gesture (browser
autoplay policy, not a design choice — keep that). Reduced motion still means *no autoplay*,
but we may now use *richer stills* (a composed register still, not just act 0).

**The filter for everything: the poster test.** Every frame must read as a poster — strong
silhouette, high contrast, disciplined negative space, a legible focal point. 3D depth is
the *reward for dwelling*, never the *reason a frame works*. If a look is muddy when
flattened to a 9:16 clip, it fails.

## 1. Why the current art looks the same (diagnosis)

The sameness is a **medium** problem, not a data-mapping problem. Every one of the 44 forms
flows through the *same* contract: a `PresetScene` of glowing **points (4 glyph shapes),
lines, and text**, rendered by **one** additive-glow point/line shader (`src/render/marks.ts`,
`engine.ts`), then re-tinted by 12 "finishes" that are really just **palette + glyph +
texture** swaps (`ART_STYLES` in `src/render/cycle.ts`). So phyllotaxis, growth rings, ferns
and the seedhead all come out as **dots-and-strings on black, rearranged.** The 12 finishes
change the *tint*, not the *material or the frame.*

The discipline that makes TRIPFIELD a *reliable app* (privacy, bundle, 60 fps mobile, one
renderer) is exactly what capped the art. **The fix is to widen the rendering vocabulary and
the post-pipeline, not to rearrange the points.**

The reference set (`TRIPFIELD REF/`: Ikeda, cnrd.art, dwcminh.ascii, caroleann.vi,
samuelpietri, superhiro.psd, hajime.kutsuwada, babinunes) confirms where the variety in the
pieces the owner likes actually comes from: a **single governing rule + a disciplined
palette + a repeated shape vocabulary + a narrative arc across time**, each piece *committing
to a register* with its own material, motion and palette.

## 2. The three registers (the new spine)

Each register is a *stratum* the cycle moves between. A register has: a governing rule, a
material (a rendering treatment, not just a palette), a palette discipline, a motion
language, and a palette of 2–3 finishes specific to it (not the 12 generic ones).

### SIGNAL — technology (the machine record, made a medium)
- **Governing rule:** "the data is the artwork, not a stand-in for it." No metaphor. The
  CSV itself — timestamps, km, fares, city codes — becomes luminance, type, grid and pulse.
- **Material:** monochrome or 1-accent-on-void; **dense data-text** (dwcminh number-rain:
  columns of timestamp/km/fare characters, luminance-mapped), **luminance topography**
  (Ikeda's cellular/infrared heat-map look: a 2-D field of value → colour, thin grid lines,
  small boxed annotations), **glitch / CAD line-work** (cnrd: flat vector primitives,
  uniform stroke, schematic red/yellow/blue on void, circuit-trace ladders + gear rosettes).
- **Motion:** scans, streams, resolves seed→burst→grid; a steady data pulse that the audio
  groove locks to.
- **Palette discipline:** near-black `--void`, one `--acid` or `--scan` line, monochrome
  white/grey data; no floral tint.
- **Where it lives:** a new register in the art pool, plus a **post pass** (value→luminance
  field, thin grid overlay, scan-line). This is the register that makes the "composed, not
  random" score live (the data *is* the score).

### GROWTH — nature (the record, re-organised into life)
- **Governing rule:** "the movement of a life feels *alive*, not logged."
- **Material:** not just flora. **Living systems:** seasonal weather fronts, river deltas and
  tides, mycelial migration flocks, tidal pools, aurora, **bioluminescence**, geology.
  Volumetric luminance (caroleann's particle-cloud-resolves-into-bloom) with *real* volume
  (bloom/volumetric post, not flat points).
- **Motion:** growth, drift, resolve (cloud → solid bloom), breath.
- **Palette discipline:** the current 12 finishes live *here*, but with **per-form material
  cues** (volumetric vs crisp) so a bloom reads as a bloom, not dots.

### PLACE — geography (the real ground)
- **Governing rule:** "you were *here*." The real terrain/city the trips happened on, as a
  legible **ground / horizon / plinth**, not a background. Uses the `regionMap` that already
  exists (`src/render/presets/shared.ts`) but *drawn as a ground the other registers grow
  from*, in the cnrd brutalist-frames-the-sky register (hard ground plane + glowing
  structures + a particle sky above).
- **Material:** a low ground plane with regional plinths/footprints (the 4 `regionMap`
  panels), a horizon line, optional subtle topographic shading from the robust hulls.
- **Motion:** slow camera *over* the ground; the other registers dissolve in above it.

**The cycle choreography:** acts are now tagged by register. The endless loop walks
SIGNAL → GROWTH → PLACE (or a data-led permutation the programme chooses) with the existing
3.4 s cross-dissolve, so the work *changes register* instead of just "next flower." A
governing rule (e.g. "the newest data always closes on SIGNAL, the origin, before looping")
gives it the narrative arc. This is the single biggest "composed" win and it is cheap: it
reuses `cycle.ts`, `programme.ts` and the dissolve.

## 3. What Phase 1 ships (concrete scope)

### 3.1 New art families (distinct *materials*, not just new flowers)
Add families so each register has a real look. Target **~8–12 new forms** total, each in its
own register, each passing the poster test. Suggested first set (tunable):

SIGNAL (3–4):
1. **DATA-RAIN** — columns of monospace characters (time / km / fare / city code), falling,
   luminance-mapped to value, Ikeda-grid overlay. The number-rain register made first-class.
2. **LUMINOUS FIELD** — a 2-D value field (e.g. a heat map of rides-per-hour × weekday)
   rendered as an infrared cellular topography with thin iso-lines and boxed data annotations.
3. **CIRCUIT / SPECTRUM** — cnrd register: uniform-stroke schematic lines, gear-rosette
   anchors, 3-hue (acid/scan/ink) on void, "circuit-trace ladder + radial gear" composition.
4. *(optional)* **SIGNAL TUNNEL** — a perspective corridor of vertical light-streaks
   converging on a vanishing point (Ikeda data-tunnel), the immersive 2.5-D moment.

GROWTH (3–4):
5. **VOLUMETRIC BLOOM** — caroleann: a particle cloud that *resolves into* a volumetric
   luminance form (needs the bloom post). Petal/mushroom/seedhead as *volumes*, not dots.
6. **WEATHER / DELTA** — a river-delta + weather-front growth system: branching channels,
   tidal pulses, fronts sweeping. Nature, not flora-only.
7. **BIOLUMINESCENCE / FLOCK** — a migratory flock / mycelial current of thousands of tiny
   luminous motes with flow-field motion (babinunes / hajime particle-ribbon register).
8. *(optional)* **AURORA** — a slow rippling luminous curtain, value-driven by time-of-day.

PLACE (2–3):
9. **GROUND / TERRAIN** — the regional ground: 4 `regionMap` panels as plinths/footprints,
   a horizon, the other registers growing above it. The "you were here" frame.
10. *(optional)* **HORIZON CITY** — a low skyline of the busiest places (canopy data) on the
   ground plane, brutalist-framing-a-sky.

Each new form is a **pure `PresetScene` builder** (no three/DOM) matching the existing
contract, tagged with its register + material + needs (coords/fare/etc), added to
`artRegistry.ts` (metadata + camera), `arttypes.ts` (builder), and `programme.ts`
(`FORMS` meta + register). The renderer must gain the new materials (see 3.2/3.3).

### 3.2 The cinematic post pass (the "motion designer" jump)
The engine today only has a **grain/noise** pass. Add a real post-pipeline (in-bundle, no
new dep — Three.js ships `EffectComposer` + `UnrealBloomPass`, `ShaderPass`, `RGBShiftShader`,
`BokehPass` in the same package we already use; verify which are in the installed build and
import only what exists, else hand-roll a 2-pass bloom):
- **Bloom** (soft luminance glow) — turns point fields into *volumes*; the caroleann/
  superhiro luminous look. Driven by a `bloom` material flag per form.
- **Chromatic aberration + subtle vignette** — the macro light-scan / "viewing through a
  device" register; very low strength so it's a texture, not a distortion.
- **Depth of field** — optional, off by default, on for the "dwell" close-ups (Phase 3 hook).
- **Luminance/value field + scan-line + thin-grid overlay** — the SIGNAL post look.
- **Register-aware tone** — the composer grade shifts subtly by register (SIGNAL cooler +
  flatter, GROWTH warmer, PLACE ground-anchored), reusing the existing HDR/PQ grade pass we
  already have for export so live + export agree.
- All post passes must be **skipped when a form sets `bloom:false`/`post:'none'`** so the
  40 existing forms look exactly as today (no regression), and the pass must be **off when
  reduced-motion is set** (still images, no shimmer). Budget: one extra scene render to an RT
  + bloom; measure the frame cost and let the existing quality ladder step the post down on
  weak GPUs (30 fps floor).

### 3.3 The composed score (audio) — Phase 1 pass
Today's score is "similar/random" because every ride fires the *same* formula (hour+weekday
→ degree, fare → octave) over a *static* pad: a repeated gesture, not a composition.
Restructure `buildRichScore` (same Web Audio graph + `voices.ts`, no new assets, still
deterministic) so **each data channel has one clear musical job** and the piece *moves*
instead of looping one chord:
- **Rhythm / groove:** a steady pulse whose **tempo and note density come from the data**
  (mean ride length → pulse period; ride gaps → rests; a 4/4 grid so it feels *composed*).
  The visual data-pulse and the audio groove **lock to the same clock** (the SIGNAL register
  becomes literally the drum).
- **Melody:** km + time-of-day choose the *contour* (a line that rises on long rides, falls
  on short ones), not just a random degree.
- **Harmony:** the pad/chord *moves through the piece* — a verse→chorus-like relationship,
  a cadence at each act boundary, tension/release over the cycle — instead of a static loop.
- **Timbre:** product / city shape the voice (a city = brighter, a fare spike = a bell),
  so "what you rode in" is *heard*.
- **Phrases:** motif → sequence → variation → climax → cadence, so the data fills the
  *content* while the *structure* is authored. Deterministic, so it renders cleanly into the
  story-video export. A **groove layer** the visuals can lock to (reuses the existing
  audio-reactive uniforms).

## 4. Register the new forms + choreograph the registers
- Add `register: 'signal' | 'growth' | 'place'` and `material` to `FormMeta` (programme.ts)
  and `ArtMeta` (artRegistry.ts).
- Extend `ART_STYLES` with **per-register material cues** (bloom / field / line-only) so a
  finish can carry a material, not just a tint.
- The programme's per-view lottery now *weights by register mix* so every view's chapter
  spans the three registers (data-led, as today, but with the register as a first-class
  axis). The cycle dissolves between registers.
- **Backwards compat:** the 44 existing forms keep working unchanged (they default to
  GROWTH register, no post). New forms opt into post materials.

## 5. Performance + privacy invariants (kept, or explicitly changed)
- **Kept:** no new *runtime* network, no storage/cookies; all in-tab. Post passes and
  families are in-bundle (Three.js post + our own builders). New deps: ideally **none**
  (Three already present); if a post dep is truly needed it must be Three's own sub-paths or
  recorded as an ADR. No audio assets (procedural only).
- **Changed (owner OK):** entry may exceed 200 KB; 30 fps floor on mid Android; reduced
  motion = composed stills (register-aware), audio still gesture-gated.
- **Added:** measure + assert the post-pass frame cost; the quality ladder must step the
  post pipeline down (bloom off first) to hold the 30 fps floor. A perf guardrail test.

## 6. Testing + visual QA (Phase 1 exit)
- Unit: every new family = a pure builder test (geometry invariants: bounds, hits,
  register/material/needs, determinism, zero-trip scaffold). Post pass: a "skipped when
  post:'none'" test + a reduced-motion-off test. Score: a "moves" test (assert the pad chord
  differs across acts / a cadence at the boundary) + determinism + a groove-clock test.
- E2E: load a sample, open each view, verify a SIGNAL/GROWTH/PLACE form appears, post pass
  on, story video export still encodes (now with the new score).
- **Visual QA (owner is the judge):** render the new families at 320/390/1440 + a 9:16 clip,
  run the poster test frame-by-frame, listen to the new score on real speakers. Ship the
  frame sheets + a short clip for review before any integration is "done."

## 7. Open calls (owner decides)
1. **Register mix ratio** per view: equal 1/3-1/3-1/3, or data-led (e.g. a big-city export
   leans PLACE, a long-distance one leans GROWTH)? *(I'd pick data-led.)*
2. **SIGNAL as the default opening register** (the work *starts* on the machine record, then
   grows)? Or open on GROWTH (the flower)? *(I'd open on SIGNAL for the reframe; it's the
   "this is data" thesis.)*
3. **Post intensity:** cinematic (bloom + CA + register grade) vs restrained (bloom only).
   *(Poster test says: cinematic but low-contrast-safe.)*
4. **Which 3–4 of the ~10 families** make the first cut, to keep the pass shippable.
   *(I'd open with DATA-RAIN, LUMINOUS FIELD, VOLUMETRIC BLOOM, GROUND/TERRAIN — one clear
   face per register.)*
5. **Audio:** full composed restructure now, or groove + moving harmony first (melody
   contour as Phase 1.5)? *(I'd do groove + moving harmony now, melody contour next.)*

## 8. Sequencing (subagent waves)
- **Wave 1 (parallel, disjoint new files):** post pass (`render/post/`), SIGNAL families
  (`render/families/signal.ts`), GROWTH families (`render/families/growth.ts`), PLACE ground
  (`render/families/place.ts`), composed score (`audio/score2.ts`). Each subagent owns one
  disjoint file/module; no two touch the same file.
- **Wave 2 (integration, parent-guided):** register families into `artRegistry`/`arttypes`/
  `programme`, wire the post pass into `engine.ts` render loop, wire `score2` into
  `schedule.ts`, extend `ART_STYLES`, add tests, build, visual QA, owner review.
- **Wave 3 (owner sign-off):** fix the register mix / opening register / intensity per §7,
  tighten, then (separately) Phase 2 (composed audio depth) and Phase 3 (immersive
  dwell + generative splatting).
