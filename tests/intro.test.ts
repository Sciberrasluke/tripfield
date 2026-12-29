import { describe, expect, it } from 'vitest';
import { COPY } from '../src/ui/copy';

describe('boot intro project notes', () => {
  it('relays three notes: privacy promise, description and an ASCII sakura flower', () => {
    const parts = COPY.boot.introParts;
    expect(COPY.boot.introVersion).toMatch(/^v\d+\.\d+\.\d+ BETA$/);
    expect(COPY.boot.introVersion).toBe(`v${COPY.app.version} BETA`);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('Your trip file stays on this device. No accounts or cookies. Only cookieless Cloudflare page analytics, never your trip data.');
    expect(parts[0]).toBe(COPY.boot.legal[0]);
    expect(parts[1]).toContain('TRIPFIELD');
    expect(parts[1]).toContain('Generative artwork, real time, dimensions variable.');
    expect(parts[1]).toContain('A city is a habitat built from movement.');
    expect(parts[1]).toContain('Every trip is a line drawn through geography and time.');
    expect(parts[1]).toContain('This is a work about the entanglement of nature, travel and technology.');
    expect(parts[1]).toContain('The result is less a picture of data than a new geography, one in which the ordinary act of getting from one place to another becomes migration, metabolism and territorial imprint.');
    expect(parts[1]).not.toContain(':');
    expect(parts[1]).not.toContain('Every export draws');
    expect(parts[1]).not.toContain('Timeframe');
    expect(parts[1]).not.toContain('one plant per ride in ROOTS');
    expect(parts[1]).not.toContain('except FIELD LOG');
    expect(parts[1]).not.toContain('Every ride is in there, however far back.');
    expect(parts[1]).not.toContain('It keeps rebuilding itself');
    expect(parts[1]).not.toContain('They are not decoration.');
    expect(parts[1]).not.toContain('Nothing is uploaded.');
    expect(parts[1]).not.toContain('stay on this device');
    const flower = parts[2];
    expect(flower.split('\n')).toHaveLength(21);
    expect(flower).toContain('#####');
    expect(flower).toContain('*#*');
    expect(flower).toContain('+++');
    expect((flower.match(/#/g) ?? []).length).toBeGreaterThan(80);
    expect(flower).not.toContain('|');
    // The glyph block must be symmetrical inside its own bounding box so the centred <pre> looks centred.
    const lines = flower.split('\n');
    const width = Math.max(...lines.map((l) => l.length));
    const cols: number[] = [];
    for (const line of lines) for (let x = 0; x < line.length; x++) if (line[x] !== ' ') cols.push(x);
    expect((Math.min(...cols) + Math.max(...cols)) / 2).toBe((width - 1) / 2);
    expect(lines.every((l) => l.length <= width));
  });

  it('keeps the intro notes free of em dashes and real machine paths', () => {
    const all = COPY.boot.introParts.join('\n');
    expect(all).not.toContain('—');
    expect(all).not.toMatch(/[A-Z]:\\Users|Microsoft Windows/);
    expect(all).not.toMatch(/https?:\/\//);
  });

  it('leaves the landing strip copy minimal: no TRIPFIELD // 01', () => {
    expect(COPY.boot.stripLeft).toBe('');
    expect(COPY.boot.cta).toBe('Choose your ride export (.zip)');
    expect(COPY.boot.formatNote).toBe('Uber and Bolt exports only.');
    expect(COPY.boot.legal.join(' ')).toContain('Not affiliated with, endorsed by or sponsored by Uber Technologies, Inc. or Bolt');
    expect(COPY.boot.legal.join(' ')).toContain('subject to their provider\'s terms');
    expect(COPY.boot.random).toBe('Use randomly generated data');
    expect(COPY.onboarding.onlyNote).toBe('Only Uber and Bolt exports are accepted.');
    expect(COPY.onboarding.uber.url).toBe('https://privacy.uber.com/');
    expect(COPY.onboarding.bolt.url).toBe('https://bolt.eu/en/privacy/rider-data-export/');
    expect(COPY.onboarding.bolt.formUrl).toBe('https://bolt.eu/en/privacy/data-subject/');
    expect(COPY.onboarding.bolt.steps).toHaveLength(4);
    expect(COPY.onboarding.bolt.steps.join(' ')).toContain('Privacy, Personal data');
    expect(COPY.onboarding.bolt.steps.join(' ')).toContain('help@bolt.eu');
  });

  it('keeps the About text matching the intro description, with the legal line appended', () => {
    const fromIntro = COPY.boot.introParts[1].replace(/^TRIPFIELD\n/, '');
    expect(COPY.about.paragraphs.slice(0, 3).join('\n\n')).toBe(fromIntro);
    expect(COPY.about.paragraphs[3]).toContain('Not affiliated with, endorsed by or sponsored by Uber Technologies, Inc. or Bolt');
    expect(COPY.about.paragraphs[3]).toContain('Uber and Bolt are trademarks of their respective owners');
  });
});
