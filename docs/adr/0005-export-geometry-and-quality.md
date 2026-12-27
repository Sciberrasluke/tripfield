# ADR 0005 — Display-relative 2560 PNG export and adaptive quality ladder

**Status:** accepted (M5 export fixes, M7.2a)

## Context
- Save image must work on phones without blowing GPU/canvas limits, produce a clean deterministic image at a useful resolution, and look like the screen (marks shouldn't shrink into a 2560px canvas).
- Frame rate varies wildly across phones; a fixed DPR 2 render can drop to single-digit fps. The plan's B.5 ladder existed but was not wired until M7.2a. Early wiring attempts oscillated on borderline devices and mishandled non-ladder device pixel ratios.

## Decision
- **Export layout (pure `exportLayout(viewW, viewH)` in `src/render/exportPng.ts`):** validate the view (invalid → 2560×1440 at scale 1); compute exact backing `width×height` with long edge 2560 and rounded aspect; `pointScale = width / displayWidth` preserves CSS-relative point/text proportions. `exportPng` creates the canvas already at final backing size, passes `pixelRatio:1` + `pointScale` + `preserveDrawingBuffer` to `FieldRenderer`, renders at logical = export pixels (no pre-inflate, no setSize rounding), excludes HUD/overlay/passive shift/audio/dim-state, and always `dispose(true)` → `forceContextLoss()` so repeated exports can't exhaust WebGL contexts. Opening More commits idle drift into the camera so the saved image matches what the visitor saw.
- **Quality ladder (`src/render/quality.ts`):** fixed `SCALES = [2, 1.5, 1, 0.75, 0.6]`. Startup scale = largest rung ≤ min(devicePixelRatio, 2), floor 0.6, applied during construction. 30-frame windows: average >22 ms steps down one rung; average <14 ms accumulates good frames, stepping up after a good streak; required streak doubles on each down-step (cap 300) to damp oscillation; reset on preset/trip/reduced/visibility change. `actions.ts` feeds frame dt and applies `engine.setPixelRatio(scale)`; LED uses `basePr/6` on whichever rung is active. Engine loop stays alive during sweeps so dt reflects real frames.
- Replay/scrub perf: renderer loop kept alive while sweeping; aggregate CITY/CLOCK and RECEIPT rebuilds coalesced; scrub pass-by crossing uses a cached sorted index and binary search; audio nodes disconnect on retirement.

## Consequences
- PNG is exactly e.g. 1183×2560 for a 390×844 viewport, deterministic sizes across aspect ratios, ~1.7–2.1 s on the dev host; tests cover `exportLayout` and e2e IHDR exactness.
- Device behaviour between rungs settles instead of flipping; real-device FPS remains unverified until phone QA.
- Any new visual layer must state whether it is exported; keep export free of transient/highlight/audio state.
