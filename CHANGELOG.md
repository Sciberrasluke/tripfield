# Changelog

## v2.47.0 (30 December 2026)

Phase 1 art direction: the public piece now plays one unified Art reel instead of five separate view chapters.

- The footer rail offers only **Art** and **FIELD LOG**, redesigned as a two-mode switch; the old ROOTS/CANOPY/HELIOTROPE/BLOOMCLOCK/RINGS choices are gone from the UI while chapters, art-type pools and assignment rules remain in the backend.
- Art merges every assigned work from the five chapters (3 forms x 3 styles each) into one shuffled, continuously playing reel with chapter-specific geometry, palette, label and audio per act; FIELD LOG remains its own receipt chapter.
- New floral sci-fi art direction: whole-object pivot motion profiles per art type, shared hub/corridor de-clumping rules, stronger ROOTWORK/GRASSWAY volume, multi-bouquet ROAD BOUQUET with reframed camera, data-varied BLOOM CORRIDOR with drifting pollen and bloom-language leaf petals, 9-tile ground-grid scenes for POLLEN / BLOOMDATES / GLASSHOUSE, and zoom-out limits.
- The developer menu is not part of the public build or repository release; `?dev=1` no longer loads any dev UI or chunk.

All notable changes to TRIPFIELD. The project uses semantic-style versions; the public repository starts from the v2.43.x line. Earlier development was kept in a private working log.

## v2.46.3 (29 December 2026)

- Rewrote the exhibition-style intro note (and matching About text) around nature, travel, geography and technology. Removed the timeframe paragraph and the "three forms from each view" copy. Text contains no colons. Intro tests updated to lock the new wording.

## v2.46.2 (28 December 2026)

- The randomly generated sample now spans at least 19 months (570–969 days), with rides anchored at the oldest and newest ends and at the 12-month and 6-month points. All time, Last 12 months and Last 6 months are therefore always populated and visibly different. Unit and e2e coverage added.

## v2.46.1 (28 December 2026)

- Simplified the top status strip: removed the live cutoff date, moved the trip date range to the right, and kept the view label on the left. The waiting state shows WAITING FOR FILE on the right. Reveal timing and data are unchanged; e2e checks now observe the rendered frame instead of the removed date.

## v2.46.0 (28 December 2026)

- Added a **Timeframe** control at the top of the More sheet: All time, Last 12 months or Last 6 months, counted back from the newest ride in the export using UTC calendar months (inclusive boundary, day clamping). The default remains All time and nothing is stored; a reload returns to All time.
- The active range re-derives trips (including per-currency fare ranks), rebuilds the programme and artwork, reframes act 0, resets the cycle and audio, updates view availability with fallback and a remembered view on return, updates the dataset notice and the view-specific insight, and is used by still, story-video and share outputs. The video cache key includes the active trip set and range.
- The More sheet shows live counts, UTC month span and the active view's story insight; a fallback explanation is shown inside the sheet and the notice countdown starts only after the sheet closes. The control is a labelled radiogroup with arrow keys, visible 44px segments, a persistent screen-reader announcement and escaped trip-derived text.
- WebGL context restore keeps the full export and active range; failed states clear trip memory. New unit, UI and e2e coverage (`tests/timeframe.test.ts`, `tests/timeframe-ui.test.ts`, `e2e/timeframe.spec.ts`); docs, About, guide pages, `llms.txt`, README, privacy note and release metadata updated. No new network, storage, cookies or CSP changes.

## v2.45.0 (28 December 2026)

- Added three static, JavaScript-free guide pages: `/how-it-works`, `/uber-trip-art` and `/bolt-trip-art`. Each has its own title, description, canonical URL, Open Graph and Twitter metadata, JSON-LD `WebPage` + `BreadcrumbList`, a contents list, internal links and synthetic-sample artwork.
- Added `/guides.css` and three page hero images plus the six-view and data-flow plates under `public/guides/`.
- Wired the pages into `_redirects` (extensionless and trailing-slash paths), `_headers` cache rules, `sitemap.xml`, `llms.txt`, the no-JavaScript fallback, the privacy footer and the live verification script.
- No app JavaScript changes; the privacy model and CSP are unchanged.

## v2.44.0 (28 December 2026)

- Added Instagram and GitHub links across the public pages: an Elsewhere section in the More sheet, links in the landing footer, links in the no-JavaScript fallback and privacy page footer, profile links in `llms.txt`, and identity links in the Person structured data.
- No new network requests: these are ordinary outbound links with `rel="noopener noreferrer"`, opened in a new tab. The local-only app and strict CSP are unchanged.

## v2.43.1 (27 December 2026)

Public repository preparation and privacy cleanup.

- Removed the abandoned Uber API connection plan and all related public copy. TRIPFIELD accepts Uber and Bolt export files only; there is no account connection, OAuth flow or token relay in the repository or on the website.
- Simplified `/privacy`: removed the unimplemented "Connecting Uber" section, renumbered the sections and aligned the wording with the shipping static app.
- Added open-source licensing: MIT for code, CC BY-NC 4.0 for artwork and documentation, third-party notices and the SIL Open Font License text for the self-hosted fonts.
- Added the public README, banner, six-view gallery plate and privacy flow diagram; added design and build sources under `docs/`.
- Added `PRIVACY_AUDIT.md`, `tests/privacy-scan.test.ts`, `e2e/privacy.spec.ts` and `scripts/verify-live.mjs` to turn the privacy promise into checkable evidence.
- Added `SECURITY.md` reporting channels and scope, `CODE_OF_CONDUCT.md`, `SUPPORT.md`, issue and pull-request templates, and Dependabot configuration.
- Curated the public documentation set: scrubbed deployment and design docs; kept architecture, art guide, ADRs, design and research notes; excluded the private build log, audit diaries, archives and mockups.
- CI now runs on pull requests and pushes with read-only token permissions, concurrency cancellation, Playwright browser caching, dependency audit and failure-only test artifacts.

## v2.43.0 (27 December 2026)

- Moved heavy runtime code out of the entry bundle: art geometry builders, the audio runtime, share-link decoding, PNG/video export, the random sample and the no-Worker fallback load as local on-demand chunks. The entry stays under the 200 KB gzip soft budget; total on-demand JS is reported separately.
- Kept sound click-gated: the small audio runtime is prefetched during boot, while `AudioContext` is still created and resumed synchronously in the SOUND click.
- Added a light preset catalogue and art registry for entry-side labels and cameras, with parity tests against the geometry builders.
- Added the manifest's 192 px icon and completed the v2.42 audit documentation pass.

## v2.42.0 (27 December 2026)

- Completed a full correctness, privacy, UI, accessibility, performance and test audit pass.
- Fixed the cycle wrap so the incoming act is not overwritten by the outgoing clock act; fixed act-0 camera parity, story-export segment selection, HDR fallback state and aggregate reveal quantisation.
- Improved renderer and data hot paths: memoised bounds and region maps, a pickup-cell set for tick geometry, precomputed sort keys and a capped scene cache.
- Hardened the CSV guard and parser limits; aligned analytics wording across the privacy page, `SECURITY.md` and docs.
- Self-hosted the latin WOFF2 fonts from `public/fonts/` with `@font-face` and preloads, removing duplicated font assets from the build.
- Added reduced-motion sound messaging, 44 px touch targets and lab experiments, focus restoration, landmark fixes, manifest icon and sitemap metadata updates.
- Added the first GitHub Actions CI workflow, `e2e/audit-ui.spec.ts`, and the `audit-ui`, `csv-guard`, `render-perf` and `state-audit` test suites.

## v2.41.x (22-26 December 2026)

- **v2.41.5**: removed the no-JavaScript fallback flash with a tiny head script that marks the document as script-capable before first paint.
- **v2.41.4**: refreshed the social banner subtitle to "your own rides", versioned the social image URL and replaced the favicon set with the acid-lime TF monogram.
- **v2.41.3**: retitled `/privacy` to "Privacy and legal" and clarified that Uber and Bolt exports are read locally only.
- **v2.41.2**: neutral provider naming, legal and trademark notices, plain-language disclaimers and synthetic sample products that do not use provider branding.
- **v2.41.1**: renamed the random-sample action to "Use randomly generated data".
- **v2.41.0**: added Bolt rider data export support (ZIP or `Order history/rides.csv`), provider-aware story insights, a Bolt onboarding tab and synthetic Bolt fixtures. Distances are estimated from coordinates when Bolt omits them and the notice says so.

## v2.40.x (21-22 December 2026)

- **v2.40.3**: changed the privacy contact to `hello@sciberrasluke.com`.
- **v2.40.2**: added the static, JavaScript-free privacy and legal page at `/privacy`, linked from the app footer and fallback.
- **v2.40.1**: added the Google Search Console verification file and set `html_handling: none` so exact static paths resolve.
- **v2.40.0**: added full metadata, Open Graph and Twitter cards, JSON-LD, sitemap, robots, `llms.txt`, manifest and icons.

## v2.32.0 - v2.39.0 (21 December 2026)

- Replaced the randomised art walk with a deterministic, data-led programme per export: six views, 44 procedural art forms, 12 finishes, 48 works per programme, looping endlessly.
- Added the art-direction pass and 3D depth pass: 3D ambient fillers, rebuilt spatial forms, stronger silhouettes and full-frame compositions.
- Consolidated FIELD LOG to a single receipt art form with three finishes; removed FARE BLOOM, PRESSED WAYBILL and STAMP GARDEN.
- Added the "Use randomly generated data" sample path on the landing page: local only, no network, no storage, labelled in the app.
- Removed the private developer tooling from the public build; the shipped site has no developer menu or demo chunks.

## v2.27.0 - v2.31.1 (19-20 December 2026)

- Added optional HDR10 story export (HEVC Main10, Rec.2020/PQ, in-tab) with capability probing, SDR fallback and a Dynamic range toggle in More.
- Added the Web Share story video path, image ratio selector, story lengths (10, 15 or 20 s) and zeroed MP4 timestamps.
- Applied the botanical view names ROOTS, CANOPY, HELIOTROPE, BLOOMCLOCK, RINGS and FIELD LOG.
- Hardened parsing and limits, fixed regional duplicate merging, corrected the ambient audio stream, and improved keyboard, touch and reduced-motion behaviour.
- Retired the Copy link UI; legacy `#v=1` links remain decode-only.

## v2.0.0 - v2.2.0 (18 December 2026)

- Reworked the piece into an endless, self-playing data artwork with a cinematic camera, cross-dissolved scenes, layered point/line/glyph rendering and a procedural generative score.
- Made six views aggregate or per-trip data into botanical, map, compass, clock, distance and receipt forms; added the Quiet HUD, onboarding, story export and local-only data pipeline.
- Added synthetic golden fixtures and the privacy-first architecture: no backend, no upload, no cookies or trip storage; output only when the visitor asks.

## v1.0.0 (18 December 2026)

- First complete local build: six presets, WebGL renderer, Web Audio score, share/export pipeline, tests and deployment runbook. Public launch at [tripfield.art](https://tripfield.art) followed on 21 December 2026.
