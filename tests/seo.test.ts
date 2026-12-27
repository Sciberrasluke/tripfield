import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync('index.html', 'utf8');
const privacy = readFileSync('public/privacy.html', 'utf8');

function metaIn(doc: string, attr: 'name' | 'property', key: string): string | null {
  const at = doc.indexOf(`<meta ${attr}="${key}"`);
  if (at < 0) return null;
  const m = /content="([^"]+)"/.exec(doc.slice(at));
  return m?.[1] ?? null;
}

function meta(attr: 'name' | 'property', key: string): string | null {
  return metaIn(html, attr, key);
}

/** Read PNG width/height straight from the IHDR chunk (no image dependency). */
function pngInfo(path: string): { width: number; height: number } {
  const buf = readFileSync(path);
  expect(buf.subarray(0, 8).toString('hex'), `${path} is not a PNG`).toBe('89504e470d0a1a0a');
  expect(buf.subarray(12, 16).toString('ascii'), `${path} has no leading IHDR`).toBe('IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('SEO and agent discovery metadata', () => {
  it('has a descriptive title, description, canonical, robots and social cards', () => {
    const title = /<title>([^<]+)<\/title>/.exec(html)?.[1] ?? '';
    expect(title).toContain('TRIPFIELD');
    expect(title.length).toBeGreaterThan(30);
    expect(title.length).toBeLessThanOrEqual(65);
    const desc = meta('name', 'description') ?? '';
    expect(desc.length).toBeGreaterThan(110);
    expect(desc.length).toBeLessThanOrEqual(170);
    expect(html).toContain('<link rel="canonical" href="https://tripfield.art/">');
    expect(meta('name', 'robots')).toMatch(/index, follow/);
    expect(meta('name', 'author')).toBe('Luke Sciberras');
    expect(meta('property', 'og:type')).toBe('website');
    expect(meta('property', 'og:url')).toBe('https://tripfield.art/');
    expect(meta('property', 'og:title')).toContain('TRIPFIELD');
    expect(meta('property', 'og:image')).toBe('https://tripfield.art/og.png?v=2');
    expect(meta('name', 'twitter:card')).toBe('summary_large_image');
    expect(meta('name', 'twitter:image')).toBe('https://tripfield.art/og.png?v=2');
    // Root ICO fallback first, then the SVG and 32 px PNG favicons.
    expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
    expect(html).toContain('rel="icon" type="image/svg+xml" href="/favicon.svg"');
    expect(html).toContain('rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"');
    expect(html).toContain('rel="manifest" href="/site.webmanifest"');
  });

  it('embeds valid JSON-LD describing the website, creator and artwork', () => {
    const raw = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(raw).toBeTruthy();
    const data = JSON.parse(raw!) as { '@context': string; '@graph': { '@type': string; [k: string]: unknown }[] };
    expect(data['@context']).toBe('https://schema.org');
    const types = data['@graph'].map((n) => n['@type']);
    expect(types).toEqual(['WebSite', 'Person', 'WebPage', 'VisualArtwork']);
    const person = data['@graph'].find((n) => n['@type'] === 'Person');
    expect(person?.name).toBe('Luke Sciberras');
    expect(person?.sameAs).toEqual(['https://www.instagram.com/sciberrasluke/', 'https://github.com/Sciberrasluke/tripfield']);
    const art = data['@graph'].find((n) => n['@type'] === 'VisualArtwork');
    expect(art?.name).toBe('TRIPFIELD');
    expect(art?.image).toBe('https://tripfield.art/og.png?v=2');
    expect(art?.isAccessibleForFree).toBe(true);
    const page = data['@graph'].find((n) => n['@type'] === 'WebPage');
    expect(page?.url).toBe('https://tripfield.art/');
    expect(page?.primaryImageOfPage).toBe('https://tripfield.art/og.png?v=2');
    expect(page?.dateModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('serves readable content in the raw HTML before JavaScript runs', () => {
    const fallback = /<main class="seo-fallback"[\s\S]*?<\/main>/.exec(html)?.[0] ?? '';
    expect(fallback).toContain('<h1>');
    expect(fallback).toContain('What is TRIPFIELD?');
    for (const view of ['ROOTS', 'CANOPY', 'HELIOTROPE', 'BLOOMCLOCK', 'RINGS', 'FIELD LOG']) {
      expect(fallback).toContain(view);
    }
    expect(fallback).toContain('privacy.uber.com');
    expect(fallback).toContain('Not affiliated with');
    expect(fallback).toContain('Uber and Bolt');
    expect(fallback).toContain('bolt.eu/en/privacy/rider-data-export');
    const main = readFileSync('src/main.ts', 'utf8');
    expect(main).toContain('app.replaceChildren();');
    expect(existsSync('src/styles/seo.css')).toBe(true);
    const seo = readFileSync('src/styles/seo.css', 'utf8');
    expect(seo).toContain('.js .seo-fallback{display:none;}');
    expect(html.indexOf('<script src="/js-flag.js"></script>')).toBeGreaterThan(0);
    expect(html.indexOf('<script src="/js-flag.js"></script>')).toBeLessThan(html.indexOf('<script type="module"'));
    expect(existsSync('public/js-flag.js')).toBe(true);
  });

  it('keeps the js-flag fallback error handling so a failed script restores the readable fallback', () => {
    const flag = readFileSync('public/js-flag.js', 'utf8');
    expect(flag).toContain("document.documentElement.classList.add('js');");
    expect(flag).toContain("addEventListener('error'");
    expect(flag).toContain("classList.remove('js')");
    expect(flag).toContain("target.tagName === 'SCRIPT'");
  });

  it('ships robots, sitemap, llms.txt, manifest, icons and an Open Graph image', () => {
    const robots = readFileSync('public/robots.txt', 'utf8');
    expect(robots).toMatch(/User-agent: \*/);
    expect(robots).toMatch(/Allow: \//);
    expect(robots).toContain('Sitemap: https://tripfield.art/sitemap.xml');
    const sitemap = readFileSync('public/sitemap.xml', 'utf8');
    for (const loc of ['https://tripfield.art/', 'https://tripfield.art/how-it-works', 'https://tripfield.art/uber-trip-art', 'https://tripfield.art/bolt-trip-art', 'https://tripfield.art/privacy']) {
      expect(sitemap).toContain(`<loc>${loc}</loc>`);
    }
    expect(sitemap).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
    const llms = readFileSync('public/llms.txt', 'utf8');
    expect(llms).toMatch(/^# TRIPFIELD/);
    expect(llms).toContain('https://tripfield.art/');
    expect(llms).toContain('https://tripfield.art/privacy');
    for (const slug of ['how-it-works', 'uber-trip-art', 'bolt-trip-art']) expect(llms).toContain(`https://tripfield.art/${slug}`);
    for (const view of ['ROOTS', 'CANOPY', 'HELIOTROPE', 'BLOOMCLOCK', 'RINGS', 'FIELD LOG']) expect(llms).toContain(view);
    expect(llms).toContain('not affiliated with');
    expect(llms).toContain('Uber Technologies, Inc. or Bolt');
    expect(llms).toContain('trademarks of their respective owners');
    const manifest = JSON.parse(readFileSync('public/site.webmanifest', 'utf8')) as {
      name: string;
      icons: { src: string; sizes: string; type: string; purpose?: string }[];
    };
    expect(manifest.name).toBe('TRIPFIELD');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    // Installable icons must include both a 192 and a 512 px "any" PNG.
    for (const size of ['192x192', '512x512']) {
      const icon = manifest.icons.find((i) => i.sizes === size && i.type === 'image/png');
      expect(icon, `manifest ${size} icon missing`).toBeTruthy();
      expect(icon!.purpose).toBe('any');
      expect(existsSync(`public${icon!.src}`), `${icon!.src} missing`).toBe(true);
    }
    for (const f of ['og.png', 'favicon.svg', 'favicon-32.png', 'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) {
      expect(existsSync(`public/${f}`), `${f} missing`).toBe(true);
      expect(statSync(`public/${f}`).size, `${f} empty`).toBeGreaterThan(100);
    }
    expect(statSync('public/og.png').size).toBeGreaterThan(10_000);
    const keyFiles = readdirSync('public').filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
    expect(keyFiles.length).toBe(1);
    expect(readFileSync(`public/${keyFiles[0]}`, 'utf8').trim()).toBe(keyFiles[0].replace(/\.txt$/, ''));
  });

  it('serves a real 1200x630 OG PNG and versions it on both pages', () => {
    expect(pngInfo('public/og.png')).toEqual({ width: 1200, height: 630 });
    expect(meta('property', 'og:image:width')).toBe('1200');
    expect(meta('property', 'og:image:height')).toBe('630');
    expect(meta('name', 'twitter:image')).toBe('https://tripfield.art/og.png?v=2');
    // The static privacy page carries the same versioned social card.
    expect(metaIn(privacy, 'property', 'og:image')).toBe('https://tripfield.art/og.png?v=2');
    expect(metaIn(privacy, 'property', 'og:image:width')).toBe('1200');
    expect(metaIn(privacy, 'property', 'og:image:height')).toBe('630');
    expect(metaIn(privacy, 'name', 'twitter:image')).toBe('https://tripfield.art/og.png?v=2');
    expect(privacy).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
  });

  it('keeps the manifest icons real PNGs of the declared size', () => {
    expect(pngInfo('public/icon-192.png')).toEqual({ width: 192, height: 192 });
    expect(pngInfo('public/icon-512.png')).toEqual({ width: 512, height: 512 });
    expect(pngInfo('public/apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
    expect(pngInfo('public/favicon-32.png')).toEqual({ width: 32, height: 32 });
  });

  it('keeps sitemap lastmod in step with the JSON-LD dateModified', () => {
    const raw = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    const data = JSON.parse(raw) as { '@graph': { '@type': string; [k: string]: unknown }[] };
    const page = data['@graph'].find((n) => n['@type'] === 'WebPage');
    const sitemap = readFileSync('public/sitemap.xml', 'utf8');
    const lastmods = [...sitemap.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].map((m) => m[1]);
    expect(lastmods).toHaveLength(5);
    expect(new Set(lastmods).size, 'all sitemap URLs should carry the same release date').toBe(1);
    expect(page?.dateModified, 'JSON-LD dateModified should match sitemap lastmod').toBe(lastmods[0]);
    expect(Date.parse(lastmods[0])).not.toBeNaN();
  });
});
