# Security and privacy model

## What TRIPFIELD does with data

- **Trip data never leaves the device.** There is no backend, no API, no app-level analytics, no cookies, no telemetry and no third-party font or CDN request. The production Content-Security-Policy sets `default-src 'self'`, `script-src 'self' https://static.cloudflareinsights.com`, `style-src 'self'`, `font-src 'self'`, `img-src 'self' data: blob:`, `connect-src 'self'`, `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`; `_headers` adds `frame-ancestors 'none'`, `worker-src 'self'`, `nosniff`, `no-referrer`, HSTS, COOP/CORP, a tightened Permissions-Policy, immutable caching for hashed `/assets/*` and `no-store` for `/`. The document also carries `<meta name="referrer" content="no-referrer">` as a host-independent backstop.
- **Anonymous page analytics (Cloudflare Web Analytics / RUM).** The only network activity is Cloudflare's privacy-first Real User Monitoring beacon, injected into the HTML at Cloudflare's edge. It is not in the app bundle and never sees the trip file. It is cookieless, sets nothing in localStorage, sessionStorage or IndexedDB, does not fingerprint and, per Cloudflare's documentation, the RUM endpoint discards the visitor IP at the nearest data centre without storing it in its core databases or logs. Like any host, Cloudflare also processes standard request metadata (IP address, path, time, user agent) and may add edge features such as Speculation Rules prefetch hints and Network Error Logging reports at zone level. It reports page-view and performance aggregates (path, referrer, country, device/browser class, Core Web Vitals) to the same-origin `/cdn-cgi/rum` endpoint. It receives no trip export, trip data, share output or export file. The CSP permits only `https://static.cloudflareinsights.com` as an extra script source and `'self'` for that endpoint; `src/` contains no fetch/XHR/WebSocket or storage APIs. If Web Analytics is disabled in Cloudflare, no beacon is injected and the page makes zero network requests.
- **Trip data is parsed and held in JavaScript memory only** for the lifetime of the page. No localStorage, sessionStorage, IndexedDB or Cache Storage writes; no query-string trip data; no console logging of trip data. Reloading clears everything.
- **The only trip-derived outputs are opt-in:**
  1. **Share story video**: the generated 9:16 story MP4 (10, 15 or 20 s; 15 s default, timestamps zeroed) is passed to the OS Web Share API (`navigator.share`) with only the title `TRIPFIELD`; the app adds no link, text or trip data. The file is built in-tab on first use; when the browser cannot share files, the MP4 is downloaded locally. After a long render the browser may require a second tap so the share call runs inside the user gesture. Legacy `#v=1` share links still decode on boot, but the UI no longer creates them.
  2. **Save image**: a 2560-long-edge PNG in 4:5, 1:1 or 9:16 rendered in a detached canvas and downloaded via an object URL; no metadata beyond canvas pixels is added.
  3. **Save story video**: a 10, 15 or 20 s 9:16 MP4/WebM rendered in-tab (offline WebCodecs preferred, MediaRecorder fallback) and downloaded via an object URL. The MP4 creation and modification timestamps are zeroed before muxing.
  4. **HDR10 story video** (optional Dynamic range toggle): builds a 9:16 MP4 entirely in-tab from the renderer's float HDR master (Rec.2020 / PQ, 10-bit HEVC, HDR10 mastering-display and content-light metadata, AAC audio). SDR is the default. HDR10 is disabled with an inline SDR note unless the browser passes an HEVC Main10, WebGL float-target and AAC probe; an HDR failure falls back to SDR. All rendering and encoding stay on the device.
- **Parsing untrusted files** is defensive and runs in a same-origin module worker with no network: size caps (64 MB file, 24 MB CSV, 100,000 lines including CR-only, 256 columns and a 3,000,000 header-by-row cell budget rejected before parsing with a quote-aware header scan, 256-character cap on product and city text, 500 CSV entries, 48 MB inflated total, 20,000 trips after duplicate merge), header sniffing on a bounded prefix, ZIP filtering before inflation, actual-byte recheck after inflation, streaming inflate cap for share payloads, strict UTF-8 and varint validation, and error messages without stack traces or data leakage.
- **Rendering untrusted data** uses `textContent` for data-derived DOM strings; static templates use `innerHTML` only with fixed copy or interpolated numbers. Canvas text is drawn with `fillText`.
- **No secrets** are used by the app. No API keys, tokens, credentials or real trip exports belong in the repository.

## Supported versions

| Version | Supported |
|---|---|
| v2.43.x (current: v2.43.1) | Yes: latest minor only |
| v2.42.x and earlier | No: upgrade to the current release |

## Reporting a vulnerability

Please report privacy or security issues privately through **GitHub Security Advisories**: open the repository's **Security** tab and choose **Report a vulnerability**. If you cannot use GitHub, email **hello@sciberrasluke.com**. Do not open a public issue with exploit details, and never attach a real trip export, a real share link or personal data to a report.

Useful reports include CSP escapes, unintended network or storage writes, parser denial-of-service within the documented limits, cross-site scripting, export metadata leaks, and flaws in the service-worker-free offline claim. Include reproduction steps, affected version, browser and impact. This is a single-maintainer project: acknowledgement is best effort (usually within 7 days), there is no bug bounty, and fixes are released when ready.

This project welcomes good-faith security research that respects privacy and avoids degrading the live site. Do not access other people's data, run denial-of-service attacks against the host, or test Uber, Bolt or Cloudflare systems. Report findings privately and allow reasonable time for a fix before publishing.

## Out of scope and accepted trade-offs

- Legacy `#v=1` share links contain the trip payload in the URL fragment (decode-only; the UI no longer creates them). Anyone who receives such a link can read it; there is no encryption in v1.
- Live hosting is Cloudflare Workers static assets at https://tripfield.art. Host-level headers in `public/_headers` must be served as-is (`dist/_headers`). Hosts that ignore headers lose `frame-ancestors 'none'` and HSTS. Cloudflare's zone also adds its anonymous Web Analytics beacon, Speculation Rules prefetch hints and NEL/Report-To headers at the edge; those are Cloudflare features, not app code.
- Physical-device and browser-engine coverage is incomplete: the automated suite runs in headless Chromium. iOS Safari audio unlock, real share-sheet targets, file pickers, sensors and HEVC hardware paths remain manual checks.
- A repository cannot prove the host's behaviour. It can prove the app's code, built bundle, headers source and test suite. [`PRIVACY_AUDIT.md`](PRIVACY_AUDIT.md) maps each claim to evidence and describes what a visitor can verify with browser DevTools.
