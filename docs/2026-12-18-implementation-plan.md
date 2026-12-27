# TRIPFIELD — implementation plan

> **Historical plan**, kept for contracts and decision history. Some v1 details were superseded; [`ARCHITECTURE.md`](ARCHITECTURE.md), `AGENTS.md` and [`SECURITY.md`](../SECURITY.md) describe the shipped system. (v3, model-friendly)

- **Date:** 2026-12-18 · **Status:** Approved v3 (historical).
- **Design intent & look:** `docs/2026-12-18-tripfield-design.md` (v3).
- **Touch / cursor / tilt contract:** `docs/field-response.md` — read before M2.8.
- **Current map and commands:** `docs/ARCHITECTURE.md`, `AGENTS.md`, `CHANGELOG.md`.
- **Golden fixtures:** `docs/reference-fixtures/` (`sample.csv`, `sample-uber.zip`, `expected.json`).

> **If you are the model executing this:** read §0 and §1, then work M0 → M7 in order. Every task names its files and its *Done when*. Copy code blocks from the appendices instead of inventing replacements. Do not add features, files or libraries that are not listed. If a step is impossible as written, stop and report the task ID — do not redesign.

> **v2 implementation note:** the shipped v2 (see `CHANGELOG.md`, `docs/ART_GUIDE.md`, `AGENTS.md`) supersedes the v1 task text for: autoplay loop + removal of play/scrub (`src/render/cycle.ts`, `actions.ts`), denser regional ROADS/CITY and 3D COMPASS/CLOCK, glyph/wave shader styles, generative v2 score (`buildRichScore`), and the notice copy (`Loaded N trips. Missing fields stay as gaps: …`). Legacy D.1 schedule, share format v1 and data contracts remain as specified.

> **As-built note (2026-12-19, v2.28.0):** several v1 details below are historical and superseded by the shipped app: `src/render/projection.ts` and its test were removed; `src/app/share-export.ts` and its test were deleted; the Copy-link sheet, play button and scrubber were removed (native file share + fixed-ratio PNG / 10-15-20 s story video replaced them); runtime dependencies now include `mp4-muxer`; act lengths are data-sized 6-32 s; current commands, test counts and gates live in `README.md`, `AGENTS.md` and `CHANGELOG.md`.

## 0. The job in one screen

TRIPFIELD is one static web page (Vite + TypeScript + Three.js; no framework, no backend). A visitor drops in an Uber data export (ZIP or CSV). The page parses it in the browser — nothing is uploaded — and renders their rides as an interactive 3D audiovisual artwork (six presets), with scrub, replay, optional sound, save PNG and an opt-in share link that carries the data in the URL fragment. Mobile-first; privacy enforced by CSP `connect-src 'none'`.

End state: `npm run check` + `npm run e2e` green · six presets · optional sound · share + PNG export · README boxes ticked · deployed to a static host (deployment deferred by owner 2026-12-18; see task 7.4).

**Never (these fail the build or break the product):**
- No network calls from app code, no analytics, no CDN fonts, no `fetch`.
- No trip data in localStorage / sessionStorage / IndexedDB / cookies; never put user data in `innerHTML`.
- No dependencies beyond §2; no React/Vue, router, state library, CSS framework or audio library.
- No second HTML file, no page reloads: screens are states over one canvas.
- Do not edit `docs/` to fit code; do not run `npm create vite` (the folder is not empty).
- Do not skip or weaken tests, the CSP step or the zero-request assertion.
- No unlisted scope (no accounts, no video export, no boot-time tilt prompt).

**If stuck, in this order:** read the first line of the error → re-read the task's "Done when" → run `npm run check` for type errors → compare with Appendix B or C → see F.6 common failures. Still blocked: stop and report the task ID.

## 1. What v3 fixes over v2

1. **Golden fixtures ship.** `docs/reference-fixtures/` was generated and checked during planning: `sample.csv` (42 rows → 40 trips), `sample-uber.zip` (same CSV at `Rider/trips_data.csv` + a decoy), `expected.json`. Copy them to `tests/fixtures/` at M1.0; do not regenerate them (v2's `buildCsv.ts` generator is retired).
2. **Initial preset fallback (M4.1).** On load the piece opens the first available view in the adaptive order `roads → city → clock → receipt` (ROADS needs a full coordinate pair; CITY pickups; CLOCK/ODO a positive distance; RECEIPT a usable time). Unavailable chips are `disabled` with a title hint, and the data notice explains what was adapted. No blank artwork on coordinate-less or field-poor exports.
3. **UTC is visible.** Readout date/time and the status-strip date use UTC and the readout card carries a small `UTC` tag (the export's times are UTC; don't imply local time).
4. **Zero-request test is robust.** `index.html` carries `<link rel="icon" href="data:,">`; the smoke test also asserts localStorage and sessionStorage are empty after load.
5. **No console output** in the app (the scaffold log is removed at M4).
6. **Audio unlock:** create `new AudioContext()` synchronously inside the sound toggle's click handler, before any `await`; iOS Safari otherwise blocks audio.
7. **Sweep vs scrub:** moving the scrub, switching chip/preset, or opening a sheet cancels any running first-light/replay sweep; replay never fights the user.
8. **Degenerate timelines:** when all trips share one `t0` (tMin === tMax), first light/replay do nothing and the cutoff is that single time.
9. **PNG export waits on fonts:** `await document.fonts.ready` before drawing the RECEIPT card or rendering the export.
10. **Hit records are part of the preset contract** (`PresetScene.hits`, B.10) so field-response focus works against real data; a parallel 2D `#overlay` canvas draws the highlight (no WebGL changes for focus).
11. **E2E tests a fresh build:** Playwright starts its own preview on `127.0.0.1:4173` with `reuseExistingServer: false` (stop any leftover process on that port first).
12. **Prose + tables aligned:** one legend per preset (F.4), one camera convention (B.3), one file tree (§4), and the touch/tilt contract lives in `field-response.md` with task IDs that match M2.8–2.10, M4.14–4.15, M7.3a.
13. **Deployment runbook:** `docs/deploy.md`. Host = Cloudflare Workers static assets (free plan, $0, HTTPS included). First publish: drop `dist` at cloudflare.com/drop and claim within 60 minutes; ongoing: `npx wrangler deploy` with the checked-in `wrangler.jsonc`. M7.4 follows that file. Alternatives (Pages, GitHub Pages, Netlify) and the Glitch shutdown are recorded there.
14. **M0 as built (synced into these appendices):** `npm run check` = `npm run test && npm run build` (the build includes `csp.mjs`); `tsconfig.json` lists `node` types and `vite.config.ts`; `vite.config.ts` uses `vitest/config` and `build.assetsInlineLimit: 0` (fonts stay as files, so the CSP `font-src 'self'` is never violated by Vite inlining a small font as `data:`); Playwright uses `127.0.0.1` and `reuseExistingServer: false`; the meta CSP omits `frame-ancestors` (ignored in `<meta>`) while `_headers` keeps it.

## 2. Ground rules

- Work in `~/Projects/tripfield` (Windows git-bash). Verified here: Node v26.7.0, npm 12.0.2. Not a git repo yet: `git init` at M0.
- `.gitignore`: `node_modules`, `dist`, `test-results`, `playwright-report`.
- Runtime dependencies **only**: `three`, `papaparse`, `fflate`, `@fontsource-variable/archivo`, `@fontsource/jetbrains-mono`, `@fontsource/instrument-serif`. Dev **only**: `typescript`, `vite`, `vitest`, `@playwright/test`, `@types/node`, `@types/three`, `@types/papaparse`.
- Commit after every task: `git add -A && git commit -m "M1.5 normalize + tests"`. Never leave main red.
- Modules ≤ ~300 lines; split if larger. Keep the tree of §4. **Documented exceptions (M5–M7):** `src/app/actions.ts` stays the closure controller (~1,400 lines; M5.0 extracted pure `scene.ts`/`share-export.ts` helpers instead of a risky mechanical split, ~40 coupled mutable locals); `src/audio/engine.ts` (~810 lines; graph, scheduler, voice budget and analyser in one state machine); `src/render/engine.ts` (~450 lines; renderer + marks + text + uniforms); `src/audio/voices.ts` (~390 lines; eight synth recipes), `src/render/controls.ts` (~330), `src/render/tilt.ts` (~330). Commit at each task group or milestone where practical; M5–M7 shipped as one verified commit (`a774fce`) because share/export, audio and adaptive quality met in `actions.ts`.
- Design doc wins over this plan only on intent/look; for anything else the plan's numbers win. Any real conflict: stop and report.
- One task at a time, top to bottom. A task is done only when its tests pass and `npm run check` is green (+ `npm run e2e` from M4).

## 3. Commands and gates

```bash
cd ~/Projects/tripfield
git init
npm install
npx playwright install chromium
npm run dev      # http://localhost:5173
npm run test     # vitest run (unit)
npm run check    # tsc --noEmit && vitest run && vite build
npm run e2e      # npm run build && playwright test  (stop old preview first)
npm run size     # gzip size of dist JS
```

`npm run test` exits 1 with zero test files — M0.4 adds a smoke test before the first `check`.

| Milestone | You build | Gate | Est. |
|---|---|---|---|
| M0 | skeleton, tokens, CSP build step, Playwright smoke | `npm run check` + `npm run e2e` | ½ d |
| M1 | data pipeline on the golden fixture | data tests green; `loadTrips` matches `expected.json` | 1 d |
| M2 | camera, shaders, engine, quality, projection, controls, focus/response, tilt | unit tests green | 2 d |
| M3 | six presets: roads → clock → odo → compass → receipt → city | preset tests green; six in registry | 3–4 d |
| M4 | shell + UI + first light + readout + LED + tilt wiring + e2e flow | `npm run e2e` green; 390×844 no overflow | 2 d |
| M5 | share encode/decode/URL, copy link, PNG export | round-trip + e2e share/export | 1 d |
| M6 | Web Audio engine, voices, event list, scheduler, wiring | audio unit tests + e2e toggle/replay | 2 d |
| M7 | perf, device QA, deploy, tag | F.5 checklist | 1 d |

**Cut line if M3/M4 run long:** ship ROADS + CLOCK + ODO + RECEIPT only (with M4 shell, M5 save-image, M7 deploy); move share link and sound to v1.1. Never cut tests, CSP or the zero-request assertion.

## 4. Final file tree

```
tripfield/
  index.html  package.json  vite.config.ts  tsconfig.json  playwright.config.ts  wrangler.jsonc
  public/_headers
  scripts/            csp.mjs, size.mjs
  src/
    main.ts
    app/                store.ts, actions.ts, scene.ts
    ui/                 boot.ts, rail.ts, sheet.ts, readout.ts, onboarding.ts, notice.ts, copy.ts
    data/               types.ts, aliases.ts, unzip.ts, csv.ts, normalize.ts, derive.ts, index.ts, limits.ts, summary.ts
    share/              encode.ts, decode.ts, url.ts, types.ts
    render/             engine.ts, marks.ts, camera.ts, controls.ts, quality.ts,
                        preset.ts, types.ts, replay.ts, exportPng.ts, receiptCard.ts, receipt.ts,
                        focus.ts, response.ts, overlay.ts, tilt.ts
    render/presets/     roads.ts, clock.ts, odo.ts, compass.ts, receipt.ts, city.ts, index.ts, shared.ts
    audio/              engine.ts, voices.ts, schedule.ts, scheduler.ts
    util/               seeded.ts, clamp.ts, hash.ts
    styles/             tokens.css, base.css, ui.css
  tests/                *.test.ts (25 files), fixtures/{sample.csv, sample-uber.zip, expected.json, README.md}
  e2e/                  smoke, flow, resilience, response, share, export, audio, quality (.spec.ts)
  docs/                 README.md, design, plan, field-response, research, deploy.md, reference-fixtures/, archive/v2/
```

## 5. Milestones in detail

### M0 — Skeleton (½ day)

| ID | Steps | Done when |
|---|---|---|
| 0.0 | `git init`; write `.gitignore`. | `git status` works |
| 0.1 | Write **Appendix A.1–A.5** verbatim: `package.json` (no deps yet), `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`, `src/styles/tokens.css`, `src/styles/base.css`. | `npm run dev` starts on 5173; page is #050506; console clean |
| 0.2 | `npm i three papaparse fflate @fontsource-variable/archivo @fontsource/jetbrains-mono @fontsource/instrument-serif`; `npm i -D typescript vite vitest @playwright/test @types/node @types/three @types/papaparse`; `npx playwright install chromium`. Then add the font import lines and CSS imports from A.5 to `src/main.ts`. | `npm run build` succeeds |
| 0.3 | Write `scripts/csp.mjs`, `scripts/size.mjs`, `public/_headers` (**Appendix E**). Keep the scripts from A.1. | `npm run build`; `grep -c "Content-Security-Policy" dist/index.html` prints 1; dev HMR still works |
| 0.4 | Write `tests/smoke.test.ts` (4 scaffold checks: index markup, package scripts, `_headers`, `wrangler.jsonc`), `playwright.config.ts` (A.6), `e2e/smoke.spec.ts` (F.1). | `npm run e2e` passes (0 requests after load, 0 errors, storage empty, CSP before scripts) |
| 0.5 | `git add -A && git commit -m "M0 skeleton"`. | clean tree |

**Gate M0:** `npm run check` and `npm run e2e` green; `npm run size` < 60 KB gz.

### M1 — Data pipeline (1 day)

| ID | Steps | Done when |
|---|---|---|
| 1.0 | `mkdir -p tests/fixtures`; copy `docs/reference-fixtures/{sample.csv,sample-uber.zip,expected.json,README.md}` there. Do not edit them. | files present; `README.md` of the fixture explains the golden values |
| 1.1 | `src/data/types.ts` — copy **B.1** (`Trip`, `LoadError`, `LoadResult`). | `tsc` ok |
| 1.2 | `src/data/aliases.ts` — `normHeader`, alias table, `detectCols(headers)`, `isTripsHeader(headers)` (**B.1.1**). | tests: every observed header maps after `normHeader`; renamed header still maps; non-trip header false |
| 1.3 | `src/data/unzip.ts` — `csvEntriesFromZip(bytes)` (fflate `unzipSync`; any error → `LoadError('unreadable')`), `pickTripsCsv(entries)` (**B.1.1**). *(M4.1 supersedes: archive errors → `corrupt`, filtered/capped extraction, merged `pickTripCsvs`; see B.1.1 and M4.1.)* | tests: zip picks `Rider/trips_data.csv`; junk → `corrupt`; no trip csv → `not-uber` |
| 1.4 | `src/data/csv.ts` — `parseCsv(text)` → `{ headers, rows }` with `papaparse.parse(text, { header: true, skipEmptyLines: 'greedy' })`. | test: the quoted `"Jalan Ampang, Kuala Lumpur"` stays one cell |
| 1.5 | `src/data/normalize.ts` — `normalise(rows, headers)` per **B.1.1**. | test on `sample.csv`: 42 rows → 40 trips, 3 cancelled, 2 `lat0===null`, 1 `t1===null`, 2 rows rejected, currency counts 26 MYR / 14 SGD |
| 1.6 | `src/data/derive.ts` — `derive(trips)` per **B.1.2**. | trip[0] matches `expected.json.known_trip` (weekday 4, hour 8, km 10.299802, minutes 19, speed 32.5257, bearing 47.7834, fareRank 0.480769 rounded 6dp); single-value currency → fareRank 0.5 |
| 1.7 | `src/data/index.ts` — `loadTrips(bytes, fileName)`: detect zip vs text CSV, 1.2→1.6, wrap unknown errors as `LoadError('unreadable')`. | integration: `loadTrips(zipBytes, 'sample-uber.zip')` → 40 trips, 38 spatial, 2 rejected; matches `expected.json` |
| 1.8 | `tests/data.test.ts` with the 6 checks listed below. | `npx vitest run tests/data.test.ts` green |

**M1 test list (write all six in `tests/data.test.ts`):**
1. `pickTripsCsv` on the fixture zip selects `Rider/trips_data.csv`, not `rider_other.csv`.
2. junk bytes → `LoadError('corrupt')` (M4.1; the original plan said `unreadable`, now reserved for plain-text parse failures); a zip holding only `x.csv` (`a,b\n1,2\n`) → `LoadError('not-uber')`.
3. `parseCsv` keeps the quoted address in one cell.
4. `normalise` yields the counts in 1.5 above.
5. `derive`: known trip values above; plus an inline one-trip dataset proves fareRank = 0.5.
6. `loadTrips` on zip: 40 trips, `spatial_trips` 38, `odo_total_km` sums to 547.9816 (tolerance 0.01).

**Gate M1:** `npm run check`; all six pass.

### M2 — Renderer core (2 days)

| ID | Steps | Done when |
|---|---|---|
| 2.1 | `src/util/seeded.ts` (mulberry32), `clamp.ts`, `hash.ts` (`fnv1a(Float32Array)` over raw bytes → hex). | unit tests |
| 2.2 | `src/render/types.ts` + `src/render/preset.ts` — **B.2** exactly (including `hits: Hit[]` from B.10; presets always set it, `[]` allowed). | compiles |
| 2.3 | `src/render/camera.ts` — `centre`, `radius`, `clampCam`, `camPosition`, `projectToScreen(v, cam, w, h)` (**B.3**). | tests: pol 0 → directly above, `up=[0,0,-1]`; dist clamp 0.35–4 |
| 2.4 | `src/render/marks.ts` — `makePointMaterial()`, `makeLineMaterial()` (**B.4**). | compiles |
| 2.5 | `src/render/engine.ts` — `class FieldRenderer` (**B.4.1**) + `src/render/receiptCard.ts` (B.4.1). | compiles; can be constructed on a detached canvas in a browser smoke check |
| 2.6 | `src/render/quality.ts` — `stepScale(current, avgMs, goodStreak)` (**B.5**). | tests: (2,30,0)→1.5; (1,10,59)→1; (1,10,60)→1.5; (0.6,30,0)→0.6 |
| 2.7 | ~~`src/render/projection.ts`~~ (removed; cameras live in presets) | historical |
| 2.8 | `src/render/controls.ts` — pointer orbit / pinch / wheel / keyboard / double-tap reset per [field-response.md](field-response.md) § Input contract; pure helpers `applyDrag`, `clampCam`, `isDoubleTap`. | unit tests for helpers |
| 2.9 | `src/render/focus.ts` + `src/render/response.ts` + `src/render/overlay.ts` — hit pick (`pickHit(hits, project, point, radius, cutoff)`), passive shift targets & smoothing, overlay 2D canvas drawing of the active hit. | unit tests: segment midpoint, hidden future hits, tie → lowest key, precedence, settling maths |
| 2.10 | `src/render/tilt.ts` — `enableFromClick`, `recenter`, `pause`, `resume`, `disable`, `dispose`; neutral calibration, screen rotation, 2 s timeout, fallback states per field-response.md. | mocked `DeviceOrientationEvent` lifecycle tests (§ Acceptance 1) |

**Gate M2:** all unit tests pass. No visual check before M4.

### M3 — Presets (3–4 days; exact order)

Rules for every preset: file `src/render/presets/<id>.ts` exports `const <id>: PresetDef`; registry `PRESETS` + `PRESET_ORDER` in `src/render/presets/index.ts` (**B.9**); `legend` exactly **F.4**; `voice = id`; `readout()` per **B.2.1**; `hits` per **B.10**; arrays Float32; `times` = trip `t0` for per-trip marks (0 for aggregate); `aggregate` flag as stated. Tests in `tests/presets.test.ts` for each: build twice → equal `fnv1a` hash for every bucket; bounds finite; cutoff filter (non-aggregate); missing fields skipped; no throw on fixture; `hits.length > 0` (RECEIPT: when any row).

| ID | Preset | Formula (world: x = easting, y = up, z = −northing from `projector`) | Camera az/deg, pol/deg, dist | Done when |
|---|---|---|---|---|
| 3.1 | **ROADS** `roads` (aggregate `false`) | included = `t0 ≤ cutoff` and both coord pairs present. `u = (t0 − tMin)/(tMax − tMin)` from ALL trips (0.5 if equal). `y = 0.24*(u − 0.5)`. Each included trip → line A=(x0,y,z0) to B=(x1,y,z1), `bright = 0.25 + 0.55*(fareRank ?? 0)`, accent 0, `times = t0` on the line and on its two endpoint points; endpoint points at A and B `bright 0.35`, same time; the one highest-`fareRank` included trip gets `accent = 1` on its line + its 2 points (none if no fares). hits: `{key, t: t0, a: A, b: B, tripIndex}`. Bounds include x/z of all points and y ±0.12. | `0, 20, 2.4` | test: lines.bright.length = 38 at full cutoff; accent count ≤ 1; y within ±0.12 |
| 3.2 | **CLOCK** `clock` (aggregate `true`) | 7×24 cells over included trips: `val[d][h] = Σ (km ?? 0)`, `d`=weekday, `h`=hour (UTC). `max` = max val (if 0 → no bars). angle `a = h/24*2π` (h=0 at top, clockwise: x=sin a, z=−cos a). ring base `r0 = 0.30 + 0.095*d`; `len = 0.08 * val/max`. Bar line from `(r0 sin a, 0, −r0 cos a)` to `((r0+len) sin a, 0, −(r0+len) cos a)` `bright 0.85`, tip point `bright 1`. Background: for each hour, tick at r 0.24..0.28 (`bright 0.2`). hits per bar `{key, t:0, a: base, b: tip, text: '<Mon..Sun> <HH>:00 UTC · <val to 1dp> KM'}`. | `0, 0, 2.3` | test: ≤ 168 bars; two cutoffs → different total; hit text includes `UTC` |
| 3.3 | **ODO** `odo` (aggregate `false`) | included sorted by t0. `tMin/tMax/kmTotal` from ALL trips (`km ?? 0`). `x(t) = −1 + 2*(t − tMin)/(tMax − tMin)` (0 if equal). Walk `y01 = 0`: per included trip, horizontal connector `(prevX, y01, 0)→(x, y01, 0)` `bright 0.3`; vertical step `(x, y01, 0)→(x, y01 + km/kmTotal, 0)` `bright 0.85`; point at top `bright 0.7`; `times = t0`; hits per vertical step `{key, t: t0, a: bottom, b: top, tripIndex}`; then `y01 += km/kmTotal`. `y01` stays in 0..1, connector from `prevX` (first trip has no connector). | `0, 85, 2.3` | test: y non-decreasing; last y = Σ included km / kmTotal (within 1e-4) |
| 3.4 | **COMPASS** `compass` (aggregate `false`) | included = coords present & cutoff. `kmRank` = percentile of km among included valid (0.5 if single). bearing `b` = trip.bearing in degrees → radians. dir `(x, z) = (sin b, −cos b)`. `len = 0.15 + 0.85*kmRank`. line origin→`(len*sin b, 0, −len*cos b)` `bright 0.25 + 0.55*(fareRank ?? 0)`; tip point `bright 0.8`; accent on highest fareRank; hits per ray `{key, t: t0, a: origin, b: tip, tripIndex}`. | `0, 0, 2.3` | test: due-east trip → +x, due-north → −z; len ∈ [0.15, 1] |
| 3.5 | **RECEIPT** `receipt` (aggregate `false`, rebuilt on cutoff) | `src/render/receipt.ts`: `receiptLines(trips, cutoff) → string[]`. Included sorted ascending; take the last **14**; header `TRIPFIELD RECEIPT` + rule of `─`×40; per trip 2 lines: `DD.MM.YY HH:MM-HH:MM  {PRODUCT}  {km ? km.toFixed(1)+' KM' : '—'}` and `  {fare ? fare.toFixed(2)+' '+currency : '—'}`; blank line when the day changes; footer rule. `build()` returns `text: { lines }`, bounds x[−1,1], y[−1,1], z=0, and hits one per trip block: `{key, t: t0, a: [−1, rowTopY, 0], b: [1, rowBottomY, 0], tripIndex, text: line1}` (row Ys evenly spaced over 2 units for the visible lines). Engine draws lines via receiptCard. | `0, 0, 2.6` | tests on `receiptLines` only (node): line count = 1 header + 2 rules + ≤14×2 + blank-day lines; order ascending; no coords needed; cutoff drops later trips |
| 3.6 | **CITY** `city` (aggregate `true`) | grid `key = round(lat/0.01)+','+round(lng/0.01)`. Count pickups (included trips with coords) and drop-offs per cell. `maxC` = max pickup count. Position `(x, z) = projector(latKey*0.01, lngKey*0.01)`. Each pickup cell: line `(x, 0, z)→(x, 0.08 + 0.45*(count/maxC), z)` `bright 0.9` + top point `bright 1`; accent top point of tallest cell. Each drop cell NOT also a pickup cell: line `(x, 0, z)→(x, −0.5*(d/maxD), z)` `bright 0.25`. hits per pickup pin `{key, t:0, a: top, b: base, text: '<count> pickups · <latKey*0.01 to 2dp>, <lngKey*0.01 to 2dp>'}`. | `35, 55, 2.6` | tests: pins > 0; heights ≤ 0.53; deterministic |

**Gate M3:** `npm run check`; registry exposes all six in `PRESET_ORDER` order; preset tests green.

### M4 — Shell + UI (2 days)

| ID | Steps | Done when |
|---|---|---|
| 4.1 | `src/ui/copy.ts` — every string from **F.3** (including the `UTC` tag and tilt copy). | compiles |
| 4.2 | `src/styles/tokens.css` (A.4) + `ui.css` + `base.css`: boot, strip, CTA, rail, chips, scrub, play, readout, dialog sheet, `#overlay` (absolute, inset 0, `pointer-events:none`, z above the WebGL canvas), per design § Look + Platform floor. 44 px tappables; every `:hover` rule inside `@media (hover: hover) and (pointer: fine)`; only transform/opacity animated. | `overflow-x` 0 at 390×844; hover rules only in the media query |
| 4.3 | `src/app/store.ts` — `AppState` + `reduce` + `createStore()` (**B.6**); `LOADED` picks `initialPreset(trips)` and `cutoff = max t0`; `tests/store.test.ts`. | tests pass (LOADED, FAILED, preset, cutoff, sound, led, sheet) |
| 4.4 | `src/ui/boot.ts` — `#boot` wordmark, with the persistent `#strip` (`TRIPFIELD // 01` / `WAITING FOR FILE`) outside it, wordmark, `Small data.`, intent, hidden `<input id="file-input" type="file" accept=".zip,.csv,.txt">`, `<button id="go">Choose your Uber export <span aria-hidden="true">→</span></button>`, note, `<a id="howto" href="#" role="button">Where do I get my export?</a>`, `<p id="error" role="status" aria-live="polite">`. `#go` → `fileInput.click()`; `#howto` → onboarding. | boot copy matches F.3; garbage file shows `#error` |
| 4.5 | `src/ui/rail.ts` — top `#strip` (`#stripLeft`, `#stripDate`), `<footer id="rail">`: `#legend`, `#chips` (six buttons; `aria-pressed`; disabled per data availability — ROADS needs a full coordinate pair, CITY pickups, COMPASS pair+distance, CLOCK/ODO positive distance — with title + aria-label reason), `#scrub` (`role="slider"`, `aria-valuemin/max/now`), `#play`, `#sound`, `#more`. Callbacks passed in. | chips + legend wired; labels ≥ 44 px tall |
| 4.6 | `src/app/actions.ts` + `src/main.ts`: on file → `await file.arrayBuffer()` → `loadTrips` in try/catch → `LOADED` or `FAILED`; `FieldRenderer` created once; scene = `preset.build(trips, cutoff, seed)`; preset switch rebuilds + cross-fades; `#stripDate`/`#date` show cutoff as UTC `YYYY.MM.DD`; `first light` once per page load (3500 ms, `easeInOutCubic`; skipped if reduced motion or `tMin===tMax`); scrub drag sets cutoff and cancels sweeps; `#play` 20 s linear; LED; sound stub until M6; `#more` sheet; `#howto` onboarding. | e2e flow (4.14) passes |
| 4.7 | `src/ui/sheet.ts` — one `<dialog id="sheet">`: `open(name)` fills content, `showModal()`; actions pushes `history.pushState({sheet:name}, '')`; `popstate` / Esc / backdrop / grip drag → close. Sheets: onboarding, more (`Share`, `Save image`, `Tilt`, `Recenter`, `LED quantise`, `About`), about, share. (M4 ships More with Tilt/Recenter/LED/About; M5 adds Share and Save image.) | e2e: open → `page.goBack()` closes |
| 4.8 | `src/ui/readout.ts` — card shows `readout(trip)` fields (date · time · km/min · fare+product) with the `UTC` tag; visible when `cam.dist < defaultDist / 1.6` and a hit is nearest; nearest = `pickHit`/`hitMetrics` distance rule from **focus.ts** within 28 px (40 px touch; row rectangles for RECEIPT, tip tie-break for COMPASS rays); tap pins (persists when zoomed out); hidden with no candidate. | unit tests `focus.test.ts`; e2e zoom-in shows readout |
| 4.9 | `src/render/replay.ts` — `runSweep({tMin, tMax, ms, ease, onUpdate}) → cancel`; first light 3500 ms easeInOutCubic; play 20 000 ms linear; reduced motion → no auto first light; scrub/preset cancel. | e2e: play moves aria-valuenow; scrub cancels |
| 4.10 | `FieldRenderer.setLed(on)` (**B.7**) + toggle in `#more`. | e2e: canvas has class `led` |
| 4.11 | `src/ui/onboarding.ts` — dialog with the four F.3 steps + footnote. | e2e opens from `#howto` |
| 4.12 | (reserved — UI polish pass: spacing at 320/390/1440; text clipping none.) | 320 px screenshot clean |
| 4.13 | a11y: `aria-label` on scrub/dialog/overlay; `aria-pressed` on chips+sound; focus outline `1px solid var(--scan)`; overlay `aria-hidden="true"`. | e2e tab focus visible |
| 4.14 | Wire field response: canvas pointer handlers (`controls.ts`) → `response.ts` targets; `#overlay` redraws highlight each frame; pin on tap/click; double tap resets view + recenter; More → Tilt enable/recenter; reduced motion handling. Per-view selection: ROADS 550 ms travel head, COMPASS true-bearing readout with tip-favoured rays, RECEIPT printed-row rectangle hit + underline, fixed-view overlay light. Per [field-response.md](field-response.md). | manual: hover shows highlight + status text; pointer/touch work |
| 4.15 | `e2e/flow.spec.ts` and `e2e/response.spec.ts` (F.2). | `npm run e2e` green |

**Gate M4:** `npm run e2e` + `npm run check` green; 390×844 screenshot has no horizontal overflow; all six chips switch.


### M4.1 — Data resilience, regional inputs & failsafes (done 2026-12-18)

| ID | Steps | Done when |
|---|---|---|
| 4.1a | `src/data/summary.ts` + `src/ui/notice.ts`: summary counts, availability gating, adaptive initial preset, dismissible in-artwork `#notice` (exact copy F.3) for rejected rows, missing channels, partial fields, tiny exports, all-cancelled, multi-currency and unit-less distance. | unit tests `notice.test.ts`, `regional.test.ts`; e2e `resilience.spec.ts` |
| 4.1b | `src/data/limits.ts` + loader hardening: 64 MB upload, 24 MB CSV, 100,000 lines, 500 CSV entries / 48 MB inflated per ZIP, 20,000 trips; ZIP filter never inflates non-CSV entries; corrupt/empty/unsupported/too-big/no-usable-trips taxonomy + F.3 copy; WebGL preflight, context-lost and render-error boundaries. | `resilience.test.ts`; e2e bad uploads, no-WebGL and context-lost cases green |
| 4.1c | Regional parsing: km/miles/kilometre header aliases, per-cell unit tokens, both-unit columns, explicit UTC parsing incl. `+0000 UTC`, decimal comma / European thousands, per-row currency (no conversion, fareRank within currency). | `regional.test.ts`; real lifetime ZIP still loads 200 trips |
| 4.1d | Multi-service exports: merge numbered/split trip CSVs with exact-duplicate removal; preserve free-form `product` for any regional service (Uber Boat, Train, Helicopter, Plane, etc.); list services in the data notice when more than one; receipt truncation with ellipsis for long names. | `resilience.test.ts` merge case, `notice.test.ts` services case; no view filters products out |

### M5 — Share & export (1–1.5 days)

| ID | Steps | Done when |
|---|---|---|
| 5.0 | Extract cohesive, testable helpers from the `actions.ts` closure controller: `src/app/scene.ts` (`sceneFor`, `cameraOf`, `parallaxModeFor`, `depthFor`, `crossesTrip`), `src/render/exportPng.ts`. *Discovery: the remaining field-response closures are tightly coupled through ~40 mutable locals; a mechanical split into sweeps/field/scene would be a rewrite with high regression risk, so `startApp` stays the closure controller (accepted exception, documented in README).* | extracted helpers unit-tested; gates green |
| 5.1 | `src/share/encode.ts` — `encodeTrips(trips) → Uint8Array` (deflate-raw) + base64url helpers per **Appendix C**; `tests/share.test.ts` round-trip. | decode(encode) equals input (after derive); fixture payload < 4 KB |
| 5.2 | `src/share/decode.ts` — `decodeTrips(bytes) → Trip[]` (+ `derive`), `ShareError` on bad version/lengths/limits. | malformed → throws, never hangs |
| 5.3 | `src/share/url.ts` — `encodeHash(state) → string \| null` (null if full URL > 48000 chars); `decodeHash(hash) → state \| null`; `#v=1&p=roads&s=123456789&c=0,20,2.4&t=1741824000&d=…`; `t` is cutoff in whole epoch seconds (absent = full history, decode clamps to trip range); `seed = (Math.random()*0x100000000)>>>0` at session start in `actions.startApp` (not `main.ts`). | round-trip; over-limit → null |
| 5.4 | `actions.startApp` bootstrap: if hash has `d=`, decode **before** creating the store, construct with the decoded `seed` + state (preset, camera, cutoff, trips), skip first light, go straight to the piece; failure → `FAILED{'damaged'}` → F.3 `damaged` copy on boot. `main.ts` stays fonts + `startApp(app)`. | e2e: opening encoded URL gives same preset + `#date` without a first-light sweep |
| 5.5 | More sheet gains `Share` and `Save image` rows per F.3; `Share` opens Share sheet (F.3 copy); `Copy link` → `navigator.clipboard.writeText(fresh baseUrl + hash for current state)` inside the click; fallback textarea inside the open dialog + `execCommand('copy')`; copy failure → `Copy failed.` briefly; over-limit → F.3 sentence, button disabled; copied → `Copied.` | e2e stubbed clipboard: copied hash decodes to current state; recomputed after state change; failure/too-big copy covered where feasible |
| 5.6 | `src/render/exportPng.ts` — `exportPng({presetId, trips, cutoff, seed, camera, driftDeg, viewW, viewH}) → Promise<Blob>`: `await document.fonts.ready`; build a fresh `FieldRenderer` on a detached canvas whose CSS box is the *display view* (`viewW×viewH`) and whose pixel ratio is `exportWidth/viewW`, so the backing store lands at exact export size (long edge 2560, same aspect) while CSS-relative mark sizes/text keep screen proportions; pass `preserveDrawingBuffer:true` and the explicit `pixelRatio` option (no double-size allocation; no ResizeObserver dependence); rebuild scene from same preset/cutoff/seed; camera = state camera + optional frozen drift azimuth, no passive shift, no pointer highlight/dim, no overlay; render once and `toBlob('image/png')` immediately; `dispose(true)` + `forceContextLoss()` so repeated exports cannot exhaust WebGL contexts; download `tripfield-<preset>.png` via anchor + object URL (revoke after 3 s). | e2e: download event; PNG IHDR long edge 2560 exact; > 50 KB; pixels non-black; repeated exports verified by probe |
| 5.7 | `e2e/share.spec.ts`, `e2e/export.spec.ts` per F.2. | green |

**Gate M5:** `npm run check && npm run e2e`.

### M6 — Sound (2 days)

| ID | Steps | Done when |
|---|---|---|
| 6.1 | `src/audio/voices.ts` — synth factories per **D.2** (`chime, engine, indicator, meter, arrival, whoosh, printer, hum`); one shared seeded noise buffer. | compiles; each voice callable (manual check via dev console or temporary flag removed before M7) |
| 6.2 | `src/audio/schedule.ts` — pure `buildReplayEvents(trips, preset, cutoff, seed) → AudioEvent[]` per **D.1**; `tests/audio.test.ts`. | ≤ 160 sampled trips; per-trip event times ordered; gains/pans in range; deterministic |
| 6.3 | `src/audio/engine.ts` — `class AudioEngine` per **D.3**: `enable()` (sync `new AudioContext()` inside click, then `await resume()`), master→compressor→destination, voice budget 28, `startReplay`, `stop`, `passBy`, `setPreset`, visibility suspend/resume. | e2e toggling sound on/off has no page errors |
| 6.4 | `src/audio/scheduler.ts` — look-ahead (100 ms interval, 250 ms horizon, `ctx.currentTime` scheduling); pure `collectLookahead(events, fromIndex, untilSec)` plus `dueEvents` test helper. | unit tests cover lookahead/due windows; e2e replay with sound on → no errors, no requests |
| 6.5 | Wire in `actions.ts`: sound toggle gesture → `audio.enable()`; replay schedules events; scrub crossings call `passBy` (≥ 80 ms apart); hidden → suspend; visible → resume. | `npm run e2e` green; no audio files in repo |
| 6.6 | **Manual listening pass** (not automatable): laptop speakers + phone headphones during replay and scrub; note findings in the commit message. | note in README Log |
| 6.7 | **Audio-reactive artwork**: `AudioEngine.readReactive()` (AnalyserNode → smoothed `level`/`bass`/`high`, 0–1) → `FieldRenderer.setAudioReactive(level,bass)` — point/line shaders (`uAudio`/`uBass`: size + additive brightness), RECEIPT text brightness, `#audio-veil` wash opacity driven by level+bass; sound off or reduced motion forces zeros so the image is unchanged. | unit tests for reactive defaults/clamps; Playwright probe confirms uniform/DOM opacity changes only while sound is on |
| 6.8 | M6 visual/motion pass: boot/piece/presets/readout/sheets screenshots, audio-on replay frame timing, reduced-motion check; note findings. | visual notes + gate green |

**Gate M6:** `npm run check && npm run e2e`; audio tests green; no audio assets added; audio-reactive probe passes.

### M7 — Polish, ship (1 day)

| ID | Steps | Done when |
|---|---|---|
| 7.1 | `npm run size`; if > 200 KB gz check `three` imports are named; do not add deps. | number printed |
| 7.2 | Run F.5 checklist line by line. | all ticked or notes written |
| 7.2a | Wire the **B.5** adaptive quality ladder: frame-dt windows (30 frames), `stepScale`, `engine.setPixelRatio(scale)` (LED keeps /6), reset good streak on preset change, pause while hidden; verify rung changes under a forced slow-frame probe and note in README. | unit tests exist; probe evidence + README note |
| 7.3 | Screenshots at 320×568, 390×844, 1440×900: no overflow, strip + rail not clipped. | images or notes in commit |
| 7.3a | Physical phones over trusted HTTPS per [field-response.md](field-response.md) § Acceptance 3: iOS Safari + Android Chrome (tilt allow/deny, recenter, landscape, lock/unlock, drag while tilting, opt-out). | evidence recorded; untested items marked |
| 7.4 | Deploy per **`docs/deploy.md`**. *(User deferred deployment on 2026-12-18: keep the verified `dist/` build and leave `npm run preview` running locally at `http://127.0.0.1:4173/`; run the header/curl check against the local preview instead.)* | local preview reachable + `dist/` verified; deployment listed as deferred |
| 7.5 | `git tag v1.0.0` (local prototype tag; deploy pending); tick README boxes. | tag exists |


## Appendix (contracts, copy, starter files)

### Appendix A — starter files

**A.1 `package.json`** (create first; `npm i` adds the dependencies)

```json
{
  "name": "tripfield",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build && node scripts/csp.mjs",
    "preview": "vite preview",
    "test": "vitest run",
    "e2e": "npm run build && playwright test",
    "check": "npm run test && npm run build",
    "size": "node scripts/size.mjs"
  }
}
```

**A.2 `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["vite/client", "node"]
  },
  "include": ["src", "tests", "e2e", "playwright.config.ts", "vite.config.ts"]
}
```

**A.3 `vite.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: { target: 'es2022', assetsInlineLimit: 0 },
  test: { include: ['tests/**/*.test.ts'] },
});
```

**A.4 `src/styles/tokens.css`** (and the base floor in `src/styles/base.css`; M0 also adds a temporary `.boot-shell` placeholder block at the end of `base.css`, replaced in M4)

```css
:root{
  --void:#050506; --panel:#0C0D10; --rule:#1B1E22; --rule-hi:#2A2E35;
  --ink:#ECEAE4; --ink-dim:#8A9099; --ink-faint:#4A4F56;
  --acid:#C8FF1E; --scan:#6FE7FF; --alert:#FF4B3E;
  --ease-out:cubic-bezier(.16,1,.3,1);
  --ease-in-out:cubic-bezier(.65,0,.35,1);
  --snap:cubic-bezier(.2,.9,.3,1.12);
  --t-press:90ms; --t-small:160ms; --t-std:260ms; --t-panel:420ms; --t-exit:600ms;
  --mono:'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
  --sans:'Archivo Variable', 'Archivo', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;
  --serif:'Instrument Serif', Georgia, 'Times New Roman', serif;
}
```

```css
html,body{margin:0;height:100%;background:var(--void);color:var(--ink);font-family:var(--sans);
  -webkit-text-size-adjust:100%; overscroll-behavior:none; -webkit-tap-highlight-color:transparent;}
body{overflow:hidden;}
#app{position:fixed; inset:0; height:100dvh;}
button,a,[role="button"]{touch-action:manipulation;}
button,[role="button"]{user-select:none; -webkit-user-select:none;}
```

**A.5 `index.html` and `src/main.ts`**

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#050506">
  <meta name="color-scheme" content="dark">
  <title>TRIPFIELD</title>
  <link rel="icon" href="data:,">
</head>
<body>
  <div id="app"></div>
  <script type="module" src="/src/main.ts"></script>
</body>
</html>
```

```ts
import '@fontsource-variable/archivo';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles/tokens.css';
import './styles/base.css';
// M4 replaces this file with the app bootstrap. No console output in the shipped app.

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('TRIPFIELD: #app root is missing');
const shell = document.createElement('main');
shell.className = 'boot-shell';
const wordmark = document.createElement('h1');
wordmark.textContent = 'TRIPFIELD';
const line = document.createElement('p');
line.textContent = 'Small data.';
shell.append(wordmark, line);
app.append(shell);
```

**A.6 `playwright.config.ts`**

```ts
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    browserName: 'chromium',
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
```

**A.7 `wrangler.jsonc`** (deploy config for Cloudflare Workers static assets; see `docs/deploy.md`)

```jsonc
{
  "name": "tripfield",
  "compatibility_date": "2026-12-18",
  "assets": { "directory": "./dist" }
}
```


### Appendix B — contracts

**B.1 `src/data/types.ts`**

```ts
export type LoadErrorKind =
  | 'empty' | 'unsupported' | 'too-big' | 'corrupt'
  | 'not-uber' | 'no-trips' | 'no-usable-trips' | 'unreadable';
// App-level error kinds add 'damaged' | 'webgl' | 'render' (AppState.errorKind).
export class LoadError extends Error {
  constructor(public kind: LoadErrorKind, message?: string) { super(message ?? kind); }
}
export interface LoadResult { trips: Trip[]; warnings: string[]; rejected: number; assumedMiles: boolean }

export type Trip = {
  t0: number;                 // ms UTC: Begin Trip Time ?? Request Time (required)
  t1: number | null;          // ms UTC: Dropoff Time
  lat0: number | null; lng0: number | null;
  lat1: number | null; lng1: number | null;
  km: number | null;          // Distance converted to km
  fare: number | null;        // numeric
  currency: string;           // UPPERCASE or ''
  provider: 'uber';
  product: string;            // trimmed or ''
  city: string;               // trimmed or ''
  status: string;             // lowercase or ''
  cancelled: boolean;
  hour: number;               // 0..23 UTC
  weekday: number;            // 0=Mon .. 6=Sun UTC
  month: number;              // 1..12 UTC (1 = January)
  minutes: number | null;     // (t1 − t0) / 60000
  speedKmh: number | null;    // km / hours
  bearing: number | null;     // 0..360 clockwise from N (initial great-circle)
  fareRank: number | null;    // 0..1 percentile within the SAME currency
};
```

**B.1.1 Aliases, picking, normalising rules**

- `normHeader(h) = h.toLowerCase().replace(/[^a-z0-9]/g, '')`.
- Canonical columns → aliases after `normHeader`, **tried in the listed priority order per key** (so UTC beats local regardless of column order in the file; the first header with that name wins):
  - `city`: `city`, `cityname`
  - `product`: `producttype`, `producttypename`, `product`
  - `status`: `tripororderstatus`, `status`, `tripstatus`
  - `requestTime`: `requesttime`, `requesttimestamputc`
  - Local-only timestamp columns (`*_local`, `requesttime` with no UTC) are **not** mapped: UTC is never guessed. `Date.parse` is used only for fallbacks carrying an explicit zone (`Z`, `±HH:MM`, `GMT`/`UTC`).
  - `beginTime`: `begintriptime`, `begintriptimestamputc`
  - `beginLat`: `begintriplat`, `requestlat`; `beginLng`: `begintriplng`, `requestlng`; `beginAddress`: `begintripaddress`
  - `dropoffTime`: `dropofftime`, `dropofftimestamputc`; `dropoffLat`: `dropofflat`, `destinationlat`; `dropoffLng`: `dropofflng`, `destinationlng`; `dropoffAddress`: `dropoffaddress`
  - `distance`: `distancemiles`, `distancemi`, `distancekilometers`, `distancekilometres`, `distancekm`, `tripdistancemiles`, `tripdistancemi`, `tripdistancekilometers`, `tripdistancekilometres`, `tripdistancekm`, `distance`, `tripdistance` (never `request_to_begin_distance_*`)
  - `fareAmount`: `fareamount`, `fare`, `clientupfrontfarelocal`, `originalfarelocal`; `fareCurrency`: `farecurrency`, `currency`, `currencycode`
- `isTripsHeader(headers)`: has `city`, `product` and at least one of `beginTime`/`requestTime`.
- `pickTripCsvs(entries)`: prefer entries whose path matches `/rider\/(trips_data|rider_lifetime_trips)[^/]*\.csv$/i` (classic `Rider/trips_data.csv` or numbered `Rider/rider_lifetime_trips-0.csv` chunks); else entries whose first line passes `isTripsHeader`. **All** candidates are merged, exact duplicate rows across files removed (key: t0,t1,coords,km,fare,currency,product,status; city excluded), and a warning pushed when several files merge; a non-trip CSV among several valid ones is skipped with a warning, a sole bad candidate throws `not-uber`. `pickTripsCsv` remains as the first candidate helper for tests.
- Normalising: zone-less stamps shaped `YYYY-MM-DD HH:MM:SS[.fff]` (the lifetime export) and classic regional stamps with an explicit suffix (`... +0000 UTC`, `... UTC`, `... ±HH:MM`) are parsed explicitly as UTC; impossible calendar/clock values are rejected (null) rather than rolled over. Anything else goes through `Date.parse(s)` (invalid → null); `t0 = beginTime ?? requestTime`; if no `t0` → reject the row. **Distance:** a row uses the first recognised distance column it fills; unit = a unit token inside the cell (`5.2 km`, `3 mi`, `1.5 miles`; cell wins), else the header unit (`km`/`kilometres` → km, `miles`/`mi` → miles), else the legacy miles fallback flagged in `LoadResult.assumedMiles` and surfaced in the data notice. `km` is the value in km (miles × 1.609344); negative distance → null. **Numbers** tolerate `$1,234.50`, `RM 10`, decimal commas (`12,50`, `5,2 km`) and European thousands (`1.234,56`); anything still unparseable → null. lat/lng valid only if finite and `|lat|≤90, |lng|≤180`. `currency = currency.trim().toUpperCase()` per row (no conversion, fareRank within the same currency). `cancelled = /cancel/i.test(status)`. `provider = 'uber'`. Rows missing coords / km / fare are kept with nulls.
- **Hard limits (`src/data/limits.ts`)**: files > 64 MB, plain/decompressed CSVs > 24 MB or > 100,000 newline-separated lines, > 500 CSV entries or > 48 MB inflated CSVs from one ZIP, or > 20,000 valid trips → `LoadError('too-big')`. ZIP extraction filters before inflation: non-CSV entries are never inflated, oversized CSVs are skipped, and an oversized preferred trip CSV → `too-big`. Error kinds: `empty`, `unsupported`, `too-big`, `corrupt`, `not-uber`, `no-trips` (zero rows), `no-usable-trips` (rows exist, none with a usable date), `unreadable`; share/`webgl`/`render` are app-level kinds.
- `warnings` are for developers only — never shown to the user.

**B.1.2 Derived**

- `hour = new Date(t0).getUTCHours()`; `weekday = (getUTCDay() + 6) % 7`; `month = getUTCMonth() + 1` (1 = January … 12 = December; matches `expected.json` and UI month labels).
- `minutes = t1 === null ? null : (t1 − t0) / 60000`; `speedKmh = minutes && km !== null && minutes > 0 ? km / (minutes/60) : null`.
- `bearing`: with φ1,φ2 = lat radians, Δλ = lng radians:
  `y = sin Δλ · cos φ2; x = cos φ1 · sin φ2 − sin φ1 · cos φ2 · cos Δλ; bearing = (atan2(y, x)*180/π + 360) % 360`. Requires all four coordinates.
- `fareRank`: group by `currency` (non-null fares only). For each value: `(count_less + 0.5 * count_equal) / group_size`. Single value → 0.5.

**B.2 Presets (`src/render/types.ts`)**

```ts
export type PresetId = 'roads' | 'city' | 'compass' | 'clock' | 'odo' | 'receipt';
export type Vec3 = [number, number, number];

export interface PointBucket { positions: Float32Array; bright: Float32Array; accent: Float32Array; times: Float32Array; } // n = bright.length; positions 3n
export interface LineBucket  { ends: Float32Array; bright: Float32Array; accent: Float32Array; times: Float32Array; }      // m = bright.length; ends 6m = [ax,ay,az,bx,by,bz]
export interface TextBucket  { lines: string[]; }

export interface PresetScene {
  points?: PointBucket;
  lines?: LineBucket;
  text?: TextBucket;
  bounds: { min: Vec3; max: Vec3 };          // x east, y up, z = −north
  camera: { azimuthDeg: number; polarDeg: number; distanceMul: number };
  aggregate: boolean;                         // true → caller rebuilds on cutoff; engine ignores uReveal
  hits: Hit[];                                // B.10 hit records; may be []
}

export interface Readout { date: string; time: string; km: string; minutes: string; fare: string; product: string; }

export interface PresetDef {
  id: PresetId;
  name: string;            // 'trips.roads' etc
  legend: string;          // exact F.4 string
  aggregate: boolean;
  build(trips: Trip[], cutoff: number, seed: number): PresetScene;
  readout(trip: Trip): Readout;
  voice: PresetId;
}
```

**B.2.1 `readout()`** format: `date` = `YYYY.MM.DD` (UTC); `time` = `HH:MM–HH:MM` (UTC, en dash; `HH:MM–` if t1 null); `km` = `6.4 KM` or `—`; `minutes` = `19 MIN` or `—`; `fare` = `11.20 MYR` or `—`; `product` = product or `—`. Padding with zeros everywhere.

**B.3 Camera & projection**

- `centre(bounds) = [(min+max)/2 …]`; `radius(bounds) = max(0.5, 0.5*hypot(dx,dy,dz))`.
- `camPosition(bounds, {az, pol, dist})`: radians; `d = radius*clamp(dist,0.35,4)`; `pos = centre + [d*sin(pol)*sin(az), d*cos(pol), d*sin(pol)*cos(az)]`; `target = centre`; `up = pol < 1° ? [0,0,-1] : [0,1,0]`; `clampCam`: `pol 0..85`, `dist 0.35..4`, az wrapped 0..360.
- Camera object: `PerspectiveCamera(42, w/h, 0.01, radius*50)`; `position.set(...pos); up.set(...up); lookAt(...target)`. Portrait framing multiplies the camera zoom: `fitZoom(aspect) = min(1, aspect*0.92)` for map/geometry scenes, `fitZoomText(aspect) = min(1, aspect*1.9)` for tall RECEIPT cards, so the artwork is visible on portrait phones while the B.3 position/rotation stay unchanged.
- **B.3.1 `projector(trips)`**: consider all coords present in trips; `midLat`, `midLng` = mean of pickups+dropoffs' lat/lng; `cosLat = cos(midLat rad)`; spans `sx = max(lng)*cosLat − min(lng)*cosLat`, `sy = max(lat) − min(lat)`; `s = 2 / max(sx, sy, 1e-6)`; `x = (lng − midLng)*cosLat*s`; `northing = (lat − midLat)*s`. `projector(trips)` returns a function `(lat, lng) => [x, −northing]` (→ `z = −northing`); that function returns `[0,0]` if there were no coords.

**B.4 Shaders (`src/render/marks.ts`)** — do not declare `position`; Three declares built-in attributes. M4 adds `uShift`, `uResolution` and `uDepthMode` uniforms for the field-response parallax (ROADS depth `position.y/0.12`, CITY depth `position.y/0.53`, fixed views 0); with zero shift the output is identical to the shader above.

```ts
export function makePointMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uCutoff:{value:Infinity}, uReveal:{value:0}, uScale:{value:1},
                uInk:{value:new THREE.Color('#ECEAE4')}, uAcid:{value:new THREE.Color('#C8FF1E')} },
    vertexShader: `
      attribute float aBright; attribute float aAccent; attribute float aTime;
      uniform float uCutoff; uniform float uReveal; uniform float uScale;
      varying float vB; varying float vA;
      void main(){
        float on = mix(1.0, step(aTime, uCutoff), uReveal);
        vB = aBright * on; vA = aAccent;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uScale * (5.0 + 9.0 * aAccent) * (0.25 + aBright);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uInk; uniform vec3 uAcid; varying float vB; varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.05, d);
        gl_FragColor = vec4(mix(uInk, uAcid, vA), a * vB);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

export function makeLineMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uCutoff:{value:Infinity}, uReveal:{value:0},
                uInk:{value:new THREE.Color('#ECEAE4')}, uAcid:{value:new THREE.Color('#C8FF1E')} },
    vertexShader: `
      attribute float aBright; attribute float aAccent; attribute float aTime;
      uniform float uCutoff; uniform float uReveal;
      varying float vB; varying float vA;
      void main(){
        float on = mix(1.0, step(aTime, uCutoff), uReveal);
        vB = aBright * on; vA = aAccent;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uInk; uniform vec3 uAcid; varying float vB; varying float vA;
      void main(){ gl_FragColor = vec4(mix(uInk, uAcid, vA), vB); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}
```

**B.4.1 `FieldRenderer` (engine.ts) behaviour**

- `constructor(canvas)`: `WebGLRenderer({canvas, antialias:true, alpha:false, preserveDrawingBuffer:false})`; `setClearColor('#050506', 1)`; scene; camera (B.3); `setPixelRatio(min(devicePixelRatio,2))`; ResizeObserver → `setSize(w,h,false)` and camera aspect; `requestAnimationFrame` loop calling `renderFrame()` (re-render when dirty or while drift/replay is on); listen `visibilitychange` → stop/start.
- `setScene(scene)`: dispose previous objects; for points → `BufferGeometry` with `position` (Float32Array), `aBright`, `aAccent`, `aTime`; `THREE.Points`; for lines → `LineSegments`; store `aggregate`; set `uReveal = scene.aggregate ? 0 : 1`; set `uCutoff` = `state.cutoff`; fit radius bounds; for `text` → `setText`.
- `setText(lines)`: draw with `receiptCard.ts` → `CanvasTexture` → `Mesh(PlaneGeometry(1,2), MeshBasicMaterial({map, transparent:true, depthWrite:false}))` at z = 0 facing camera; texture `colorSpace = SRGBColorSpace`.
- `setCutoff(ms)`, `setCamera(cam)` (apply B.3), `setLed(on)` (B.7), `setPixelRatio(n)`.
- `dispose()` frees geometry/material/textures + `renderer.dispose()`.
- **`src/render/receiptCard.ts`**: `drawReceiptCard(lines: string[]): HTMLCanvasElement` — 1024×2048 2D canvas, fill `#050506`, padding 64, font `500 30px "JetBrains Mono"`, line height 44, ink `#ECEAE4`, first line in acid, return canvas. `setText(lines)` wraps it in a `CanvasTexture` (sRGB). Await `document.fonts.ready` before drawing.
- **Only the render layer (`camera.ts`, `marks.ts`, `engine.ts`) imports from `three`**; data and UI modules never do.
- **Idle drift**: `actions.ts` gates `setDrift(on)` per [Field response](field-response.md), spatial views only, 2°/s after 6 s idle.

**B.5 Quality**

Wired in **M7.2a**: use the existing `stepScale` ladder, sample frame dt over 30-frame windows, apply the returned scale with `engine.setPixelRatio(scale)` (LED stays `scale/6`), reset the good-frame streak on preset change and pause while hidden. Until 7.2a the renderer holds `min(devicePixelRatio, 2)`.

`SCALES = [2, 1.5, 1, 0.75, 0.6]`. `stepScale(current, avgMs, goodStreak = 0)`: base rung = the largest `SCALES` value ≤ current (index 0 if current ≥ 2; last rung if current < 0.6). If `avgMs > 22` → next lower rung (min 0.6). If `avgMs < 14` and `goodStreak ≥ 60` → next higher rung (max 2); otherwise stay. Pure. Tests: `(2, 30, 0) → 1.5`; `(1, 10, 59) → 1`; `(1, 10, 60) → 1.5`; `(0.6, 30, 0) → 0.6`.

**B.6 Store**

```ts
export type SheetName = 'onboarding' | 'more' | 'about' | 'share' | null;
export interface AppState {
  phase: 'boot' | 'parsing' | 'piece' | 'error';
  trips: Trip[];                 // memory only
  presetId: PresetId;            // initialPreset(trips): adaptive roads -> city -> clock -> receipt
  cutoff: number;                // ms; default: tMax of trips (full history)
  camera: CamState;              // per-preset default until user moves
  seed: number;
  sound: boolean;                // default false
  led: boolean;                  // default false
  sheet: SheetName;
  errorKind: LoadErrorKind | 'damaged' | 'webgl' | 'render' | null;
}
```
Actions: `PARSING`, `LOADED{trips}`, `RESTORE{state}` (shared-link boot; sets preset with availability fallback, camera, cutoff clamped to trip range, trips, sound/led off), `FAILED{kind}`, `SET_PRESET{id}`, `SET_CUTOFF{ms}`, `SET_CAMERA{cam}`, `SET_SOUND{on}`, `SET_LED{on}`, `OPEN_SHEET{name}`, `CLOSE_SHEET`, `RESET`. `createStore(seed?)` → `{ get, dispatch, subscribe }`. Reducer is pure; tests cover each action and that `LOADED` sets `phase='piece'`, `presetId=initialPreset(trips)`, `cutoff=tMax`, `camera=PRESETS[presetId]` default from scene.camera; `LOADED` with zero trips → `error`/`no-trips`; `SET_PRESET` ignores any view whose data channel is absent (`availability()`); `FAILED` stores `errorKind` (including `'damaged'`, `'webgl'`, `'render'`).

**B.7 LED + zoom helpers**

- LED: `canvas.classList.toggle('led', on)`; CSS `.led{image-rendering:pixelated}`; `renderer.setPixelRatio(on ? basePr/6 : basePr)` where `basePr = min(devicePixelRatio,2)`. Undo on off.
- Zoom: `zoomOn = cam.dist < defaultDist / 1.6`. Hit testing uses `hitMetrics`/`pickHit` (segment/row distance, COMPASS tip tie-break); `nearestToCentre(pts, cx, cy, r)` remains the point-only fallback/test helper (smallest squared distance ≤ r, else null). Project world → screen: `v.copy(point).project(camera)` → `x=(v.x+1)/2*w, y=(1−v.y)/2*h`.

**B.8 Controls**

Read [Field response](field-response.md) in full. It governs gesture thresholds, lifecycle, tilt maths, per-view behaviour and tests. Add a `hits` array alongside `PresetScene` buckets; keep raw motion and hover out of `AppState`, history and the share format. M4.8 nearest-to-centre logic is fallback only. Only the display renderer applies the transient offset after base camera projection, never PNG export.

**B.9 Registry**

```ts
// src/render/presets/index.ts
export const PRESET_ORDER: PresetId[] = ['roads','city','compass','clock','odo','receipt'];
export const PRESETS: Record<PresetId, PresetDef> = { roads, city, compass, clock, odo, receipt };
```

**B.10 Default preset, hit records, UTC**

- **Availability & default view (`src/data/summary.ts`)**: `availability(trips)` — `roads` needs a full pickup+drop-off coordinate pair; `city` needs pickup coords; `compass` needs a full pair and non-null km; `clock`/`odo` need at least one positive km; `receipt` needs trips. `initialPreset(trips)` picks the first available of `roads → city → clock → receipt` (`'clock'` when empty for initial-state tests). `LOADED` sets `presetId` to it. Every chip whose view is unavailable gets `disabled` + `title` from `COPY.unavailable` (`Needs pickup and drop-off coordinates` / `Needs pickup coordinates` / `Needs coordinates and distance` / `Needs distance data`); `SET_PRESET` ignores unavailable ids. The rail disables replay when `tMax === tMin`.
- Every `PresetScene` carries `hits: Hit[]` (may be `[]`). `Hit = { key: number; t: number; a: Vec3; b?: Vec3; tripIndex?: number; text?: string; row?: { x0: number; x1: number; y0: number; y1: number }; ray?: boolean }` — `key` unique in the scene; `t` reveal threshold (0 for aggregate presets); `a`/`b` are world endpoints of the mark; `tripIndex` = index into the input `trips` for per-trip marks; `text` = short one-line summary for aggregate marks (e.g. `Mon 08:00 UTC · 12.4 KM`) or the true bearing for COMPASS; `row` marks a RECEIPT printed row rectangle (hit-test inside it, underline its bottom edge); `ray` marks a COMPASS ray whose shared origin loses ties to the nearest tip. If no readout fields are present the hit highlights only.
- Readout text is **UTC**: `date` = `YYYY.MM.DD`, `time` = `HH:MM–HH:MM`, the card carries a permanent small `UTC` tag (copy F.3); the status-strip date is the cutoff in UTC `YYYY.MM.DD`.

### Appendix C — share payload (byte-fixed)

Fragment: `#v=1&p=<PresetId>&s=<uint32>&c=<az>,<pol>,<dist>&t=<epochSec>&d=<base64url>`.
`t` optional (absent = full history). `c`: 2 decimals. `d` = base64url (no `=`) of a raw DEFLATE stream (any valid level decodes; the encoder uses `deflateSync(..., { level: 3 })` for speed — use `fflate.deflateSync` / `inflateSync`, not the zlib wrapper). Refuse to make a link when `location.origin + location.pathname + location.hash.length > 48000`.

`plain` (all integers little-endian; `uvarint` = unsigned LEB128):

| order | field | encoding |
|---|---|---|
| 1 | version | `u8 = 1` |
| 2 | n | `u32` |
| 3 | t0 seconds (trips sorted ascending by t0) | first `u32`, then `n−1 × uvarint(delta)` |
| 4 | durations | `n × u32` seconds (`0` = no t1; a zero-length trip also encodes as 0 and decodes to null) |
| 5 | coord flags | `ceil(2n/8)` bytes; bit `2i` (LSB first) = pickup pair present, bit `2i+1` = drop-off pair present |
| 6 | coordinates | for each trip in order, each present pair: pickup → `i32` lat0, lng0; drop-off → `i32` lat1, lng1; each `round(deg*1e5)` |
| 7 | km | `n × u32` (`round(km*100)`, null → `0xFFFFFFFF`) |
| 8 | fare | `n × u32` (`round(fare*100)`, null → `0xFFFFFFFF`) |
| 9 | currency dict | `u8 count`, then `count × (u8 len + utf8 bytes)`, then `n × u8` index |
| 10 | product dict | `u8 count`, then `count × (u8 len + utf8)`, then `n × u16` index |
| 11 | status dict | `u8 count`, then `count × (u8 len + utf8)`, then `n × u8` index |

- Strings are truncated to 200 bytes; empty string allowed; if every value is empty the dict count is `0` and its index bytes are omitted. Dict count > 255 → `ShareError`.
- Decode: build `Trip`s with `provider:'uber'`; `city:''`; `cancelled` from status; then run `derive()`. Validate version, `1 ≤ n ≤ 20000`, remaining lengths, dict indices, no trailing bytes; any failure → `ShareError`. Inflate is capped at 2 MB plain so a link cannot be a decompression bomb: `ShareError` over the cap.
- Encoding sorts trips by t0; order is not otherwise meaningful. Seconds are rounded to whole seconds, km/fare to 2 decimals, coords to 5 decimals; durations round to whole non-negative seconds (`0` = no dropoff/zero length); negative km/fare encode as null; payload rounding is lossy by design. Partial coordinate pairs are preserved via the two flag bits.
- The URL carries `#v=1&p=<preset>&s=<seed>&c=<az,pol,dist>&t=<sec>&d=<base64url>`; `t` omitted when cutoff is at full history; `encodeHash(state, base?)` returns null when `base + hash > 48000` chars.

### Appendix D — audio

**D.1 `buildReplayEvents(trips, preset, cutoff, seed) → AudioEvent[]`** (`src/audio/schedule.ts`)

```ts
export type Voice = 'chime'|'engine'|'indicator'|'meter'|'arrival'|'whoosh'|'printer'|'hum';
export interface AudioEvent { at: number; kind: Voice; gain: number; pan: number; pitch?: number; dur?: number; }
```

- `included` = trips with `t0 ≤ cutoff` sorted by t0. `tMin/tMax` from ALL trips. `span = (tMax − tMin)/1000` (min 1 s).
- Sample: if `n > 160` → indices `round(i*(n−1)/159)` for i in 0..159.  `REPLAY = 20` s.
- Per sampled trip: `p = (t0 − tMin)/1000 / span * 20`; `d = clamp((durSec or 0) / span * 20, 0.08, 0.8)`; `pan = clamp(sin(bearing rad), −1, 1) * 0.7` (0 if no bearing); `speed = speedKmh ?? 20`; `pitch = 70 + 150 * clamp((speed−5)/95, 0, 1)`.
  - `chime` at `p`, gain .22, pan
  - `engine` at `p+0.01`, dur d, gain .12, pan, pitch
  - `indicator` at `p + d*0.55` and `+0.12`, gain .05, pan
  - `meter` `k = 1 + round(3*(fareRank ?? 0))` ticks at `p + d*(j+1)/(k+1)`, gain .05, pan
  - `arrival` at `p+d`, gain .18, pan, pitch*1.5
  - preset tweaks: `receipt` → replace `indicator` with `printer`; `clock` → one `hum` at 0 gain .06 du 20 (pitch 96); `odo` → one `hum` at 0 gain .05 du 20 pitch = 60 + 120*clamp(totalKm/2000,0,1); `compass` → `pitch` rises `55 + 2.2*|bearingDeg−180|` (optional but keep simple); `city/roads` → above default.
- Sort by `at`, return. Deterministic.

**D.2 Synth recipes (`voices.ts`)** — each voice builds its nodes per call, schedules envelope, stops. Sample numbers (art direction may tune):
- `chime`: 2 sine osc (880, 1320 Hz) → gain ADSR (0→gain in .01 s, exp decay to .0001 over .35 s).
- `arrival`: sine dyad (660, 990 Hz), .45 s decay.
- `engine`: sawtooth + square (detune +7 cents) → lowpass (cutoff pitch*6, Q 1) → gain envelope: 0→1 in .05 s, hold, →0 over last .15 s (dur).
- `indicator`: 2 × (square 1000 Hz + noise 0.02 s burst) gain .05, .03 s each.
- `meter`: square 2400 Hz, .012 s, gain .05.
- `whoosh`: band-passed noise (700 → 1800 Hz sweep over .18 s), gain envelope up .01 down .17. Used for scrub pass-bys (not scheduled per leg in replay — D.1 is authoritative).
- `printer`: 0.06 s band-passed noise 1200 Hz with fast tremolo (tail); scheduled with gain .06 on receipt ticks.
- `hum`: 2 sine (pitch, pitch*1.5) through low-pass, slow LFO on gain ±30% 0.2 Hz, fade in .4 s / out .6 s.
- Shared 1 s white noise `AudioBuffer` created once from a seeded PRNG (mulberry32(seed)).
- Pan: `StereoPannerNode` (`pan` −1..1), gain node per voice → master.

**D.3 `AudioEngine` (`engine.ts`) + scheduler**

- `enable()` **must** be called from the toggle's click handler: `ctx = new AudioContext(); await ctx.resume()`; `master = Gain(0.8) → Compressor(threshold −14, knee 12, ratio 4, attack .003, release .25) → destination`.
- `disable()`: `master.gain.setTargetAtTime(0, ctx.currentTime, 0.05)`; after 0.2 s `ctx.suspend()` and close on next enable. Set `ctx = null`.
- `startReplay(events, ms=20000)`: store `events`, `elapsedStart = ctx.currentTime`; scheduler: `setInterval(100 ms)` scheduling any event with `at` within the next 0.25 s and not yet scheduled: `when = ctx.currentTime + max(0, ev.at − elapsed)` → play. `stop()` clears interval and stops all voices (gain ramp .05 s then `.stop(now+.1)`).
- Voice budget: keep `activeVoices` counter (increment on play, decrement via `setTimeout` after dur, capped 28). If full: skip `meter`/`indicator` first; never skip when `kind` is chime/arrival/engine.
- `passBy(pan)`: one whoosh (throttle: ignore if `ctx.currentTime − lastPass < 0.08`).
- `setBed(level)`: optional; skip in v1 (keep the API out).
- Visibility: `document.visibilitychange` → hidden: `ctx.suspend()`; visible & enabled: `ctx.resume()`.
- Cleanup on `pageshow`/unload not required.

### Appendix E — CSP, headers, scripts

**E.1 `scripts/csp.mjs`**

```js
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = 'dist/index.html';
if (!existsSync(file)) {
  console.error('csp: dist/index.html not found - run vite build first.');
  process.exit(1);
}
const html = readFileSync(file, 'utf8');
if (!html.includes('</head>')) {
  console.error('csp: dist/index.html has no </head>');
  process.exit(1);
}
if (html.includes('http-equiv="Content-Security-Policy"')) {
  console.log('csp: meta tag already present');
  process.exit(0);
}
// frame-ancestors is ignored in a <meta> CSP; it stays in public/_headers only.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');
const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP}">`;
const charset = '<meta charset="utf-8">';
if (!html.includes(charset)) {
  console.error('csp: dist/index.html has no charset meta');
  process.exit(1);
}
// Directly after <meta charset> so it precedes every script and stylesheet.
const out = html.replace(charset, `${charset}\n  ${meta}`);
const m = out.indexOf('http-equiv="Content-Security-Policy"');
if (m === -1 || (out.includes('<script') && m > out.indexOf('<script'))) {
  console.error('csp: meta must be placed before any script');
  process.exit(1);
}
writeFileSync(file, out, 'utf8');
console.log('csp: meta injected after <meta charset> in dist/index.html');
```

**E.2 `public/_headers`** (read by Cloudflare Workers static assets and Pages; harmless elsewhere)

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: geolocation=(), microphone=(), camera=(), accelerometer=(self), gyroscope=(self)
```

**E.3 `scripts/size.mjs`**

```js
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const dir = 'dist/assets';
if (!existsSync(dir)) {
  console.error('size: dist/assets not found - run npm run build first.');
  process.exit(1);
}
let total = 0;
for (const f of readdirSync(dir).sort()) {
  if (!f.endsWith('.js')) continue;
  const gz = gzipSync(readFileSync(`${dir}/${f}`)).length;
  total += gz;
  console.log(f, `${(gz / 1024).toFixed(2)} KB gz`);
}
console.log('TOTAL', `${(total / 1024).toFixed(2)} KB gz`);
if (total > 200 * 1024) console.warn('WARNING: over 200 KB gz (soft budget)');
```

### Appendix F — copy, fixtures, tests, definition of done

**F.1 `e2e/smoke.spec.ts`**

```ts
import { test, expect } from '@playwright/test';

test('loads with zero network after load, no page errors, empty storage', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('/');
  await page.waitForLoadState('load');

  const after: string[] = [];
  page.on('request', (r) => after.push(r.url()));
  await page.waitForTimeout(800);

  expect(after).toEqual([]);
  expect(errors).toEqual([]);
  await expect(page.locator('body')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('TRIPFIELD');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(5, 5, 6)');
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').count()).toBe(1);
  expect(await page.evaluate(() => {
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    const script = document.querySelector('script');
    return Boolean(meta && script && (meta.compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING));
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.evaluate(() => document.fonts.check('800 20px "Archivo Variable"'))).toBe(true);
});
```

**F.2 Fixtures and tests**

- Copy `docs/reference-fixtures/*` → `tests/fixtures/` (M1.0). Contents: `sample.csv` (42 data rows), `sample-uber.zip` (the same CSV at `Rider/trips_data.csv` + a decoy `rider_other.csv`), `expected.json` (golden values — do not edit):
  `trips=40`, `rejected_rows=2`, `cancelled=3`, `missing_dropoff_time=1`, `missing_coords_trips=2`, `spatial_trips=38`, `currency_counts {MYR:26, SGD:14}`, `odo_total_km=547.9816`, `roads_lines_at_full_cutoff=38`; known trip: `t0 2025-03-14T08:12:00Z`, hour 8, weekday 4, month 3, km 10.299802, minutes 19, speed_kmh 32.5257, bearing 47.7834, fare 11.2, currency MYR, product UberX, city Kuala Lumpur, fare_rank 0.480769.
- Unit tests (Vitest, node; 25 files): `tests/audio.test.ts`, `tests/camera.test.ts`, `tests/controls.test.ts`, `tests/data.edge.test.ts`, `tests/data.test.ts`, `tests/export.test.ts`, `tests/focus.test.ts`, `tests/notice.test.ts`, `tests/preset.test.ts`, `tests/presets.edge.test.ts`, `tests/presets.test.ts`, `tests/projection.test.ts`, `tests/quality.test.ts`, `tests/reactive.test.ts`, `tests/regional.test.ts`, `tests/replay.test.ts`, `tests/resilience.test.ts`, `tests/scene.test.ts`, `tests/services.test.ts`, `tests/share.test.ts`, `tests/smoke.test.ts`, `tests/store.test.ts`, `tests/tilt.test.ts`, `tests/util.test.ts`. Run one file with `npx vitest run tests/data.test.ts`.
- E2E files in `e2e/`: `smoke.spec.ts`, `flow.spec.ts`, `resilience.spec.ts`, `response.spec.ts`, `share.spec.ts`, `export.spec.ts`, `audio.spec.ts`, `quality.spec.ts`. For uploads use the real file: `await page.setInputFiles('#file-input', 'tests/fixtures/sample-uber.zip')`.
- `e2e/flow.spec.ts`: goto `/`; upload the zip; `#piece` visible; `#legend` text equals the roads legend (F.4); click chip `02 CITY` → legend changes and `#strip` text contains `CITY`; move the scrub → `#date` changes; open `#more` → `#sheet` visible; `page.goBack()` → `#sheet` hidden; upload garbage (`{ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('hello') }`) → `#error` visible and `#boot` visible.
- `e2e/share.spec.ts`: upload the zip; More → Share → Copy link (stubbed clipboard), read a freshly computed link (its hash encodes the live state, not a stale `location.href`), open a new page at that URL → same preset and same `#date` (no first-light sweep); a second test changes preset/cutoff and confirms a new Copy produces a different hash; damaged link → boot error copy.
- `e2e/export.spec.ts`: upload the zip; More → Save image → download event; first bytes are the PNG signature; IHDR width/height → long edge ≥ 2560; file > 50 KB (and not a blank frame).
- `e2e/response.spec.ts`: upload the zip; move the mouse over the canvas → canvas pixels change while the `#legend` and `#chips` bounding boxes do not; click a line midpoint → `#readout` appears with trip text; touch tap via `page.touchscreen.tap`; then the mocked orientation cases of [field-response.md](field-response.md) § Acceptance 2 (grant / deny / reject / missing API / no event / late resolve after cancel); reduced-motion → no passive change.

**F.3 Copy (exact strings, put in `src/ui/copy.ts`)**

- Boot: title `TRIPFIELD`; standing line `Small data.`; intent `Your year of rides, redrawn in light and sound.`; CTA `Choose your Uber export`; note `Parsed on your phone. Nothing is uploaded.`; link `Where do I get my export?`; status `TRIPFIELD // 01` and `WAITING FOR FILE`.
- Onboarding sheet: title `Get your Uber export`; steps:
  1. `Open privacy.uber.com and sign in.`
  2. `Choose "Download your data" and confirm the request.`
  3. `Uber emails you when it's ready. Save the ZIP to your phone.`
  4. `Come back here and choose that ZIP just as it downloaded — no need to unzip it.`
  footnote: `The download link in the email expires — grab the file when it arrives.`
- Errors (shown in a line above the CTA, `aria-live="polite"`):
  - `empty`: `That file is empty. Choose the Uber ZIP or the trips CSV inside it.`
  - `unsupported`: `That file type isn't supported. Choose the Uber ZIP or the trips CSV inside it.`
  - `too-big`: `That export is too large to open in the browser. Choose just the trips CSV, or try on a computer.`
  - `corrupt`: `That ZIP looks damaged, incomplete or protected. Download it again from Uber's email, or choose the CSV inside it.`
  - `not-uber`: `We couldn't find Uber trips in that file. Choose the ZIP from privacy.uber.com, or the CSV inside it.`
  - `no-trips`: `No trips found in that file. Request your export again from privacy.uber.com.`
  - `no-usable-trips`: `We found a trips table, but none of its rows had a usable date. Request a fresh export from privacy.uber.com.`
  - `unreadable`: `We couldn't read that file. Try the Uber ZIP again, or the CSV inside it.`
  - share link `damaged`: `That link is damaged or from a newer version. Open a fresh export instead.`
  - `webgl`: `The artwork couldn't start here — WebGL is unavailable or was interrupted. Try an up-to-date browser, or reload.`
  - `render`: `Something went wrong while drawing that export. Try the file again, or reload the page.`
- Boot busy: CTA label changes to `Reading…` while parsing; disabled CTA stays `Choose your Uber export` on a fatal error.
- Unavailable chip `title`s (`COPY.unavailable`): roads `Needs pickup and drop-off coordinates`; city `Needs pickup coordinates`; compass `Needs coordinates and distance`; clock/odo `Needs distance data`. Disabled replay title: `Nothing to replay — only one date in this export.`
- Data notice (`#notice`, `role="status"`, dismiss button aria-label `Dismiss notice`; hidden when nothing to report): parts joined by ` · ` ending in a full stop, in this order — `${n} row(s) had no usable date and was skipped/were skipped`; `All ${n} ride(s) was a cancelled request/were cancelled requests`; `Only ${n} ride(s) in this export — some views will look sparse`; `No pickup coordinates — map views are off`; `No complete pickup-to-drop-off routes — ROADS and COMPASS are off`; `No distances — COMPASS, CLOCK and ODO are off`; `Distances are zero on every ride — CLOCK and ODO are off`; `No fares in this export`; `No drop-off times in this export`; `Partial export: ${n} without drop-off time, ${n} without distance, ${n} without full route, ${n} without fare` (only present categories, in that order); `${n} services: ${up to 3 names, most frequent first} (+${n} more if needed)` (only when >1 distinct product); `${n} currencies — never converted`; `Distance unit not stated — read as miles`.
- Rail: legend lines **F.4**; chip labels `01 ROADS`, `02 CITY`, `03 COMPASS`, `04 CLOCK`, `05 ODO`, `06 RECEIPT`; sound off `SOUND OFF` / on `SOUND ON` (disabled under reduced motion with reason `Sound is off while reduced motion is on.`); more `···` with aria-label `More`; play aria `Play replay` / `Stop replay`; scrub aria-label `Time`.
- More sheet: title `More`; rows `Share`; `Save image`; `Tilt`; `Recenter`; `LED quantise`; `About`; footer `Local only. 0 bytes sent.` (`Share` and `Save image` are wired in M5; M4 ships the other rows.)
- Share sheet: title `Share this piece`; body `This link contains your trip data. Anyone with the link can open it. Nothing is stored on any server.`; buttons `Copy link`, `Cancel`; too big: `Too much history for a link — save the image instead.`; copied: `Copied.`
- About sheet: title `About`; paragraphs: `TRIPFIELD turns a year of your rides into an artwork you can orbit.` / `Six maps, one per view: roads, city, compass, clock, odo, receipt. The piece is drawn from your file on your phone — nothing is uploaded, stored or sent.` / `After Ikeda's data-ization, and the data-humanism of Dear Data; lit like a night-drive instrument panel.` (informational only; Save image and Copy link live in the More → `Share` / `Save image` rows).
- Hints: `Drag to orbit · pinch to zoom` for spatial views, `Drag to inspect` otherwise; tilt copy per Field response; `Headphones on?` (under sound toggle first time).
- Readout `—` for missing values.

**F.4 Legend strings (exact)**

| id | legend |
|---|---|
| roads | `Straight links, not streets · newer rides sit higher` |
| city | `each pin = a place you were picked up · height = rides from there` |
| compass | `each ray = one ride · angle = bearing · length = km` |
| clock | `24 hour spokes × 7 weekday rings · bar length = km` |
| odo | `one line = the year · height = km travelled so far` |
| receipt | `one line = one ride · printed in time order` |

**F.5 Definition of done (run in M7)**

- [x] `npm run check` green; `npm run e2e` green (final verified: 25 unit files / 223 tests; 39 e2e; build/CSP clean).
- [x] One page: view-source has one HTML file, no router, no reload on any interaction.
- [x] CSP meta + headers present in `dist/`; `connect-src 'none'`; Playwright zero-request test passes.
- [x] Six presets; each legend exact; chips switch; scrub works; replay 20 s; first light 3.5 s once; semantic zoom readout; LED toggle.
- [x] Default preset adapts: `roads` for the fixture; `city` for pickup-only; `clock` for a coordinate-less export with distances; `receipt` when only dates/times exist. Unavailable views are disabled with titles + aria-label reasons; readout carries a permanent `UTC` tag and the status-strip date is UTC `YYYY.MM.DD`.
- [x] Data failsafes: empty/unsupported/corrupt/too-big/no-trips/no-usable-trips uploads show F.3 copy; ZIP bombs/non-CSV entries/oversized CSVs are refused before inflation; inflated bytes re-checked against caps; a notice explains partial/missing data, tiny exports, assumed units, mixed currencies and multi-service sets; multi-file trip CSVs merge without dropping data; WebGL-missing and context-lost show the WebGL error instead of a blank page.
- [x] `tests/fixtures/` identical to `docs/reference-fixtures/` (nothing hand-edited; verified byte-for-byte).
- [x] Sound off by default; toggle works; replay + scrub sound; ≤ 32 voices; no audio files in the repo (headless verified; manual listening on real hardware remains open).
- [x] Share link round-trips (preset, seed, camera, cutoff, trips); > 48 KB disables with copy.
- [x] PNG export long edge exactly 2560 with exact aspect (e.g. 1183×2560 at 390×844), display-relative mark scale, clean of HUD/audio.
- [x] Motion: no `top/left/width/height` animation, hover gated, 44 px targets, `100dvh`, safe-area insets, reduced-motion honoured.
- [ ] Artwork response: touch, cursor, optional tilt, fixed HUD, private fallback; [acceptance checks](field-response.md) including physical devices. **Auto checks ticked; physical-device checks remain open (M7.3a).**
- [x] `npm run size` printed ≤ 200 KB gz (~177 KB at final verification).
- [ ] Deployed URL reachable; headers verified with `curl -I`; tested on a real phone (note anything unverified). **Deferred by user: local preview verified at http://127.0.0.1:4173/ with `curl -I`; deployment and real-phone QA remain open.**
- [x] README status boxes ticked; `git tag v1.0.0` (local prototype tag; deployment deferred).

**F.6 Common failures and their fixes**

| Symptom | Likely cause | Fix |
|---|---|---|
| `npm run test` exits 1 "No test files found" | no tests exist yet | add the M0.4 smoke test, or run `npx vitest run tests/data.test.ts` while developing |
| `npm run check` fails on `import.meta.env` types | tsconfig `types` missing | keep `"types": ["vite/client", "node"]` from A.2 |
| `npm run e2e` passes against an old UI | a stale `vite preview` on 4173 was reused | stop it, rerun `npm run e2e` |
| blank page, console mentions CSP | inline `<style>` / `style="…"` attribute or a remote URL | move to CSS files; set style via JS `.style` only; no remote URLs |
| dev HMR breaks after adding headers | CSP meta was put in dev `index.html` | CSP lives only in `dist/index.html` via `scripts/csp.mjs` |
| smoke test sees a request for `/favicon.ico` | favicon link missing | keep `<link rel="icon" href="data:,">` in index.html |
| text renders in Times/Georgia | font imports missing or wrong | imports exactly as A.5; check `document.fonts.check('700 20px "Archivo Variable"')` |
| `Buffer` type error in e2e | missing `@types/node` | `npm i -D @types/node` |
| iPhone stays silent | AudioContext created after an await or outside the click | create it synchronously inside the click handler, then `await ctx.resume()` |
| share link does not reproduce the piece | payload differs from Appendix C | write the round-trip unit test first; trips sorted by t0 |
| PNG export comes out black | `toBlob` called before the frame is drawn, or canvas cleared | render once, then `canvas.toBlob('image/png')` immediately from the same canvas |
| Tilt says "unavailable" | not HTTPS, no `DeviceOrientationEvent`, or denied | that is the designed fallback; test sensors on a real phone over HTTPS |
| test expects 40 trips, gets 39 | a blank-timestamp row was counted, or `??` precedence slipped | follow B.1.1 literally: reject only when t0 is null |
| hash/seed differ between runs | `Math.random()` used inside a preset | presets are pure; only the u32 `seed` is passed |
