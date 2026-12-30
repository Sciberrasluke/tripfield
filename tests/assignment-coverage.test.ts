import { describe, expect, it } from 'vitest';
import { ART_META } from '../src/render/artRegistry';
import { FORMS } from '../src/render/programme';
import type { PresetId } from '../src/render/types';

/**
 * Assignment coverage: every registered art type (old and new) must have a programme entry with
 * a role and real trait tags, so the data-led assignment system can score, rank and pick it.
 */
describe('assignment coverage for all art types', () => {
  it('every ART_META form has a FORMS entry with a role and non-empty tags', () => {
    for (const preset of Object.keys(ART_META) as PresetId[]) {
      for (const meta of ART_META[preset]) {
        const fm = FORMS[meta.id];
        expect(fm, `${preset}/${meta.id} in FORMS`).toBeDefined();
        expect(['visual', 'typographic']).toContain(fm.role);
        expect(Object.keys(fm.tags).length, `${preset}/${meta.id} tags`).toBeGreaterThan(0);
        for (const v of Object.values(fm.tags)) {
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('the new forms are assignable visuals with data traits', () => {
    for (const id of ['bloomChandelier', 'glasshouseDome', 'signalGarden', 'seedOrbit', 'luminousField', 'weatherDelta']) {
      const fm = FORMS[id];
      expect(fm, id).toBeDefined();
      expect(fm.role, id).toBe('visual');
      expect(Object.keys(fm.tags).length, id).toBeGreaterThanOrEqual(3);
    }
    // coordinate-dependent new forms declare their need
    expect(FORMS.glasshouseDome.needs).toContain('coords');
    expect(FORMS.luminousField.needs ?? []).not.toContain('coords');
  });
});
