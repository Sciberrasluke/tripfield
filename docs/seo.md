# SEO and AI discoverability

What TRIPFIELD ships for search engines and AI agents, what it does honestly, and what still needs the site owner.

## Status (27 December 2026)

Current release: **v2.45.0** (28 December 2026), with three static guide pages (`/how-it-works`, `/uber-trip-art`, `/bolt-trip-art`), the ICO link, 192 px manifest icon, and `dateModified` / sitemap `lastmod` 2026-12-28. Re-check the live head after the next deploy.

- Google Search Console: **done by the owner on 22 December 2026** — verification (the `google4310d5a5985276df.html` file and/or DNS through Cloudflare), `https://tripfield.art/sitemap.xml` submitted and indexing requested for `https://tripfield.art/`. Check Pages and URL Inspection 3 to 5 days later.
- Bing Webmaster Tools: **outstanding** — needs the owner's signed-in account to add `tripfield.art`, submit the sitemap and confirm the IndexNow submission was accepted.
- IndexNow submission for `https://tripfield.art/` accepted (HTTP 202).
- Brave Search URL submission confirmed successful (changes can take up to 3 days).
- AI crawler user-agent checks: Googlebot, Bingbot, OAI-SearchBot, Claude-SearchBot, PerplexityBot and GPTBot all returned HTTP 200 (checked 21 December 2026, v2.40.0).
- Schema.org validator: the last run was 21 December 2026 against v2.40.0 and reported 0 errors. Treat that as stale for the current head: re-run the validator on the live URL after the next deploy, because the JSON-LD and head have changed since (Bolt/ride wording, `primaryImageOfPage`, `dateModified` 2026-12-26, extra icon links, 192 px manifest icon).
- Static content pages live at `https://tripfield.art/privacy`, `/how-it-works`, `/uber-trip-art` and `/bolt-trip-art`, all included in `sitemap.xml` and `llms.txt`.
- Not yet confirmed: actual index coverage in Google and Bing (dashboard-only), and Bing verification/sitemap submission.

## What is live

- **Head metadata**: descriptive title, meta description, canonical `https://tripfield.art/`, author, robots (`index, follow`), Open Graph and Twitter card tags, `og:image` (real 1200x630 `public/og.png`, versioned `?v=2` on both the home page and `/privacy` to break social crawler caches), a root `favicon.ico` link (`sizes="any"`) plus the SVG and 32 px PNG favicons, apple touch icon and web manifest (192x192 and 512x512 `purpose:"any"` PNGs).
- **JSON-LD dates**: `WebPage.dateModified` is the last shipped release date (2026-12-28 for v2.45.0) and matches the `lastmod` of every sitemap URL; `tests/seo.test.ts` fails if they drift apart.
- **Structured data**: one JSON-LD `@graph` in `index.html` with `WebSite`, `Person` (Luke Sciberras), `WebPage` and `VisualArtwork`. No `FAQPage` or `HowTo` (Google retired those rich results); no fake ratings, reviews or sameAs links.
- **Raw HTML content**: a semantic `<main class="seo-fallback">` inside `#app` gives crawlers and no-JS visitors a clear description of TRIPFIELD, its six views, how to use it, privacy and attribution. `src/main.ts` clears it before mounting the interactive app. It is real fallback content, not hidden text.
- **Discovery files**: `robots.txt` (wildcard allow + sitemap), `sitemap.xml` (five URLs: `https://tripfield.art/`, `/how-it-works`, `/uber-trip-art`, `/bolt-trip-art` and `/privacy`, carrying the same `lastmod`), `llms.txt` (plain-language project map and key facts), `site.webmanifest` (192 and 512 px icons), the IndexNow key file in `public/`.
- **CSP**: unchanged. JSON-LD is a non-executing data block and was checked in Chromium: no CSP violation. The fallback uses the existing self-hosted CSS only.

## What each thing does, honestly

- Google Search renders JavaScript and uses normal SEO signals. `llms.txt` is not used by Google and is not a ranking lever; it is provided for non-Google agents and curious readers.
- `robots.txt` currently allows all crawlers, including `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`, `Googlebot`, and training crawlers. No Content-Signal policy is set in the repo; Cloudflare may present its own default robots policy at the edge. Check the live response after deploy.
- Structured data helps machines parse the page but does not guarantee rich results or citations.
- IndexNow notifies Bing, Yandex, Seznam and Naver (not Google) after deploy.
- Indexing still needs the owner to verify the domain in Bing Webmaster Tools and submit the sitemap there (Google verification, sitemap submission and the indexing request were done on 22 December 2026; coverage itself still takes time). Search engines also weigh mentions and links from other sites, which no metadata change can replace.

## Post-deploy checklist for Luke

1. Google Search Console: verification and sitemap submission are already done (22 December 2026). On later deploys, just confirm the sitemap is still "Success" and use URL Inspection on `https://tripfield.art/` if the head changed.
2. Bing Webmaster Tools: add `tripfield.art` (import from Google Search Console if offered), submit `https://tripfield.art/sitemap.xml`, and confirm the IndexNow submission was accepted. This is the open item.
3. Confirm `https://tripfield.art/robots.txt` serves this repo's version with the sitemap line, and `https://tripfield.art/llms.txt`, `/sitemap.xml`, `/og.png` return 200.
4. Share the work on real surfaces: portfolio, Instagram/YouTube/LinkedIn, film and generative-art communities, directories and any press or newsletter. Mention the exact name TRIPFIELD and tripfield.art so entity mentions match.
5. Recheck monthly: Google Search Console indexed pages and queries, Bing index, and searches for `TRIPFIELD generative artwork` and `tripfield.art`.

## Maintenance

- On each public release, bump `lastmod` on every URL in `public/sitemap.xml` and `dateModified` in the JSON-LD inside `index.html` (use the release date). `tests/seo.test.ts` asserts the sitemap dates and `dateModified` agree, so a one-sided bump fails.
- If the title, description, views, creator or privacy model change, update both `index.html` and `public/llms.txt`.
- Release checklist: bump version, sitemap `lastmod`, JSON-LD `dateModified`; add any new icon to `public/site.webmanifest`; bump the `?v=` query on `og.png` links in `index.html` and `public/privacy.html` only when the image changes; then deploy and re-run the Schema.org validator on the live URL.
- `tests/seo.test.ts` checks metadata, JSON-LD (including `primaryImageOfPage` and the date), raw fallback, `/js-flag.js` fallback error handling, discovery files, sitemap freshness, manifest icon sizes (192/512 real PNGs), the ICO link, the privacy page's versioned social card and the real 1200x630 OG PNG dimensions.
