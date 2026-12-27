# ADR 0002 — Six presets as pure builders; adaptive availability; closure controller exception

**Status:** accepted (M2–M5.0, updated M6–M7)

## Context
The art direction names six transport-native views (ROADS, CLOCK, ODO, COMPASS, RECEIPT, CITY) built in that order, not copies of Ryoji Ikeda's screens. Real Uber exports vary: missing coordinates, missing distances, only dates/time, cancelled rides, split CSVs, mixed currencies. We needed (a) predictable contracts so each view is testable and changeable in isolation, and (b) graceful adaptation without a blank artwork.

## Decision
- Every view is a pure module under `src/render/presets/<view>.ts` exporting a `PresetDef` (static `id`, `name`, `voice`, `aggregate`, `legend`, `readout`; `build(trips, cutoff, seed) → PresetScene`: points/lines/text/bounds/camera/aggregate/hits). The contract lives in `src/render/types.ts` and plan B.10; the registry is `src/render/presets/index.ts`.
- Only `src/render/engine.ts`, `src/render/marks.ts` (shader materials/colour constants) and `src/render/camera.ts` (camera/vector maths) import `three`; presets emit Float32 arrays/buffers, not meshes/materials, and never import `three`/DOM.
- Availability is computed once from data (`src/data/summary.ts`) and gates chips/replay/default preset: ROADS needs a full endpoint coordinate pair, CITY pickups, COMPASS pair+distance, CLOCK/ODO positive distance, RECEIPT time only. Default opens the first available of ROADS → CITY → CLOCK → RECEIPT; unavailable chips are disabled with title + aria-label reason; a dismissible notice explains what changed.
- The app controller (`src/app/actions.ts`) stays a closure controller (documented exception to the ≤300-line module guide) because ~40 mutable UI locals are tightly coupled; pure logic is extracted into `scene.ts`, `render/*`, `share/*`, `audio/*`. (`share-export.ts` was removed in v2.28.0.) M5.0 rejected a mechanical split as a regression risk.
- Replay/first light are store-driven sweeps over `cutoff`; preset switching rebuilds the scene and crossfades. `cutoff` is inclusive (`t0 <= cutoff`) and hidden marks use the same `aTime` attribute across presets.

## Consequences
- Changing one view's art touches one preset file + its tests; changing the contract is an explicit cross-cutting change with plan updates.
- Six preset ids are frozen in the share format (`PRESET_IDS` in `src/share/url.ts`, Appendix C); adding/removing a view is a product + codec change, not an art tweak.
- Aggregate views (`aggregate: true`: CITY, CLOCK) and RECEIPT rebuild on trip crossings, coalesced in `actions.ts` to keep scrubbing responsive; RECEIPT card text is drawn on a 2D canvas texture.
- A new export shape (e.g. experiences CSV) only needs a loader alias/normalise rule; products are free-form so seasonal/luxury services need no allowlist.
