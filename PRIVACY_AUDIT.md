# Privacy audit and verification notes

This document maps TRIPFIELD's privacy claims to code, tests and things a visitor can check without trusting the author. It also states what the repository cannot prove. Nothing here is a substitute for an independent security review, and this project has not commissioned one.

## Claims and evidence

| Claim | Where the claim is enforced | How to verify |
|---|---|---|
| Trip exports are parsed and kept in the tab, never uploaded | `src/data/index.ts`, `src/data/upload.worker.ts`, `src/data/limits.ts`; no server code exists (`wrangler.jsonc` is assets-only) | `npx vitest run tests/data.test.ts tests/data.edge.test.ts tests/csv-guard.test.ts tests/resilience.test.ts` and the browser test below |
| The app makes no network requests | No `fetch`, XHR, WebSocket, EventSource, beacon, cookies, web storage, IndexedDB, Cache Storage or service worker in `src/` | `npx vitest run tests/privacy-scan.test.ts`; `e2e/smoke.spec.ts`; `e2e/privacy.spec.ts` |
| No accounts, no sign-in, no API connection | No OAuth route, token endpoint, server function or provider SDK exists in the repository | Read `wrangler.jsonc`, `src/`, `public/_headers`, `public/privacy.html`; `npm ls --omit=dev` shows four runtime libraries plus three OFL font packages |
| Cloudflare's analytics beacon is the only extra script, and receives no trip data | `public/_headers` and `scripts/csp.mjs` allow only `https://static.cloudflareinsights.com` plus same-origin `/cdn-cgi/rum`; no analytics code exists in `src/` | `npx vitest run tests/smoke.test.ts tests/privacy-scan.test.ts`; inspect the built `dist/_headers`; `npm run verify:live` |
| Untrusted files are bounded before parsing | `src/data/limits.ts`, `src/data/unzip.ts`, `src/data/csv.ts`, `src/data/upload.worker.ts` | `npx vitest run tests/csv-guard.test.ts tests/data.edge.test.ts tests/resilience.test.ts` |
| Saved images and videos are opt-in and carry no added metadata | `src/render/exportPng.ts`, `src/render/exportVideo.ts`, `src/render/hdrMp4.ts`; MP4 timestamps are zeroed | `npx vitest run tests/video.test.ts tests/hdr.test.ts tests/export.test.ts`; `e2e/export.spec.ts`; `e2e/privacy.spec.ts` |
| The static content pages are JavaScript-free | `public/privacy.html` contains no `<script>`, inline style or event handler; the guide pages contain only a non-executing JSON-LD data block | `npx vitest run tests/privacy.test.ts tests/guides.test.ts`; open the pages with JavaScript disabled |
| Legacy share links are decode-only and unencrypted | `src/share/decode.ts`, `src/share/url.ts`; UI has no encoder | `npx vitest run tests/share.test.ts`; read `docs/adr/0003-share-fragment-format.md` |
| No credentials are shipped | No secret stores, `.env` files or key material are tracked; only synthetic fixtures are present | `git ls-files`; repository secret scanning; `npx vitest run tests/privacy-scan.test.ts` |

## Browser test

The most direct evidence is a real browser run that records every request and storage location while an export is loaded, sound is switched on, a view is changed and a still image is saved:

```bash
npm install
npx playwright install chromium
npx playwright test e2e/privacy.spec.ts
```

The test in [`e2e/privacy.spec.ts`](e2e/privacy.spec.ts) fails if any request leaves the local preview origin, if a WebSocket opens, if cookies, localStorage, sessionStorage, IndexedDB, Cache Storage or a service worker registration appear, or if a page or console error occurs. [`e2e/smoke.spec.ts`](e2e/smoke.spec.ts) separately asserts zero requests after initial load and an empty storage state.

Run the full gates with:

```bash
npm run check       # tsc --noEmit, unit tests, production build
npm run e2e         # serial Playwright suite against a fresh build
npm run size        # gzipped entry and lazy chunk report
npm run verify:live # live headers, CSP, no Set-Cookie on tripfield.art
```

## Manual verification in DevTools

1. Open <https://tripfield.art> in Chrome, Edge or Firefox. Open DevTools and select **Network**. Clear the log.
2. Load a synthetic fixture or the random sample. The requests that follow should all be same-origin chunk, font, icon and stylesheet files. No request should carry a trip field. The Cloudflare Web Analytics beacon appears on the hosted site (served from `static.cloudflareinsights.com`) and posts only to `/cdn-cgi/rum`.
3. Open **Application > Storage**. Cookies, Local Storage, Session Storage, IndexedDB and Cache Storage should all be empty for the origin. A service worker should not be registered.
4. Reload the page. The artwork is gone because the trips only ever existed in JavaScript memory.
5. Open `/privacy`, `/how-it-works`, `/uber-trip-art` and `/bolt-trip-art` with JavaScript disabled. Each page should render completely with the same text and links.
6. Run `curl -sI https://tripfield.art/ | grep -iE 'content-security-policy|referrer-policy|x-content-type-options|set-cookie'` (or `npm run verify:live`). Expect a strict CSP, `referrer-policy: no-referrer`, `x-content-type-options: nosniff`, and no `Set-Cookie` header.

## What this repository cannot prove

- **Host behaviour.** Cloudflare processes ordinary request metadata (IP address, path, time, user agent) to serve the site and may enable edge features. The app cannot inspect or control what the host logs. The CSP limits what the page can load; it does not audit Cloudflare. See [`SECURITY.md`](SECURITY.md) and [`public/privacy.html`](public/privacy.html).
- **The analytics beacon.** Cloudflare Web Analytics is a third-party script injected at the edge when enabled. It is cookieless and receives no trip data, but it necessarily receives the visitor's IP address and request metadata when it loads. Cloudflare states that the RUM endpoint discards the IP at the nearest data centre and does not store it in its core databases or logs; that statement is Cloudflare's, not something this repository can verify.
- **Unmodified delivery.** A snapshot of the source does not prove that the live host serves that exact commit. Pin the release tag, compare the tag or commit in the build output, inspect `dist/_headers`, and run `npm run verify:live`. You can also run the app locally from a checkout and compare.
- **Physical-device behaviour.** Audio unlock, haptics, share-sheet targets, file pickers, sensors and HEVC hardware paths are not exercised by headless Chromium. They remain manual checks.
- **Independence.** There has been no third-party security audit, penetration test or bug bounty. This is a single-maintainer artwork. Treat the tests as evidence of specific claims and review anything that matters to you.
- **Outputs you choose to share.** Saving a PNG or MP4, or sending a file through the OS share sheet, takes data out of the tab by your action. Legacy `#v=1` links are unencrypted and readable by anyone who has the link.
- **External links.** Links to Uber, Bolt or other sites leave TRIPFIELD and are governed by their own privacy policies.

## Reporting

Please report suspected privacy or security issues privately. See [`SECURITY.md`](SECURITY.md) for the GitHub Security Advisory channel, scope, safe harbour and what to expect. Never attach a real trip export or a real share link to a public issue.
