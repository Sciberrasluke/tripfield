#!/usr/bin/env node
// Verify the live site without changing it. Run with: npm run verify:live
const SITE = process.env.TRIPFIELD_URL || 'https://tripfield.art';
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok, detail }); }

async function main() {
  const page = await fetch(SITE, { redirect: 'follow', headers: { 'user-agent': 'tripfield-verify-live/1.0' } });
  const html = await page.text();
  const h = page.headers;
  const csp = h.get('content-security-policy') || '';
  check('home responds 200', page.status === 200, `HTTP ${page.status}`);
  check('home sends a CSP header', /default-src 'self'/.test(csp), csp.slice(0, 120));
  check('CSP keeps connect-src self', /connect-src 'self'/.test(csp));
  check('CSP allows only the Cloudflare beacon as third-party script', /script-src 'self' https:\/\/static\.cloudflareinsights\.com/.test(csp));
  check('CSP blocks frames and objects', /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp));
  check('home has no Set-Cookie', !h.get('set-cookie'));
  check('home sets no-referrer', (h.get('referrer-policy') || '').toLowerCase() === 'no-referrer');
  check('home sets nosniff', (h.get('x-content-type-options') || '').toLowerCase() === 'nosniff');
  check('home returns HTML', (h.get('content-type') || '').includes('text/html'));
  const metaCsp = /http-equiv=["']Content-Security-Policy["']/i.test(html);
  check('HTML carries the meta CSP backstop', metaCsp);
  const title = /<title>([^<]+)<\/title>/i.exec(html)?.[1] || '';
  check('home title is TRIPFIELD', /TRIPFIELD/.test(title), title);
  const externalScripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)/gi)].map((m) => m[1]);
  check('no app script from another origin', externalScripts.every((src) => src.startsWith('/') || src.startsWith(SITE)), externalScripts.join(', '));
  check('home mentions the privacy link', /href=["']\/privacy["']/.test(html));

  const priv = await fetch(`${SITE}/privacy`, { redirect: 'follow', headers: { 'user-agent': 'tripfield-verify-live/1.0' } });
  const privHtml = await priv.text();
  check('/privacy responds 200', priv.status === 200, `HTTP ${priv.status}`);
  check('/privacy has no scripts', !/<script\b/i.test(privHtml));
  check('/privacy has no Set-Cookie', !priv.headers.get('set-cookie'));

  const guideRoutes = ['/how-it-works', '/uber-trip-art', '/bolt-trip-art'];
  for (const route of guideRoutes) {
    const res = await fetch(`${SITE}${route}`, { redirect: 'follow', headers: { 'user-agent': 'tripfield-verify-live/1.0' } });
    const guideHtml = await res.text();
    check(`${route} responds 200`, res.status === 200, `HTTP ${res.status}`);
    check(`${route} has no executable scripts`, !/<script(?![^>]*type=["']application\/ld\+json["'])/i.test(guideHtml));
    check(`${route} has canonical metadata`, guideHtml.includes(`<link rel="canonical" href="${SITE}${route}">`));
    check(`${route} has title, description and h1`, /<title>[^<]*TRIPFIELD<\/title>/i.test(guideHtml) && /<meta name="description" content="[^"]+"/i.test(guideHtml) && /<h1[\s>]/i.test(guideHtml));
    check(`${route} links to the app`, /<a[^>]*href=["']\/["']/.test(guideHtml));
    check(`${route} has no Set-Cookie`, !res.headers.get('set-cookie'));
  }

  const sitemap = await fetch(`${SITE}/sitemap.xml`, { headers: { 'user-agent': 'tripfield-verify-live/1.0' } });
  const sitemapXml = await sitemap.text();
  check('/sitemap.xml responds 200', sitemap.status === 200, `HTTP ${sitemap.status}`);
  check('/sitemap.xml lists the guide pages', guideRoutes.every((route) => sitemapXml.includes(`<loc>${SITE}${route}</loc>`)));
  const llms = await fetch(`${SITE}/llms.txt`, { headers: { 'user-agent': 'tripfield-verify-live/1.0' } });
  const llmsText = await llms.text();
  check('/llms.txt responds 200', llms.status === 200, `HTTP ${llms.status}`);
  check('/llms.txt lists the guide pages', guideRoutes.every((route) => llmsText.includes(`${SITE}${route}`)));

  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail && !c.ok ? `  [${c.detail}]` : ''}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed for ${SITE}`);
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error.message); process.exit(1); });
