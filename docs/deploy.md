# TRIPFIELD — deploying online (free, low-traffic)

**Live site:** **https://tripfield.art** (Worker `tripfield`, Cloudflare Workers static assets, free plan). **Short answer:** the site is plain static files (`dist/` after `npm run build`). Host it on **Cloudflare Workers static assets, free plan — $0**, HTTPS included, no server, no database, no credit card, and static-file requests are free and unlimited.

- First publish (no account needed): **Cloudflare Drop** — drag the `dist` folder or a zip of it at <https://www.cloudflare.com/drop/>, get a live `https://….workers.dev` URL, then **claim it within 60 minutes** to keep it.
- Ongoing deploys: `npx wrangler deploy` (config is checked in as `wrangler.jsonc`).
- Custom domain: **tripfield.art**, attached to the Worker in the same Cloudflare account.

This is the deployment runbook; §3–§5 are first-publish instructions kept for reference, and §4 is the ongoing deploy path.

## 1. What the project needs from a host

| Need | Value |
|---|---|
| Files | `dist/` — `index.html`, hashed `assets/*.js`, `*.css`, `*.woff2`, and `_headers` |
| Runtime | NONE (no server code, no environment variables, no secrets, no database) |
| Headers | `_headers` is read by Cloudflare Workers static assets (and Pages/Netlify); the CSP is *also* baked into `dist/index.html` as a `<meta>` by `scripts/csp.mjs`, so hosts that ignore `_headers` still get the CSP |
| HTTPS | Required — the phone tilt sensor (DeviceOrientation) needs a secure context; `*.workers.dev` and custom domains are HTTPS automatically |
| Domain | `.workers.dev` subdomain is free; custom domain optional |

Because the build runs on your machine, the host never runs `npm install`. No build minutes, no Node version to configure.

## 2. Build and check locally

```bash
cd ~/Projects/tripfield
npm run check          # types + unit tests + build
npm run build          # tsc --noEmit && vite build && node scripts/csp.mjs
npm run preview        # optional: serves dist/ at http://127.0.0.1:4173
ls dist                # must show index.html, assets/, _headers
grep -c "Content-Security-Policy" dist/index.html   # must print 1
```

If `dist/_headers` is missing, `public/_headers` was not copied — check that `public/_headers` exists and `vite build` ran.

## 3. First publish — Cloudflare Drop (no account, no CLI)

1. Open <https://www.cloudflare.com/drop/> on the computer (latest Chrome/Edge/Safari).
2. Drag **the `dist` folder itself** (or a `.zip` of `dist`'s contents) onto the drop area.
   - Not the project folder. `index.html` must be at the root of what you drop.
3. It returns a live URL on `workers.dev` (may take a moment; if a 404 appears, wait and refresh).
4. **Immediately claim the deployment** using the claim URL the page shows — you must claim **within 60 minutes** or the temporary preview is lost. Create/sign in to a free Cloudflare account when prompted.
   - Treat the claim URL like a password: it is a bearer credential. Don't paste it into chats, issues or screenshots.
5. After claiming, the site stays at its `https://<name>.<subdomain>.workers.dev` URL.

Limits of this route: it is a temporary preview account until claimed; no custom domain before claiming; and the URL name is generated. If you want a particular name, use the CLI route in §4 instead.

## 4. Ongoing deploys — CLI (`wrangler`)

The repo carries `wrangler.jsonc`:

```jsonc
{
  "name": "tripfield",
  "compatibility_date": "2026-12-18",
  "assets": { "directory": "./dist", "html_handling": "none" }
}
```

Once you have a free Cloudflare account:

```bash
npx wrangler login                 # opens a browser; one-time OAuth
npm run build
npx wrangler deploy                # uploads dist/ -> https://tripfield.<your-subdomain>.workers.dev
```

- The first deploy asks you to register a **workers.dev subdomain** (choose one; it is part of every URL you deploy).
- If the name `tripfield` is already taken by another Cloudflare user, change `name` in `wrangler.jsonc` to something unique (e.g. `tripfield-art`).
- **No login yet?** Wrangler (4.102.0+) can deploy into a temporary account and print a claim URL:

```bash
npm exec --yes wrangler@latest -- deploy ./dist --name tripfield --temporary --compatibility-date 2026-12-18
```

  Same rule: the printed claim URL is a secret and expires in 60 minutes. `--temporary` is refused when you are already logged in — use plain `npx wrangler deploy` then.
- After the first deploy you can add a one-line script if you like: `"deploy": "npm run build && npx wrangler deploy"`.

## 5. Custom domain (optional)

Only if you want a memorable URL and expect to share it widely.

1. Buy a domain (~$10–15/yr for a `.com`; Cloudflare Registrar sells at cost) or use one you already own.
2. Put the domain on Cloudflare (free plan): add the site in the Cloudflare dashboard and change the registrar's nameservers to the two Cloudflare nameservers it gives you.
3. In the Cloudflare dashboard → **Workers & Pages → tripfield → Settings → Domains & Routes → Add → Custom domain**, enter the domain (e.g. `tripfield.art`). TLS is issued automatically.
4. Verify loads over `https://` — the whole site stays free; there is no bandwidth meter for static asset requests.

If you skip this, share the `.workers.dev` URL — it is HTTPS and works for the tilt sensors.

## 6. Verify the deploy (do this every time)

```bash
curl -sI https://tripfield.<your-subdomain>.workers.dev/ | grep -iE 'HTTP/|content-security-policy|referrer-policy|x-content-type-options|permissions-policy'
```

Expected: `HTTP/2 200`, `content-security-policy: … script-src 'self' https://static.cloudflareinsights.com … connect-src 'self' …`, `referrer-policy: no-referrer`, `x-content-type-options: nosniff`. If `_headers` is not applied by a given host, the CSP `<meta>` from `dist/index.html` still applies — check the page's console shows no CSP errors.

Then on a phone: open the URL → upload `docs/reference-fixtures/sample-uber.zip` → the piece appears. On the phone, do the field-response hardware checks (M7.3a): touch, pinch, optional tilt allow/deny, recenter, landscape.

## 7. Alternatives, and Glitch

| Host | Free? | Notes |
|---|---|---|
| **Cloudflare Drop + claim** (recommended) | $0 | No account to start; drop `dist`; claim within 60 min. |
| **Cloudflare Workers static assets** (`wrangler deploy`) | $0 | The official route for new static sites. Free plan: static asset requests free & unlimited; 20,000 files per version; 25 MiB per file; Workers Free 100,000 requests/day and 100 Workers (not hit by low traffic). `_headers` supported. |
| Cloudflare Pages (Direct Upload in dashboard) | $0 | Older product; still works: Workers & Pages → Create → Pages → Upload assets. Free: 500 builds/month, 20k files; drag-and-drop limited to 1,000 files. Direct Upload projects cannot be switched to Git integration later. Cloudflare's docs now steer new static sites to Workers static assets. |
| GitHub Pages | $0 (public repos) | 1 GB site, 100 GB/month soft bandwidth, 10 builds/hour; no custom response headers (the `<meta>` CSP still applies). Fine if the code is public on GitHub anyway. |
| Netlify Drop | free tier | Drag-and-drop works and `_headers` is supported; its free-tier credits changed recently — check current terms before relying on it. |
| Vercel Hobby | free for personal projects | Works for static output; check its terms if the piece is ever commercial. |
| **Glitch** | — | **Gone as a host.** Project hosting was ended on 8 July 2025 and the team signed off on 23 July 2025; only project downloads/redirects remained until early 2026. Not an option. |

Fresh-deploy details for Cloudflare that we rely on: no functions, no Workers code → **no dynamic requests are billed**; a static-assets-only Worker invokes no JavaScript. Cloudflare still logs the request metadata any web host sees (IP, path, time); the app bundle makes no requests after load, and legacy `#v=1` fragment payloads are client-side only and never sent to the server. Cloudflare's edge may add the anonymous Web Analytics beacon when RUM is enabled (below), plus zone-level `Speculation-Rules` prefetch hints and `NEL`/`Report-To` headers; none are used by app code.

### Anonymous analytics (Cloudflare Web Analytics)

Free Cloudflare zones get Web Analytics/RUM switched on by default. Because `tripfield.art` is proxied, Cloudflare injects `https://static.cloudflareinsights.com/beacon.min.js/...` before `</body>`; the site CSP allows that script and the same-origin `POST /cdn-cgi/rum` endpoint (`connect-src 'self'`). Nothing in `src/` sends analytics.

- **Where to read it:** dashboard → zone `tripfield.art` → **Analytics & Logs → Web Analytics** (or the **Web Analytics** page in this Cloudflare account). Free plan: page views, visits, top paths, referrers, countries, browsers/OS/devices and Core Web Vitals; six months of history.
- **What it is:** cookieless, no localStorage/sessionStorage/IndexedDB, no fingerprinting; per Cloudflare the RUM endpoint discards the visitor IP at the nearest data centre without storing it in its core databases or logs (Cloudflare still processes standard request metadata like IP/path/time for the zone). It never receives the Uber file, parsed trips, share output or exports.
- **If it is off:** `src/` already makes zero network requests; disabling Web Analytics/RUM in Cloudflare removes the beacon injection too, restoring the zero-network model.
- **Regions:** the free default can exclude EEA/UK/CH visitors; choose the global **Enable** option (rather than the EU-excluding one) if you want those visits counted. Ad blockers may also stop the beacon, so totals are a lower bound.
- **Caching and injection (observed live, 27 December 2026):** the HTML response keeps its `ETag` (`ETag: "…"`, HTTP 200) and Cloudflare serves it with `CF-Cache-Status: HIT`; edge auto-injection does not strip the ETag. The beacon is only injected for browser-like user agents, so a plain `curl` of the HTML usually shows the unmodified page (no beacon tag) while a real browser gets it. The app still sends `Cache-Control: no-store` on `/` (`public/_headers`): that keeps navigations revalidating so a deploy never leaves a browser on HTML that references the previous hashed assets, and it stays correct regardless of the edge cache. Do not change it to `public, no-transform`, which would prevent injection entirely.

To re-enable after disabling: **Web Analytics → Add a site → tripfield.art → Done** (select the hostname from the dropdown). The dashboard's zone path is **Analytics & Logs → Web Analytics → tripfield.art → Manage site**, where the automatic setup can be set to global **Enable**, **Enable, excluding visitor data in the EU**, **Enable with JS Snippet installation** or **Disable**.

## 8. Costs

| Item | Cost |
|---|---|
| Cloudflare account, Workers Free plan, static hosting, TLS, requests | **$0**; no credit card required |
| Outbound bandwidth | No charge (static asset requests free & unlimited) |
| Custom domain (optional) | ~$10–15/year (at-cost if bought through Cloudflare Registrar) |

## 9. Troubleshooting

| Symptom | Fix |
|---|---|
| Site shows 404 / directory listing after Drop | You uploaded the project folder or the `dist` folder as a nested entry. `index.html` must sit at the root of what you drop. Re-drop it. |
| `_headers` seems ignored (no CSP header in curl) | Confirm `dist/_headers` exists and was uploaded; some hosts (GitHub Pages) don't support it — the `<meta>` CSP still applies. |
| Tilt says "unavailable" | Must be top-level `https://`, not an HTTP LAN address, not an embedded iframe. Open the deployed URL directly. |
| `wrangler deploy` says the name is taken | Change `"name"` in `wrangler.jsonc` to something unique. |
| Deploy worked but phone shows old site | Cloudflare caches briefly; hard-refresh or wait a minute. |
| Lost the claim URL | After 60 minutes a temporary deployment cannot be claimed — publish again (Drop or CLI). |

## Sources

- Cloudflare Drop — <https://www.cloudflare.com/drop/> ("no account required to start"; claim within 60 minutes).
- Claim deployments (temporary accounts) — <https://developers.cloudflare.com/workers/platform/claim-deployments/> (`wrangler deploy --temporary`, claim URL is a bearer credential, 60-minute window).
- Workers static assets: headers — <https://developers.cloudflare.com/workers/static-assets/headers/> (`_headers` in the static asset directory).
- Workers limits — <https://developers.cloudflare.com/workers/platform/limits/> (20,000 files/version, 25 MiB, Workers Free 100,000 requests/day).
- Workers & Pages pricing — <https://developers.cloudflare.com/pages/functions/pricing/> ("static asset requests are free and unlimited").
- Pages Direct Upload — <https://developers.cloudflare.com/pages/get-started/direct-upload/> (limits, cannot switch to Git integration later).
- Pages custom domains — <https://developers.cloudflare.com/pages/configuration/custom-domains/>.
- GitHub Pages limits — <https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits>.
- Glitch farewell — <https://blog.glitch.com/post/goodbye-glitch> (23 July 2025) and Glitch's May 2025 announcement.
