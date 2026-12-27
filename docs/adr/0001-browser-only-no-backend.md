# ADR 0001 — Browser-only, no backend, strict CSP

**Status:** accepted (M0, reaffirmed M4.1–M7); amended 2026-12-19 for anonymous Cloudflare Web Analytics (see bottom)

## Context
The artwork handles some of the most sensitive personal data a person owns: where they went, when, and what they paid. A backend, analytics or CDN would create a duty of care and a breach surface that the artwork does not need. The owner's brief was explicit: no data kept or retrieved, privacy structural, runs locally.

## Decision
- All parsing, rendering, sound and export happen in the visitor's tab. The build is static files (`dist/`), deployable to any static host.
- The production CSP is assembled at build time (`scripts/csp.mjs`): `default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'` (`frame-ancestors 'none'` lives in `_headers` because `<meta>` ignores it; `_headers` + `public/_headers` carry the full set). The extra script source and `connect-src 'self'` serve only Cloudflare's edge-injected Web Analytics beacon (see amendment).
- No `fetch`/XHR/WebSocket, no cookies, localStorage, sessionStorage or IndexedDB of trip data. The only trip-derived outputs are opt-in downloads (4:5 / 1:1 / 9:16 PNG; 10/15/20 s 9:16 MP4/WebM) and the story MP4 passed to the OS Web Share API by **Share story video**; legacy `#v=1` share fragments still decode on boot but are no longer created.
- Fonts are bundled via Fontsource; no Google Fonts/CDN; no audio/image assets (sound and marks are generated).

## Consequences
- Works offline once loaded; no account, no server cost.
- Legacy share fragments are decode-only (ADR 0003); native file share and image/video downloads are the current outputs.
- Any future feature needing a server or telemetry requires a new ADR and explicit user consent — not a quiet dependency.
- With Cloudflare RUM disabled, zero-network is enforced by the smoke e2e test (no app requests after load) and the CSP; the only allowed edge request is Cloudflare's same-origin `/cdn-cgi/rum` beacon.

## Amendment (2026-12-19) — anonymous page analytics

At the owner's request, the live site uses **Cloudflare Web Analytics** for cookieless audience insight (visits, paths, referrers, countries, devices, Core Web Vitals; no cross-site tracking, no trip data). On Cloudflare's free plan the RUM beacon is injected at the edge; it is not in the app bundle and receives no trip data. The CSP allows `script-src 'self' https://static.cloudflareinsights.com` and `connect-src 'self'` for the same-origin `/cdn-cgi/rum` endpoint. The beacon sets no cookies/browser storage, does not fingerprint and, per Cloudflare, discards the visitor IP for RUM; Cloudflare still processes standard request metadata (IP, path, time) like any host and may add zone-level edge features (Speculation Rules, NEL). `src/` still contains no fetch/XHR/WebSocket/storage APIs; with RUM disabled in Cloudflare the original zero-network guarantee holds unchanged.
