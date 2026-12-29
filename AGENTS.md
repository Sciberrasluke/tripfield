# AGENTS.md — working in TRIPFIELD

Entry point for coding agents (and future maintainers). Keep this file short and use it as an index; deep detail lives in `docs/`.

## What this is

A static, browser-only, single-page data artwork (Vite + TypeScript + Three.js + native Web Audio, no UI framework, no backend). A visitor loads an Uber or Bolt export; `loadTrips()` parses it in-tab into `Trip[]` (provider `uber` or `bolt`); six presets own art-type pools (`src/render/arttypes.ts`, 44 forms incl. travel-led forms in `src/render/travel.ts`) and 12 coherent finishes; `src/insight/profile.ts` + `src/render/programme.ts` build each export's programme with a bounded data-led lottery: forms and finishes are ranked by trait fit, then drawn with rank weights capped at 1.25x/0.75x (forms) and 1.15x/0.85x (finishes); every eligible art type keeps a real chance (no argmax lockouts), all works in a view use distinct finishes; 9 works/view except FIELD LOG (3 works; 48 per programme); `FieldRenderer` draws a layered, dissolving scene; an endless procedural loop (`src/render/cycle.ts`) walks the assigned playlist; the More sheet's Timeframe control (All time / last 12 months / last 6 months, anchored to the newest ride) swaps the active trips, programme, availability, insight and exports via `src/data/timeframe.ts` + `SET_TIMEFRAME` in data-sized acts (6–32 s; 16 s reference) with an overlapping cross-dissolve, a very close cinematic camera, and one continuous audio stream; a Quiet HUD wraps it. Every art form runs through `src/render/ambience.ts` (seeded 3D fillers + per-form fill/angle camera) and must stay visually distinct and full-frame. No trip data leaves memory except opt-in exports the visitor triggers: **Share story video** (selected 9:16 MP4, 15 s default, to the OS share sheet), **Save image** (4:5 / 1:1 / 9:16 PNG), **Save story video** and **Share story video** with a Dynamic range SDR/HDR10 toggle (always visible, SDR default; optional HDR10 HEVC Main10, Rec.2020/PQ, in-tab; HDR10 disabled with inline SDR note when unsupported).

## Read order

| Topic | Where |
|---|---|
| Architecture, data flow, extension cookbook | `docs/ARCHITECTURE.md` |
| **Changing the artwork / palette / sound quickly** | `docs/ART_GUIDE.md` |
| Intent, look, behaviour (source of truth) | `docs/2026-12-18-tripfield-design.md` |
| Contracts, appendices, test matrices | `docs/2026-12-18-implementation-plan.md` |
| Decisions (why things are the way they are) | `docs/adr/` |
| Public release history | `CHANGELOG.md` |
| Gates & contribution conventions | `CONTRIBUTING.md` |
| Privacy/security model | `SECURITY.md` |
| Privacy audit checklist | `PRIVACY_AUDIT.md` |

## Commands (run from repo root; Windows git-bash verified)

```bash
npm run dev        # Vite dev server, 5173
npm run check      # tsc --noEmit + vitest run + vite build (CSP injected)
npm run e2e        # build + Playwright preview on 127.0.0.1:4173 (1 worker, serial; ANY running preview for this project blocks Vite's project lock, so stop it first; config also passes --bypass-lock)
npm run size       # gzip size: budgeted entry chunk <= 200 KB (current 188.7 KB) + on-demand chunks (art builders 34.0, export ~18.3, data fallback 10.7, random 1.9, share decode 2.3, upload worker 14.0, audio runtime 8.3 prefetched; TOTAL ~283.5 KB). The entry budget passes; lazy chunks load on demand. Story video: 10/15/20 s 9:16 clips (3 equal acts), offline WebCodecs H.264-first then HEVC with MediaRecorder fallback and OfflineAudioContext score; optional HDR10 export via the Dynamic range SDR/HDR10 toggle (applies to Save and Share story video; renderer float HDR target → Rec.2020/PQ grade → 10-bit I420 → WebCodecs HEVC Main10 → HDR10 metadata boxes, AAC audio; automatic SDR fallback; live canvas stays SDR). Images: 4:5 / 1:1 / 9:16 (2560 long edge; phone-like point scale). Share story video: Web Share API with the selected 9:16 MP4 (15 s default), cached after render, one retap when activation expires, fallback download. Art direction: floral sci-fi Quiet HUD; six views (ROOTS / CANOPY / HELIOTROPE / BLOOMCLOCK / RINGS / FIELD LOG; internal ids roads/city/compass/clock/odo/receipt), art pools: ROOTS 10, CANOPY 9, HELIOTROPE/BLOOMCLOCK/RINGS 8 each, FIELD LOG 1 (canonical + biome + travel-led forms). During playback the interface is art-only by default: SOUND OFF/ON, an interface toggle and prev/next arrows; Fullscreen in the rail enters real fullscreen. Intro: typed wordmark, Command Prompt notes (privacy, gallery label, ASCII sakura), then minimal landing. Fonts use the @font-face rules in `src/styles/tokens.css` pointing at `public/fonts/*.woff2` (Archivo variable, no width axis; preloaded in index.html).
npx vitest run tests/data.test.ts          # one unit file
npx playwright test e2e/share.spec.ts      # e2e needs `npm run build` first / preview via config
```

A task is done only when `npm run check` is green, `npm run e2e` is green, and the relevant tests exist.

## Hard invariants (do not break silently)

1. **No trip-data network, no storage.** No `fetch`/XHR/WebSocket, analytics SDK, cookies or localStorage/sessionStorage in `src/` or deps; audio/files must not be loaded from URLs. Trip data lives in JS memory and is never sent. The only network activity is Cloudflare's edge-injected anonymous Web Analytics beacon: CSP is `script-src 'self' https://static.cloudflareinsights.com` and `connect-src 'self'` (same-origin `/cdn-cgi/rum`); if RUM is disabled at Cloudflare, zero-network still holds. `navigator.share` (files only, title `TRIPFIELD`) and a temporary `<a download>` are the only opt-in outputs; the old clipboard Copy-link path is test-only.
2. **One app page.** One app page `index.html`; the other HTML files are static, JavaScript-free content pages: `public/privacy.html` (`/privacy`) and the guide pages `public/how-it-works.html`, `public/uber-trip-art.html` and `public/bolt-trip-art.html` (served through `_redirects`). No router, no reload on the app page, canvas created once and never torn down. Local lazy chunks (art geometry builders, audio runtime, PNG/video export, random sample, no-Worker upload fallback, share-link decode) and a same-origin upload worker are allowed; no app network requests (only the edge-injected Cloudflare beacon). No React/R3F/CSS frameworks.
3. **Runtime deps are fixed:** `three`, `papaparse`, `fflate`, `mp4-muxer`, `@fontsource-variable/archivo`, `@fontsource/jetbrains-mono`, `@fontsource/instrument-serif`. Do not add dependencies without an explicit decision (record an ADR).
4. **Fixtures are immutable.** `docs/reference-fixtures/*` must stay byte-identical to `tests/fixtures/*`; never edit or regenerate them. Never commit personal export data.
5. **No console output** in `src/` (load warnings stay in `LoadResult.warnings`, developer-only).
6. **All user-facing copy lives in `src/ui/copy.ts`**; UI modules interpolate, they do not hardcode prose. F.3 strings in the plan are contract.
7. **Art data-flow boundary:** `src/data` never imports from `src/render`/`src/audio`/`src/ui`; `src/share` may type-only import render contract types (`PresetId`, `CamState`) and runtime-import `data/derive` (`decode.ts`), but never runtime-import render/audio/ui. Presets are pure geometry builders in `src/render/presets/*.ts` (no three/DOM imports); only `src/render/engine.ts`, `src/render/marks.ts` (shader materials/colour constants), `src/render/camera.ts` (camera/vector maths) and `src/render/exportPng.ts` (`Vector3` for export framing) import `three`; `src/ui/*` may use the light preset catalogue (`presetCatalog.ts`) for legend/availability and pure `data/summary`, `data/insights`, `data/timeframe` helpers but never import `three` or engine internals; `actions.ts` orchestrates without reaching into Three internals.
8. **Palette lives in `src/styles/tokens.css`** (dark near-black `--void`, ink, one acid accent `--acid`, `--scan`, `--alert`). Change colours there, not in components.
9. **UTC is explicit.** Timestamps are parsed as UTC; zone-less non-ISO strings are rejected; `*_local` columns are not mapped. Month is 1-based (`getUTCMonth()+1`), weekday 0=Mon.
10. **Reduced motion = no motion.** `prefers-reduced-motion` stops the autoplay loop and camera choreography, shows act 0's scene/style at the selected history instantly (`#cycle-label` = `STILL · FULL VIEW`), and disables drift, tilt, veil animation and the Sound control (disabled with `Sound is off while reduced motion is on.`; any running score is stopped). Audio-reactive uniforms stay at exact zero. `#audio-veil` stays at opacity 0. There is no scanline element.
11. **Entry bundle stays light:** the entry runtime may import only metadata (`presetCatalog.ts`, `artRegistry.ts`) and the lazy loaders (`artRuntime.ts`, `audio/lazy.ts`, dynamic `share/url`). Never statically import `presets/index.ts`, `presets/*` geometry, `arttypes.ts`, `render/biome.ts`, `audio/engine.ts`, `audio/schedule.ts` or `share/url.ts` from `actions.ts`/`store.ts`/`ui/*`; those live in on-demand chunks and are awaited before use. `npm run size` budgets the entry chunk at 200 KB gz.
12. **Sound is lazy and click-gated:** `AudioContext` is constructed and resumed synchronously inside the sound toggle's click turn (the lazy facade passes that pre-created context to `AudioEngine.enable(ctx)` after its chunk arrives); no audio before that; suspend on hidden; no audio files/URLs.
13. **Share format v1 is legacy decode-only** (`src/share/*`). `#v=1` links still decode on boot; the app no longer encodes or copies links (the codec helpers and clipboard helper remain test-only). Never put trip data in query strings, storage or logs.

## Where to change what (quick table)

| I want to change… | Edit here | Then |
|---|---|---|
| Palette, typography tokens | `src/styles/tokens.css`, `src/styles/base.css` | unit tests unaffected; run size + e2e |
| A view's geometry/encoding/legend | `src/render/presets/<view>.ts` (contract `src/render/types.ts`; atlas helpers incl. `regionMap` in `presets/shared.ts`) | `tests/presets*.test.ts`, visual check, e2e |
| Mark size/shape/glow, glyph styles or audio-reactive shader maths | `src/render/marks.ts`, `src/render/engine.ts` (`setStyle`, `setAutoCamera`, `setAudioReactive`, `applyPointScale`) | `tests/reactive.test.ts`, audio e2e |
| Camera rules/zoom | `src/render/camera.ts`, `src/render/presets/*` (`camera`) | `tests/camera.test.ts`, `tests/presets*.test.ts` |
| Readout/labels/copy | `src/ui/copy.ts`, `src/render/preset.ts` (`formatReadout`) | `tests/preset.test.ts`, `tests/notice.test.ts`, e2e |
| Autoplay loop timing, styles, camera choreography | `src/render/cycle.ts`; wiring in `src/app/actions.ts` (`beginCycle`, `applyCycleFrame`, frame handler) | `tests/cycle.test.ts`, e2e flow/response/audio |
| Procedural score (legacy D.1 + v2 rich generative score) | `src/audio/schedule.ts` (`buildReplayEvents`, `buildRichScore`, `PRESET_KEYS`) | `tests/audio.test.ts`, `tests/rich-audio.test.ts` |
| Synth timbres/mix | `src/audio/voices.ts` (D.2), `src/audio/engine.ts` (graph) | `tests/audio.test.ts`; **manual listening still required** |
| Audio-reactive visuals | `src/render/marks.ts`, `src/render/engine.ts`, `src/app/actions.ts` frame handler, `src/styles/ui.css` (`#audio-veil`) | `tests/reactive.test.ts`, `e2e/audio.spec.ts` |
| Share codec/URL rules | `src/share/{encode,decode,url,types}.ts` | `tests/share.test.ts`, `e2e/share.spec.ts`; bump version if format changes |
| Export PNG | `src/render/exportPng.ts` (`exportLayout`), `src/render/engine.ts` constructor opts | `tests/export.test.ts`, `e2e/export.spec.ts` |
| Data aliases/units/failsafes | `src/data/{aliases,normalize,unzip,index,limits,summary}.ts` | `tests/{data,data.edge,regional,resilience,services,notice}.test.ts` |
| Adaptive quality | `src/render/quality.ts`; wiring in `src/app/actions.ts` | `tests/quality.test.ts`, `e2e/quality.spec.ts` |
| UI shell/sheet/rail (no play/scrub; live movement line) | `src/ui/*.ts`, `src/styles/ui.css`; state in `src/app/store.ts`; wiring in `src/app/actions.ts` | e2e flow/response/resilience |
| Timeframe range and active trip set | `src/data/timeframe.ts`, `allTrips`/`SET_TIMEFRAME` in `src/app/store.ts`, refresh in `src/app/actions.ts`, sheet/handlers in `src/ui/sheet.ts` | `tests/timeframe*.test.ts`, e2e/timeframe |

## Module boundaries & known exceptions

Dependency direction: `util` ← `data`/`share`/`render` ← `audio` ← `app` ← `main`; `ui` may import types, copy, the preset registry (legend/availability only), `data/summary` (`notice.ts`), `data/insights` and `data/timeframe` (`sheet.ts` timeframe summary/insight); `share/decode.ts` may import `data/derive`. Keep `src/app/actions.ts` as the closure controller; pure logic belongs in helpers (`src/app/scene.ts`, `src/render/cycle.ts`, `src/render/*`, `src/share/*`, `src/audio/*`). Documented large files (sizes drift; check `wc -l`): `actions.ts` ~2,700, `render/biome.ts` ~1,580, `render/arttypes.ts` ~1,170, `render/exportVideo.ts` ~1,145, `render/engine.ts` ~1,170, `audio/engine.ts` ~910, `audio/voices.ts` ~600, `render/controls.ts` ~330, `render/tilt.ts` ~330; `ui.css` ~700 lines. If you touch these, keep the public contracts stable and add tests. `src/util/hash.ts` (`fnv1a`) has no runtime importer; it is a test-only helper and is tree-shaken from the bundle.

## Conventions

- TypeScript strict; single quotes; 2-space indent; semicolons; no `any` unless isolating a browser/test shim; no dead exports.
- Pure modules are unit-tested in node (`tests/`); DOM/WebGL behaviour is checked with Playwright (`e2e/`), which builds and serves a fresh production preview.
- Canvas/Three.js: do not animate `top/left/width/height`; use transforms/opacity; hover rules only under `(hover:hover) and (pointer:fine)`; 44 px touch targets; safe-area/`100dvh`.
- Default preset is adaptive: ROADS (full coord pair) → CITY (pickups) → CLOCK (positive distance; ODO shares that requirement but is not chosen as the default) → RECEIPT (time only). Unavailable chips are disabled with title + aria-label reasons.
- **No screenshots contain trip data in the repo.** Keep scratch probes out of the repo (use `$TMPDIR`/`$LOCALAPPDATA/Temp`).

## Pitfalls that already bit us

- `AudioEngine.startReplay` schedules against `AudioContext.currentTime`, never rAF; `opts.crossfadeSec` fades old voices instead of cutting to silence. The act loop pauses (and stops audio) on a hidden tab or open sheet, resumes from the same cycle frame, and crossfades a rising/braam/whoosh transition at each act boundary; mid-act enable starts a stream chunk at `cycleFrame.localMs`.
- `cycleAt(elapsed, tMin, tMax, artTypeCount, seed, actMs, works?)` is pure time → art state. With an export loaded, `actions.ts` builds one `Programme` from `buildProgramme(trips)` and passes its assigned playlist for the current view; `actRef` walks that playlist, switching art type and finish together. Without a playlist (intro/boot) `actRef` falls back to the legacy deterministic walk; `styleForAct(act, seed)` now returns a coherent catalogue finish, never a component-wise mix. Act 0 reveals once (ease-out cubic, 9 s) then every act shows full history — there is no reverse-to-empty. Dissolve starts `CROSS_PRE_MS` before a boundary and finishes `CROSS_POST_MS` after it (`CROSS_MS`); `engine.transitionTo` keeps incoming fully in by 72% while outgoing only starts fading at 25%, so combined brightness never dips. Camera orbits use one continuous clock (`cinematics(0, now/1000, 0)`) and target actual hit endpoints from dense neighbourhoods; no jump cuts.
- Audio is one continuous stream, not one replay per act: `startAudioStream()` builds 4-act chunks with a single ambient bed (+3 s tail overlap), `appendAudioStream()` calls `AudioEngine.appendReplay()` before the horizon, and acts change only the melodic/rhythmic layer. No per-act risers/braams restarts the score; those cues are data-driven inside `buildRichScore`.
- `regionMap` clusters by pickup within ~1.2° into up to four panels and fits each panel with a 2–98% robust local hull clamped to ±1.08; tiny outlier regions fold into the nearest larger region. Without it, multi-country exports collapse into two pinpricks.
- Export must not create a canvas at export pixels and then set a large pixel ratio before the renderer's logical size: use `exportLayout()` (logical view = export pixels, pixelRatio 1, `pointScale = width/displayWidth`) and `engine.dispose(true)` to release the temporary WebGL context.
- `decimal commas` matter for coordinates and 3-decimal amounts; never treat a single comma as a thousands separator.
- `PRESETS` and availability objects inherit `Object.prototype`: always check own properties (`isPresetId` in store).
- Sheet `refresh()` replaces innerHTML: keep scroll + focus restoration (LED/tilt state changes).
- Golden fixture values (42 rows → 40 trips, 38 spatial, 547.9816 km, etc.) are asserted across data/preset/e2e; do not change without a new decision.
- Assignment must be data-led but bounded: membership in `src/render/programme.ts` uses rank-weighted draws (`rankWeights`, `weightedSample`) with `FORM_WEIGHT_SPREAD` 0.25 and `STYLE_WEIGHT_SPREAD` 0.15, so best-fit forms get 1.25x and least-fit 0.75x weight (finishes 1.15x/0.85x). Never reintroduce an argmax that locks out low-fit forms or finishes, and do not flatten the odds to pure uniform either: insights must steer the draw. `tests/balance.test.ts` guards the bounded inclusion bands, role-mix targets and finish uniqueness.
- Only Uber and Bolt exports are accepted. `src/data/bolt.ts` parses Bolt `Order history/rides.csv` and direct `rides.csv`; Bolt rows without a distance are estimated from coordinates and flagged via `LoadResult.distanceEstimated` (shown in the notice). Do not add other providers or relax the "only Uber and Bolt" copy without a decision; story insights must name UBER, BOLT or stay neutral for a mixed set.
- The landing page offers random sample data via `#random` (`src/data/randomTrips.ts`, lazy public chunk). It must stay public, generate complete trips locally with no network or storage, be labelled by `COPY.notices.randomSample` in the piece, and reset when a real export loads. `tests/randomTrips.test.ts` and `e2e/random.spec.ts` guard this.
- Art forms must fill the frame and stay distinct: ambient motes/petals/orbits/wisps are non-data fillers in `src/render/ambience.ts`; camera framing lives in its `FILL`/`ANGLE` maps. Never make two forms the same silhouette with only a finish change. Typographic forms use many small glyphs as petal/filament/tag texture, not clouds of fat numerals.
- Fare metrics are per currency: `facts.farePerKm` is null for multi-currency exports, and `splurge` uses average fare rank inside each trip's currency (never a cross-currency sum).
- Reduced motion must not launch the cycle: `beginCycle()` returns early, `onReducedChange` sets cutoff to tMax and clears zoom/auto camera; check `e2e/response.spec.ts` and `e2e/audio.spec.ts`.
- Export must pass the on-screen `artIndex` and full style; `buildArtScene` is the single art-type registry (`sceneFor(..., artIndex)`, loaded via `artRuntime.ts`), and type 0 of each category is still the canonical `PRESETS` builder.
- Audio-reactive visuals: `FieldRenderer.setAudioReactive(level, bass, high, beat)` drives strong shader colour/glow/size/gamma/glyph changes, a reactive camera pulse/rotation in `applyCurrentCamera`, and receipt brightness; `actions.ts` computes an onset envelope (`beatPulse`) from analyser band rises and can flip to another style assigned to the current art type on strong accented beats (`onAudioBeat`, >0.075 flux, 4.2 s cooldown, never during a dissolve). All reactive fields are zero when sound is off/reduced motion, so the static frame is unchanged.

## Definition of done

`npm run check` and `npm run e2e` green; new/changed behaviour covered by tests; docs updated (a `CHANGELOG.md` entry, design/plan if contracts changed, an ADR if a decision changed, and `PRIVACY_AUDIT.md` if a privacy claim changes); no new `console.*`, network calls, storage use, or personal data; copy in `copy.ts`; visual check at 320×568, 390×844 and 1440×900 for UI/art changes.
