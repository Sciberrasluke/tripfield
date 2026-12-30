import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { placeReadout, type ReadoutBounds } from '../src/ui/readout';
import { COPY } from '../src/ui/copy';

const read = (path: string): string => readFileSync(path, 'utf8');

describe('readout placement', () => {
  const bounds: ReadoutBounds = { w: 390, h: 844, top: 52, bottom: 700 };
  const size = { w: 238, h: 120 };
  const arrows = [
    { left: 9, right: 53, top: 394, bottom: 450 },
    { left: 337, right: 381, top: 394, bottom: 450 },
  ];

  it('keeps the anchored bottom-right / flip behaviour when there are no obstacles', () => {
    expect(placeReadout({ x: 100, y: 200 }, bounds, size)).toEqual({ x: 116, y: 214, hidden: false });
    expect(placeReadout({ x: 300, y: 200 }, bounds, size)).toEqual({ x: 46, y: 214, hidden: false });
    expect(placeReadout(null, bounds, size)).toEqual({ x: 140, y: 568, hidden: false });
  });

  it('hides rather than overflows when the HUD band is shorter than the card', () => {
    expect(placeReadout({ x: 100, y: 80 }, { ...bounds, top: 52, bottom: 150 }, size).hidden).toBe(true);
  });

  it('keeps the card between the edge arrows when it fits the central gap', () => {
    const p = placeReadout({ x: 100, y: 400 }, bounds, size, arrows);
    expect(p.hidden).toBe(false);
    expect(p.x).toBeGreaterThanOrEqual(53 + 8);
    expect(p.x + size.w).toBeLessThanOrEqual(337 - 8);
    expect(p.y).toBeGreaterThanOrEqual(bounds.top);
    expect(p.y + size.h).toBeLessThanOrEqual(bounds.bottom);
  });

  it('moves above the arrow band on a narrow screen where the card is wider than the gap', () => {
    const narrow: ReadoutBounds = { w: 320, h: 568, top: 52, bottom: 356 };
    const narrowArrows = [
      { left: 9, right: 53, top: 256, bottom: 312 },
      { left: 267, right: 311, top: 256, bottom: 312 },
    ];
    const p = placeReadout({ x: 160, y: 284 }, narrow, size, narrowArrows);
    expect(p.hidden).toBe(false);
    expect(p.y + size.h).toBeLessThanOrEqual(256);
    expect(p.y).toBeGreaterThanOrEqual(narrow.top);
    expect(p.x).toBeGreaterThanOrEqual(12);
    expect(p.x + size.w).toBeLessThanOrEqual(267);
  });

  it('hides when neither the gap nor the space above/below the arrows fits', () => {
    const tight: ReadoutBounds = { w: 320, h: 568, top: 130, bottom: 250 };
    const tightArrows = [
      { left: 9, right: 53, top: 170, bottom: 226 },
      { left: 267, right: 311, top: 170, bottom: 226 },
    ];
    expect(placeReadout({ x: 160, y: 150 }, tight, size, tightArrows).hidden).toBe(true);
  });
});

describe('UI audit regressions', () => {
  it('keeps every onboarding string in COPY', () => {
    expect(COPY.onboarding.tabsLabel).toBe('Export provider');
    const onboarding = read('src/ui/onboarding.ts');
    expect(onboarding).toContain('aria-label="${COPY.onboarding.tabsLabel}"');
    expect(onboarding).not.toContain('aria-label="Export provider"');
  });

  it('gates only video controls on video capability and restores the unsupported reason', () => {
    const sheet = read('src/ui/sheet.ts');
    expect(sheet).toContain('.sheet-dur[data-story-sec], .sheet-dur[data-story-range]');
    expect(sheet).not.toMatch(/querySelectorAll<HTMLButtonElement>\('\.sheet-dur'\)/);
    expect(sheet).toContain('lastVideoStatus || (videoOkNow ? \'\' : COPY.sheet.videoUnsupported)');
    // Initial focus and scroll reset happen after showModal so the plate is laid out.
    const openIdx = sheet.indexOf('open(name) {');
    const showIdx = sheet.indexOf('dialog.showModal()', openIdx);
    const scrollIdx = sheet.indexOf('plate.scrollTop = 0;', showIdx);
    expect(showIdx).toBeGreaterThan(openIdx);
    expect(scrollIdx).toBeGreaterThan(showIdx);
    expect(sheet).toContain('id="sheet-back"');
    expect(sheet).toContain("openers.about = 'about-open'");
  });

  it('loader announces coarsely through a separate status node', () => {
    const loader = read('src/ui/loader.ts');
    expect(loader).not.toMatch(/el\.setAttribute\('role', 'status'\)/);
    expect(loader).toContain('id="bl-status" role="status" aria-live="polite"');
    expect(loader).toContain('aria-hidden="true">000</span>');
    expect(loader).toContain('Math.floor(pct / 25) * 25');
  });

  it('boot strip keeps the view left and the date range right, with no live date, and exposes a main landmark', () => {
    const boot = read('src/ui/boot.ts');
    expect(boot).toContain('id="stripRange" class="strip-slot strip-right"');
    expect(boot).not.toContain('id="stripDate"');
    expect(boot).not.toContain('dateEl');
    expect(boot).toContain("createElement('main')");
    expect(boot).toContain('<a href="/privacy">Privacy and legal</a>');
    expect(read('src/main.ts')).toContain("setAttribute('role', 'main')");
  });

  it('ui.css keeps microtype floors, touch targets and short-viewport guards', () => {
    const css = read('src/styles/ui.css');
    expect(css).not.toContain('font-size:clamp(8.5px,2.3vw,10px)');
    expect(css).toMatch(/\.chip\{\s*position:relative;display:flex;align-items:center;justify-content:center;gap:10px;min-width:0;\s*min-height:46px;padding:0 16px;background:transparent;color:var\(--ink-dim\);\s*font-family:var\(--mono\);font-weight:400;font-size:10px;line-height:1;/);
    expect(css).toContain('grid-template-columns:repeat(2,minmax(0,1fr))');
    expect(css).not.toContain('.boot-legal p{font-size:8px');
    expect(css).toContain('.boot-legal a{display:inline-flex;align-items:center;min-height:44px;');
    expect(css).toContain('#app:not(.is-clean) #art-nav{display:none');
    expect(css).toContain('#art-dock .dock-note{');
    expect(css).toContain('right:calc(100% + 10px)');
  });

  it('ui.css drops verified-dead selectors and keyframes', () => {
    const css = read('src/styles/ui.css');
    for (const dead of ['.boot-mark', '.orbit', '.intent', 'is-switch', 'slice-switch', '.boot-kicker', '.boot-copy', '.boot-lead', '.boot-body', '.iw-mask', 'iw-in', '.play.is-playing']) {
      expect(css, dead).not.toContain(dead);
    }
  });

  it('links Instagram and GitHub from the landing footer, More sheet and privacy page', () => {
    expect(COPY.links.instagram.url).toBe('https://www.instagram.com/sciberrasluke/');
    expect(COPY.links.github.url).toBe('https://github.com/Sciberrasluke/tripfield');
    const boot = read('src/ui/boot.ts');
    expect(boot).toContain('COPY.links.instagram.url');
    expect(boot).toContain('COPY.links.github.url');
    expect(boot).toContain('class="boot-links"');
    const sheet = read('src/ui/sheet.ts');
    expect(sheet).toContain('id="instagram-link"');
    expect(sheet).toContain('id="github-link"');
    expect(sheet).toContain('aria-label="${COPY.links.elsewhere}"');
    for (const file of ['index.html', 'public/privacy.html']) {
      const page = read(file);
      expect(page).toContain('https://www.instagram.com/sciberrasluke/');
      expect(page).toContain('https://github.com/Sciberrasluke/tripfield');
      expect(page).toContain('rel="noopener noreferrer"');
    }
  });

  it('privacy.css gives links 44px touch targets without changing desktop flow', () => {
    const css = read('public/privacy.css');
    expect(css).toMatch(/\.skip-link\{[\s\S]*?min-height:44px;[\s\S]*?\}/);
    expect(css).toMatch(/@media \(pointer:coarse\)\{[\s\S]*?\.brand\{[\s\S]*?min-height:44px;[\s\S]*?\.toc a\{[\s\S]*?min-height:44px;[\s\S]*?\.site-foot a\{[\s\S]*?min-height:44px;/);
  });
});
