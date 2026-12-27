import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SITE = 'https://tripfield.art';

type Guide = {
  slug: string;
  title: string;
  description: string;
  h1: string;
  images: { src: string; width: number; height: number }[];
  bodyIds: string[];
};

const guides: Guide[] = [
  {
    slug: 'uber-trip-art',
    title: 'Turn your Uber trip history into art | TRIPFIELD',
    description: 'Turn an Uber trip export into a free, private generative artwork. Six procedural views, procedural sound, and no upload: your file stays in your browser.',
    h1: 'Turn your Uber trip history into art.',
    images: [{ src: '/guides/uber-trip-art.webp', width: 1200, height: 675 }],
    bodyIds: ['what', 'export', 'reads', 'privacy', 'questions', 'next'],
  },
  {
    slug: 'bolt-trip-art',
    title: 'Turn your Bolt ride history into art | TRIPFIELD',
    description: 'Turn a Bolt rider data export into a free, private generative artwork. Six procedural views, procedural sound, and no upload: your file stays in your browser.',
    h1: 'Turn your Bolt ride history into art.',
    images: [{ src: '/guides/bolt-trip-art.webp', width: 1200, height: 675 }],
    bodyIds: ['what', 'export', 'reads', 'privacy', 'questions', 'next'],
  },
  {
    slug: 'how-it-works',
    title: 'How TRIPFIELD turns ride data into art | TRIPFIELD',
    description: 'How TRIPFIELD turns an Uber or Bolt trip export into a six-view, audio-reactive floral sci-fi artwork that runs entirely in your browser.',
    h1: 'How a ride export becomes a field.',
    images: [
      { src: '/guides/how-it-works.webp', width: 1200, height: 675 },
      { src: '/guides/six-views.webp', width: 1400, height: 1320 },
      { src: '/guides/data-flow.png', width: 1200, height: 450 },
    ],
    bodyIds: ['short', 'views', 'programme', 'browser', 'source', 'make'],
  },
];

const html = (slug: string) => readFileSync(`public/${slug}.html`, 'utf8');
const meta = (page: string, key: string, value: string) =>
  new RegExp(`<meta ${key}="${value}" content="([^"]*)"`).exec(page)?.[1] ?? '';
const expectedLastmod = '2026-12-28';

function pngSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

describe('static guide pages', () => {
  for (const guide of guides) {
    describe(`/${guide.slug}`, () => {
      const page = html(guide.slug);
      const url = `${SITE}/${guide.slug}`;

      it('has a complete, self-consistent head and social metadata', () => {
        expect(page).toContain(`<title>${guide.title}</title>`);
        expect(guide.title.length).toBeLessThanOrEqual(60);
        expect(meta(page, 'name', 'description')).toBe(guide.description);
        expect(guide.description.length).toBeGreaterThanOrEqual(110);
        expect(guide.description.length).toBeLessThanOrEqual(165);
        expect(page).toContain(`<link rel="canonical" href="${url}">`);
        expect(page).toContain('<meta name="robots" content="index, follow, max-image-preview:large">');
        expect(page).toContain('<meta name="author" content="Luke Sciberras">');
        expect(meta(page, 'property', 'og:type')).toBe('website');
        expect(meta(page, 'property', 'og:url')).toBe(url);
        expect(meta(page, 'property', 'og:title')).toBe(guide.title);
        expect(meta(page, 'property', 'og:description')).toBe(guide.description);
        expect(meta(page, 'property', 'og:image')).toBe('https://tripfield.art/og.png?v=2');
        expect(meta(page, 'property', 'og:image:width')).toBe('1200');
        expect(meta(page, 'property', 'og:image:height')).toBe('630');
        expect(meta(page, 'name', 'twitter:card')).toBe('summary_large_image');
        expect(meta(page, 'name', 'twitter:title')).toBe(guide.title);
        expect(meta(page, 'name', 'twitter:image')).toBe('https://tripfield.art/og.png?v=2');
        expect(page).toContain('<html lang="en">');
        expect(page.match(/<h1[\s>]/g) ?? []).toHaveLength(1);
        expect(page).toContain(`<h1>${guide.h1}</h1>`);
        expect(page).toContain('<link rel="stylesheet" href="/privacy.css">');
        expect(page).toContain('<link rel="stylesheet" href="/guides.css">');
      });

      it('carries WebPage and BreadcrumbList JSON-LD with matching dates', () => {
        const raw = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';
        const data = JSON.parse(raw) as { '@context': string; '@graph': { '@type': string; [k: string]: unknown }[] };
        expect(data['@context']).toBe('https://schema.org');
        const webpage = data['@graph'].find((n) => n['@type'] === 'WebPage');
        expect(webpage).toBeTruthy();
        expect(webpage?.['@id']).toBe(`${url}#webpage`);
        expect(webpage?.url).toBe(url);
        expect(webpage?.name).toBe(guide.title);
        expect(webpage?.description).toBe(guide.description);
        expect(webpage?.dateModified).toBe(expectedLastmod);
        expect(webpage?.inLanguage).toBe('en');
        expect(webpage?.primaryImageOfPage).toBe('https://tripfield.art/og.png?v=2');
        expect((webpage?.isPartOf as { '@id': string })['@id']).toBe('https://tripfield.art/#website');
        const breadcrumb = data['@graph'].find((n) => n['@type'] === 'BreadcrumbList');
        expect(breadcrumb).toBeTruthy();
        const items = breadcrumb?.itemListElement as { position: number; name: string; item: string }[];
        expect(items).toHaveLength(2);
        expect(items[0]).toMatchObject({ position: 1, item: 'https://tripfield.art/' });
        expect(items[1]).toMatchObject({ position: 2, item: url });
      });

      it('renders as static HTML with no executable scripts or inline code', () => {
        expect(page).not.toContain('—');
        const scripts = [...page.matchAll(/<\s*script\b[^>]*>/gi)].map((m) => m[0]);
        expect(scripts).toHaveLength(1);
        expect(scripts[0]).toContain('type="application/ld+json"');
        expect(page).not.toMatch(/\son[a-z]+\s*=/i);
        expect(page).not.toMatch(/\sstyle\s*=/i);
        expect(page).not.toMatch(/javascript:/i);
        expect(page).not.toMatch(/<iframe\b/i);
        expect(page).toContain('<a class="skip-link" href="#main">Skip to content</a>');
        expect(page).toContain('<main id="main">');
      });

      it('has the contents list, sections, artwork and synthetic-sample caption', () => {
        for (const id of guide.bodyIds) {
          expect(page).toContain(`<section id="${id}">`);
          expect(page).toContain(`<a href="#${id}">`);
        }
        for (const image of guide.images) {
          expect(page).toContain(`src="${image.src}"`);
          expect(page).toContain(`width="${image.width}" height="${image.height}"`);
          const file = `public${image.src}`;
          expect(existsSync(file), `${file} missing`).toBe(true);
          expect(statSync(file).size).toBeGreaterThan(10_000);
        }
        expect(page).toMatch(/alt="[^"]{40,}"/);
        expect(page).toContain('synthetic sample');
        expect(page.toLowerCase()).toContain('not real ride data');
        if (guide.slug === 'how-it-works') {
          expect(page).toContain('/guides/six-views.webp');
          expect(page).toContain('/guides/data-flow.png');
          for (const view of ['ROOTS', 'CANOPY', 'HELIOTROPE', 'BLOOMCLOCK', 'RINGS', 'FIELD LOG']) expect(page).toContain(view);
        }
      });

      it('links to the app, privacy page and sibling guides', () => {
        expect(page).toContain('<a class="btn primary" href="/">Open the artwork</a>');
        expect(page).toContain('<a href="/privacy">');
        const siblings = guides.map((g) => g.slug).filter((s) => s !== guide.slug);
        // Uber and Bolt pages both link to each other and to how-it-works; how-it-works links to both guides.
        for (const sibling of siblings) expect(page).toContain(`href="/${sibling}"`);
        expect(page).toContain('href="/how-it-works"');
        expect(page).toContain('https://github.com/Sciberrasluke/tripfield');
        expect(page).toContain('https://www.instagram.com/sciberrasluke/');
        expect(page).toContain('aria-current="page"');
      });

      it('opens external links safely in a new tab', () => {
        const anchors = [...page.matchAll(/<a\s[^>]*href="(https?:\/\/[^"]+)"[^>]*>/gi)];
        expect(anchors.length).toBeGreaterThan(2);
        const siteOrigin = new URL(SITE).origin;
        for (const [tag, href] of anchors) {
          const parsed = new URL(href);
          if (parsed.origin === siteOrigin) continue;
          expect(tag, href).toContain('target="_blank"');
          expect(tag, href).toContain('rel="noopener noreferrer"');
          expect(parsed.protocol, href).toBe('https:');
        }
        expect(page).not.toMatch(/http:\/\//);
      });
    });
  }

  it('links the guide pages from the privacy footer and the no-JS fallback', () => {
    const privacy = readFileSync('public/privacy.html', 'utf8');
    const home = readFileSync('index.html', 'utf8');
    for (const g of guides) {
      expect(privacy).toContain(`href="/${g.slug}"`);
      expect(home).toContain(`href="/${g.slug}"`);
    }
    expect(privacy).not.toContain('—');
  });

  it('ships the shared guide stylesheet and image plates', () => {
    const css = readFileSync('public/guides.css', 'utf8');
    expect(css).toContain('.guide-steps');
    expect(css).toContain('.view-grid');
    expect(css).toContain('.cta-panel');
    expect(css).not.toContain('—');
    expect(css).toMatch(/@media \(max-width:820px\)/);
    expect(css).toMatch(/@media print/);
    expect(css).toContain('@media (pointer:coarse)');
    expect(statSync('public/guides.css').size).toBeGreaterThan(2000);
    expect(pngSize('public/guides/data-flow.png')).toEqual({ width: 1200, height: 450 });
    for (const file of ['public/guides/uber-trip-art.webp', 'public/guides/bolt-trip-art.webp', 'public/guides/how-it-works.webp', 'public/guides/six-views.webp']) {
      const b = readFileSync(file);
      expect(b.subarray(0, 4).toString(), file).toBe('RIFF');
      expect(b.subarray(8, 12).toString(), file).toBe('WEBP');
    }
  });

  it('wires redirects, cache headers, sitemap and llms.txt', () => {
    const redirects = readFileSync('public/_redirects', 'utf8');
    const headers = readFileSync('public/_headers', 'utf8').replace(/\r\n/g, '\n');
    const sitemap = readFileSync('public/sitemap.xml', 'utf8');
    const llms = readFileSync('public/llms.txt', 'utf8');
    for (const g of guides) {
      expect(redirects).toContain(`/${g.slug} /${g.slug}.html 200`);
      expect(redirects).toContain(`/${g.slug}/ /${g.slug}.html 200`);
      expect(headers).toContain(`/${g.slug}\n  Cache-Control: public, max-age=3600`);
      expect(sitemap).toContain(`<loc>${SITE}/${g.slug}</loc>`);
      expect(llms).toContain(`${SITE}/${g.slug}`);
    }
    expect(headers).toContain('/guides.css');
    expect(headers).toContain('/guides/*');
    const lastmods = [...sitemap.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].map((m) => m[1]);
    expect(lastmods).toHaveLength(5);
    expect(new Set(lastmods)).toEqual(new Set([expectedLastmod]));
    expect(sitemap).toContain(`<loc>${SITE}/</loc>`);
    expect(sitemap).toContain(`<loc>${SITE}/privacy</loc>`);
  });
});
