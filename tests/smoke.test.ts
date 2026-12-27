import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('M0 scaffold', () => {
  it('index.html has the app root, the entry script and no inline script', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('<div id="app">');
    expect(html).toContain('<script type="module" src="/src/main.ts"></script>');
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"');
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg">');
    // One tiny blocking head flag, one executable module script, one non-executing JSON-LD block.
    expect(html.match(/<script type="module"/g)?.length).toBe(1);
    expect(html.match(/<script src="\/js-flag\.js"><\/script>/g)?.length).toBe(1);
    expect(html.match(/<script\b/g)?.length).toBe(3);
  });

  it('package.json exposes the gate scripts', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.check).toBe('npm run test && npm run build');
    expect(pkg.scripts.build).toBe('tsc --noEmit && vite build && node scripts/csp.mjs');
    expect(pkg.scripts.e2e).toBe('npm run build && playwright test');
    expect(pkg.scripts.size).toBe('node scripts/size.mjs');
  });

  it('public/_headers carries the CSP and the security headers', () => {
    const headers = readFileSync('public/_headers', 'utf8');
    expect(headers).toContain("Content-Security-Policy: default-src 'self';");
    expect(headers).toContain("script-src 'self' https://static.cloudflareinsights.com");
    expect(headers).toContain("connect-src 'self'");
    expect(headers).not.toContain("connect-src 'none'");
    expect(headers).toContain('frame-ancestors \'none\'');
    expect(headers).toContain('X-Content-Type-Options: nosniff');
    expect(headers).toContain('Referrer-Policy: no-referrer');
    expect(headers).toContain('Permissions-Policy: geolocation=(), microphone=(), camera=()');
    expect(headers).not.toContain('import ');
  });

  it('wrangler.jsonc deploys ./dist under the project name', () => {
    const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8')) as { name: string; assets: { directory: string; html_handling?: string } };
    expect(config.name).toBe('tripfield');
    expect(config.assets.directory).toBe('./dist');
    // Exact .html paths are required for search-engine verification files; _redirects maps / to index.html.
    expect(config.assets.html_handling).toBe('none');
    const redirects = readFileSync('public/_redirects', 'utf8');
    expect(redirects).toContain('/ /index.html 200');
    expect(redirects).toContain('/privacy /privacy.html 200');
    expect(redirects).toContain('/privacy/ /privacy.html 200');
    for (const slug of ['uber-trip-art', 'bolt-trip-art', 'how-it-works']) {
      expect(redirects).toContain(`/${slug} /${slug}.html 200`);
      expect(redirects).toContain(`/${slug}/ /${slug}.html 200`);
    }
  });

  it('keeps docs/reference-fixtures byte-identical to tests/fixtures', () => {
    for (const f of ['sample-uber.zip', 'sample.csv', 'expected.json']) {
      const ref = readFileSync(`docs/reference-fixtures/${f}`);
      const testFile = readFileSync(`tests/fixtures/${f}`);
      expect(ref.equals(testFile), `${f} drifted from docs/reference-fixtures`).toBe(true);
    }
  });

  it('keeps the CSP meta generator aligned with the header policy (minus frame-ancestors)', () => {
    const headers = readFileSync('public/_headers', 'utf8');
    const csp = readFileSync('scripts/csp.mjs', 'utf8');
    for (const directive of ["default-src 'self'", "script-src 'self' https://static.cloudflareinsights.com", "connect-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'none'", "object-src 'none'"]) {
      expect(headers, `header missing ${directive}`).toContain(directive);
      expect(csp, `csp.mjs missing ${directive}`).toContain(directive);
    }
    expect(headers).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("frame-ancestors 'none'");
  });

});
