import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync('public/privacy.html', 'utf8');
const css = readFileSync('public/privacy.css', 'utf8');

describe('privacy policy page', () => {
  it('is a complete static page with canonical and social metadata', () => {
    expect(html).toContain('<title>Privacy and legal | TRIPFIELD</title>');
    expect(html).toContain('<link rel="canonical" href="https://tripfield.art/privacy">');
    expect(html).toContain('<meta name="robots" content="index, follow">');
    expect(html).toContain('property="og:url" content="https://tripfield.art/privacy"');
    expect(html).toContain('name="description"');
    expect(html).toContain('<link rel="stylesheet" href="/privacy.css">');
    expect(html).toContain('id="main"');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('—');
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/\sstyle="/i);
    expect(html).not.toMatch(/\son[a-z]+="/i);
  });

  it('covers the local export path and the hosting/analytics split honestly', () => {
    for (const phrase of [
      'Exports and samples',
      'Uber and Bolt exports',
      'in your browser',
      'never uploaded to TRIPFIELD',
      'Use randomly generated data',
      'no Uber or Bolt sign-in, API connection or account link',
      'never asks for a provider password',
      'Cloudflare Web Analytics',
      'cookieless',
      'aggregate page-view and performance data',
      'path, referrer, country, device and browser class, and Core Web Vitals',
      'never receives your trip file',
      'does not track them across sites',
      'we do not sell, rent, share, profile or advertise',
      'Not affiliated with, endorsed by or sponsored by Uber Technologies, Inc. or Bolt',
      'Legal and trademarks',
      'not affiliated with, endorsed by, sponsored by or approved by Uber Technologies, Inc. or Bolt',
      'used only to identify the export formats',
      'No warranty',
      'not an official trip record',
      'Limitation of liability',
      'Third-party links and content',
      'Artwork, code and text',
      'trademarks of their respective owners',
      'hello@sciberrasluke.com',
      'https://www.instagram.com/sciberrasluke/',
      'https://github.com/Sciberrasluke/tripfield',
    ]) {
      expect(html.toLowerCase(), phrase).toContain(phrase.toLowerCase());
    }
    // There is no account connection or API relay in this project.
    expect(html).not.toMatch(/Connect Uber|Connecting Uber|Uber API|stateless Cloudflare Worker/i);
  });

  it('loads only local fonts and styles', () => {
    const faces = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
    expect(faces.length).toBe(4);
    for (const face of faces) {
      expect(face.startsWith('/fonts/')).toBe(true);
      const file = `public${face}`;
      expect(existsSync(file), `${file} missing`).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(5000);
    }
    expect(css).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/https?:\/\/(?!tripfield\.art\/|www\.instagram\.com\/sciberrasluke\/|github\.com\/Sciberrasluke\/tripfield)/);
  });

  it('links to the policy from the artwork and the colour scheme keeps the no-dash rule', () => {
    const fallback = readFileSync('index.html', 'utf8');
    expect(fallback).toContain('<a href="/privacy">Privacy and legal</a>');
    const boot = readFileSync('src/ui/boot.ts', 'utf8');
    expect(boot).toContain('<a href="/privacy">Privacy and legal</a>');
    expect(readFileSync('public/privacy.html', 'utf8')).not.toContain('—');
  });
});
