<p align="center">
  <a href="https://tripfield.art"><img src="docs/assets/readme-banner.webp" alt="TRIPFIELD: a floral sci-fi field grown from your own rides" width="100%"></a>
</p>

<p align="center">
  <a href="https://tripfield.art"><strong>Open TRIPFIELD</strong></a> &nbsp;·&nbsp;
  <a href="#privacy-you-can-verify">Verify privacy</a> &nbsp;·&nbsp;
  <a href="PRIVACY_AUDIT.md">Audit notes</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

**A year of rides, or all of them, drawn as an instrument that plays itself.** TRIPFIELD turns an Uber or Bolt trip export into an endless, audio-reactive 3D data artwork that runs entirely in your browser. No account. No upload. No trip data leaves your device.

## Six views of the same rides

<p align="center">
  <img src="docs/assets/readme-views.webp" alt="Six TRIPFIELD views: ROOTS, CANOPY, HELIOTROPE, BLOOMCLOCK, RINGS and FIELD LOG" width="100%">
</p>

Every export is read once and composed into six views: **ROOTS** for routes, **CANOPY** for places, **HELIOTROPE** for bearing and hour, **BLOOMCLOCK** for weekday and time, **RINGS** for distance and **FIELD LOG** for fare records. Each view draws the same rides through a different lens, then builds a programme from 44 procedural art forms and 12 finishes. In **More**, the **Timeframe** control can grow **All time**, the **last 12 months** or the **last 6 months**, counted back from your latest ride; the artwork, insight and exports follow the chosen rides. The piece plays itself, indefinitely, with procedural sound off until you ask for it.

*Screenshots show the built-in synthetic sample data, not the author's rides.*

## Privacy you can verify

<p align="center">
  <img src="docs/assets/readme-flow.png" alt="Data flow: export to Web Worker, in-memory trips, procedural art, opt-in outputs; no backend, no upload, no cookies, no trip storage" width="100%">
</p>

There is no backend, no database, no analytics SDK, no account and no trip storage. Your export is parsed in a same-origin Web Worker, held as a JavaScript array in this tab and turned into WebGL geometry and Web Audio on the fly. Reload the page and it is gone. The app makes no network requests; the only outbound paths are the files you explicitly save or hand to your device's share sheet.

This is not only a promise in a README. It is checked by the test suite and enforced by the Content Security Policy:

| Claim | How to check |
|---|---|
| No app network requests | `e2e/smoke.spec.ts`, `e2e/response.spec.ts`, `e2e/audio.spec.ts` |
| No cookies, local storage or session storage | storage assertions in the e2e suite; `src/` contains no storage APIs |
| Strict CSP and headers | [`public/_headers`](public/_headers), [`scripts/csp.mjs`](scripts/csp.mjs), `tests/smoke.test.ts` |
| Parser limits and malformed input | `tests/data*.test.ts`, `tests/csv-guard.test.ts`, `tests/resilience.test.ts` |
| Dependency audit | `npm ci && npm audit` |

The page is hosted on Cloudflare Workers. Cloudflare's edge injects a cookieless Web Analytics beacon and standard hosting headers, and processes ordinary request metadata (IP address, user agent, path) like any host. The app itself sends nothing. [`PRIVACY_AUDIT.md`](PRIVACY_AUDIT.md) has the full claim-to-test checklist, a DevTools walkthrough and the limits of what a repository can prove; [`SECURITY.md`](SECURITY.md) covers the threat model and reporting.

## Run it locally

Requirements: Node 22.12+ and npm 10+.

```bash
npm install
npx playwright install chromium   # e2e tests only
npm run dev                       # http://localhost:5173
npm run check                     # type-check, unit tests and production build
npm run e2e                       # browser tests against a fresh preview (serial)
npm run size                      # gzipped entry chunk and on-demand chunks
```

Open the dev server, choose `tests/fixtures/sample-uber.zip` or `tests/fixtures/sample-bolt.zip`, or press **Use randomly generated data** on the landing screen. Both fixtures are synthetic.

## What is inside

- **Rendering:** custom Three.js layer for depth-graded points, lines and 3D typographic glyphs, with a cinematic camera, cross-dissolves and a procedural noise pass.
- **Sound:** a procedural Web Audio score with per-view scales, ride-driven notes, risers and sub drops. Off by default.
- **Exports:** opt-in PNG stills, H.264/HEVC story videos, an HDR10 path where the browser supports HEVC Main10, and the native share sheet. All encoded in the tab.
- **Build:** Vite, plain TypeScript and DOM, native Web Audio, no UI framework. Entry JS is about 188 KB gzip; art geometry, audio, exports and share decoding are local on-demand chunks.
- **Data pipeline:** Uber and Bolt CSV/ZIP normalisation, strict parser limits, graceful gaps for missing fields. No external map tiles, no geocoding.

Start with [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the system, [`docs/ART_GUIDE.md`](docs/ART_GUIDE.md) for how the artworks are built, and [`docs/adr/`](docs/adr/) for the decisions behind them.

## Supported exports

| Source | What is read |
|---|---|
| Uber trip export (ZIP or CSV from privacy.uber.com) | Rider trip table |
| Bolt rider data export (ZIP or `Order history/rides.csv`) | Rider ride history |
| Built-in random sample | Synthetic trips generated in the tab |

Only Uber and Bolt exports are accepted. There is no live Uber or Bolt account connection and no API import; you bring your own file. Other CSVs inside an export (Eats, profile, account, rentals) are ignored. Missing fields stay missing and disable the views that need them; distances are estimated from coordinates only when absent, and that is disclosed in the notice.

## Status and limitations

Live at **[tripfield.art](https://tripfield.art)**. The automated suite runs in headless Chromium; it verifies logic, privacy behaviour, exports and rendering, but not physical-phone audio or Safari's audio unlock, real share-sheet targets or HEVC hardware paths. Those remain manual checks. See [`SECURITY.md`](SECURITY.md) for the full list of residual risks.

## Security, contributing and licence

- Security issues: see [`SECURITY.md`](SECURITY.md). Please do not open a public issue with exploit details, and never attach a real trip export to an issue.
- Contributions: read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). The CI workflow runs the same checks as `npm run check`, `npm run e2e` and `npm run size`.
- Licence: **code** under the [MIT licence](LICENSE); **artwork, visual identity, copy and documentation** under [CC BY-NC 4.0](LICENSE-ARTWORK.md). Third-party notices are in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

TRIPFIELD is an independent artwork by Luke Sciberras. It is not affiliated with, endorsed by or sponsored by Uber Technologies, Inc. or Bolt. No provider logos or assets are used. It is inspired by Ryoji Ikeda's data-driven work, *Dear Data* and night-drive instrument panels; no Ikeda assets or audio are used.
