import { describe, expect, it } from 'vitest';
import {
  ACT_MS, ACT_MAX_MS, ACT_MIN_MS, actLabel, actMsForPoints, actRef, ART_STYLES, cinematics, CROSS_MS, CROSS_POST_MS, CROSS_PRE_MS, cycleAt, REVEAL_MS, styleForAct,
} from '../src/render/cycle';

const T0 = Date.UTC(2025, 0, 1);
const T1 = Date.UTC(2025, 11, 31);
const TYPES = 6;

describe('endless procedural acts (cycle.ts)', () => {
  it('reveals the first act once, then always keeps the full data set on screen', () => {
    const start = cycleAt(0, T0, T1, TYPES, 7);
    expect(start).toMatchObject({ act: 0, artTypeIndex: 0, cutoff: T0, reveal: 0 });
    const mid = cycleAt(REVEAL_MS / 2, T0, T1, TYPES, 7);
    expect(mid.cutoff).toBeGreaterThan(T0);
    expect(mid.cutoff).toBeLessThan(T1);
    const done = cycleAt(REVEAL_MS + 1, T0, T1, TYPES, 7);
    expect(done.reveal).toBe(1);
    expect(done.cutoff).toBe(T1);
    for (const t of [ACT_MS + 10, ACT_MS * 3 + 5000, ACT_MS * 17 + 1234, ACT_MS * 47 + 999]) {
      const f = cycleAt(t, T0, T1, TYPES, 7);
      expect(f.cutoff).toBe(T1);
      expect(f.reveal).toBe(1);
    }
  });

  it('cross-dissolve starts CROSS_PRE_MS before a boundary and straddles it', () => {
    const before = cycleAt(ACT_MS - CROSS_PRE_MS - 10, T0, T1, TYPES, 7);
    expect(before.incomingAct).toBeNull();
    expect(before.cross).toBe(0);
    const entering = cycleAt(ACT_MS - CROSS_PRE_MS + 50, T0, T1, TYPES, 7);
    expect(entering.incomingAct).toBe(1);
    expect(entering.cross).toBeGreaterThan(0);
    expect(entering.cross).toBeLessThan(1);
    const afterBoundary = cycleAt(ACT_MS + CROSS_POST_MS / 2, T0, T1, TYPES, 7);
    expect(afterBoundary.act).toBe(1);
    expect(afterBoundary.incomingAct).toBeNull();
    expect(afterBoundary.cross).toBeGreaterThan(0.6);
    expect(afterBoundary.cross).toBeLessThan(1);
    const past = cycleAt(ACT_MS + CROSS_POST_MS + 1, T0, T1, TYPES, 7);
    expect(past.cross).toBe(0);
    expect(CROSS_MS).toBe(CROSS_PRE_MS + CROSS_POST_MS);
  });

  it('changes the whole art type every 16 s act, randomised with no current/previous repeat', () => {
    expect(ACT_MS).toBe(16000);
    const seq: number[] = [];
    for (let act = 0; act < 40; act++) {
      const ref = actRef(act, TYPES, 11);
      seq.push(ref.artTypeIndex);
      expect(ref.artTypeIndex).toBeGreaterThanOrEqual(0);
      expect(ref.artTypeIndex).toBeLessThan(TYPES);
      const f = cycleAt(act * ACT_MS + 100, T0, T1, TYPES, 11);
      expect(f.artTypeIndex).toBe(ref.artTypeIndex);
      expect(f.style).toEqual(styleForAct(act, 11));
    }
    expect(seq[0]).toBe(0); // starts on the canonical art type
    for (let i = 1; i < seq.length; i++) {
      expect(seq[i], `act ${i} must differ from current`).not.toBe(seq[i - 1]);
      if (i >= 2) expect(seq[i], `act ${i} must differ from the previous art type`).not.toBe(seq[i - 2]);
    }
    // Randomised, not a fixed rotation: both other types appear and the order is not 0,1,2,...
    expect(new Set(seq).size).toBe(TYPES);
    expect(seq.slice(1, 8)).not.toEqual([1, 2, 3, 4, 5, 0, 1].slice(0, Math.min(7, seq.length - 1)));
    expect(seq.slice(1, 10)).not.toEqual(Array.from({ length: Math.min(9, seq.length - 1) }, (_, i) => (i + 1) % TYPES));
    // Deterministic for a seed, and a different seed shuffles the sequence after act 0.
    expect(actRef(0, TYPES, 7).artTypeIndex).toBe(0);
    expect(Array.from({ length: 12 }, (_, a) => actRef(a, TYPES, 7).artTypeIndex))
      .toEqual(Array.from({ length: 12 }, (_, a) => actRef(a, TYPES, 7).artTypeIndex));
    expect(Array.from({ length: 12 }, (_, a) => actRef(a, TYPES, 7).artTypeIndex).slice(1))
      .not.toEqual(Array.from({ length: 11 }, (_, a) => actRef(a + 1, TYPES, 8).artTypeIndex));
    // Two-art-type categories alternate (can't avoid both); one-type stays put.
    expect([0, 1, 2, 3, 4].map((a) => actRef(a, 2, 3).artTypeIndex)).toEqual([0, 1, 0, 1, 0]);
    expect([0, 1, 2].map((a) => actRef(a, 1, 3).artTypeIndex)).toEqual([0, 0, 0]);
    expect(cycleAt(CROSS_PRE_MS + ACT_MS - 10, T0, T1, TYPES, 11).incomingNewType).toBe(true);
  });

  it('finishes are coherent styles from the catalogue, deterministic and varied', () => {
    for (let act = 0; act < 20; act++) {
      const a = styleForAct(act, 42);
      const b = styleForAct(act, 42);
      expect(a).toEqual(b);
      expect(ART_STYLES.some((s) => s.id === a.id && s.ink === a.ink && s.accent === a.accent)).toBe(true);
      expect(a.glyph).toBeGreaterThanOrEqual(0);
      expect(a.glyph).toBeLessThanOrEqual(3);
      expect(['none', 'grain', 'scan', 'dither']).toContain(a.texture);
    }
    const ids = new Set<string>();
    for (let act = 0; act < 48; act++) ids.add(styleForAct(act, 99).id);
    expect(ids.size).toBe(ART_STYLES.length);
    expect(styleForAct(0, 1).accent).not.toBe(styleForAct(0, 2).accent);
    expect(new Set(ART_STYLES.map((s) => s.accent)).size).toBe(ART_STYLES.length);
  });

  it('single-date exports keep a full cutoff and still rotate art types and styles', () => {
    const a = cycleAt(0, T0, T0, TYPES, 5);
    expect(a.cutoff).toBe(T0);
    expect(a.artTypeIndex).toBe(0);
    const bAct = TYPES + 2;
    const b = cycleAt(ACT_MS * bAct + 10, T0, T0, TYPES, 5);
    expect(b.artTypeIndex).toBe(actRef(bAct, TYPES, 5).artTypeIndex);
    expect(b.artTypeIndex).not.toBe(actRef(bAct - 1, TYPES, 5).artTypeIndex);
    expect(b.cutoff).toBe(T0);
  });

  it('clamps bad inputs and labels the live art without act numbering', () => {
    expect(cycleAt(Number.NaN, T0, T1, TYPES, 5).act).toBe(0);
    expect(cycleAt(-500, T0, T1, TYPES, 5).act).toBe(0);
    const st = styleForAct(3, 5);
    expect(actLabel('THREADFALL', st)).toBe(`THREADFALL · ${st.id}`);
    expect(actLabel('THREADFALL', st)).not.toMatch(/ACT|MVT/);
  });

  it('act length grows with the amount of data and can be passed into cycleAt', () => {
    const tiny = actMsForPoints(12);
    const real = actMsForPoints(1700);
    const huge = actMsForPoints(60000);
    expect(tiny).toBeGreaterThanOrEqual(ACT_MIN_MS);
    expect(real).toBeGreaterThan(tiny);
    expect(huge).toBeGreaterThan(real);
    expect(huge).toBeLessThanOrEqual(ACT_MAX_MS);
    expect(Number.isFinite(actMsForPoints(Number.NaN))).toBe(true);
    const shortMs = 8000;
    expect(cycleAt(shortMs - 10, T0, T1, TYPES, 7, shortMs).incomingAct).toBe(1);
    expect(cycleAt(shortMs + 10, T0, T1, TYPES, 7, shortMs).act).toBe(1);
    expect(cycleAt(shortMs + 10, T0, T1, TYPES, 7, shortMs).localMs).toBe(10);
    expect(cycleAt(shortMs * 3 + 25, T0, T1, TYPES, 7, shortMs).act).toBe(3);
  });

  it('cinematic camera goes right up to the data point (very close, bounded, continuous)', () => {
    const seen = new Set<string>();
    for (let s = 0; s < ART_STYLES.length; s++) {
      let prev = cinematics(s, 0, 3);
      for (let k = 0; k <= 240; k++) {
        const tt = k * 0.25;
        const c = cinematics(s, tt, 3);
        expect(c.distMul, `style ${s} distMul`).toBeGreaterThanOrEqual(0.34);
        expect(c.distMul, `style ${s} distMul`).toBeLessThanOrEqual(0.54);
        expect(c.zoom, `style ${s} zoom`).toBeGreaterThanOrEqual(1.85);
        expect(c.zoom, `style ${s} zoom`).toBeLessThanOrEqual(2.25);
        expect(Math.abs(c.az)).toBeLessThanOrEqual(56);
        expect(Math.abs(c.pol)).toBeLessThanOrEqual(16);
        if (k > 0) {
          expect(Math.abs(c.az - prev.az)).toBeLessThan(4);
          expect(Math.abs(c.pol - prev.pol)).toBeLessThan(2);
        }
        prev = c;
      }
      seen.add(JSON.stringify(cinematics(s, 7, 3)));
    }
    expect(seen.size).toBe(ART_STYLES.length);
  });
});
