import { describe, expect, it } from 'vitest';
import { SCALES, createQualityController, stepScale } from '../src/render/quality';

describe('M2 quality', () => {
  it('SCALES is the fixed descending ladder', () => {
    expect(SCALES).toEqual([2, 1.5, 1, 0.75, 0.6]);
  });

  it('steps down when slow and back up only after 60 good frames', () => {
    expect(stepScale(2, 30, 0)).toBe(1.5);
    expect(stepScale(1, 10, 59)).toBe(1);
    expect(stepScale(1, 10, 60)).toBe(1.5);
    expect(stepScale(0.6, 30, 0)).toBe(0.6);
    expect(stepScale(2, 30, 100)).toBe(1.5);
    expect(stepScale(0.6, 10, 60)).toBe(0.75);
    expect(stepScale(2, 10, 60)).toBe(2);
  });

  it('uses strict thresholds: 22 ms is fine, 14 ms is not "fast"', () => {
    expect(stepScale(1.5, 22, 0)).toBe(1.5);
    expect(stepScale(1.5, 22.01, 0)).toBe(1);
    expect(stepScale(1, 14, 60)).toBe(1);
    expect(stepScale(1, 13.99, 60)).toBe(1.5);
    expect(stepScale(1, 14, 61)).toBe(1);
  });

  it('maps between-ladder values to the largest ladder value <= current', () => {
    expect(stepScale(1.2, 10, 0)).toBe(1);
    expect(stepScale(1.2, 10, 60)).toBe(1.5);
    expect(stepScale(1.9, 30, 0)).toBe(1);
    expect(stepScale(0.1, 10, 60)).toBe(0.75);
    expect(stepScale(10, 10, 60)).toBe(2);
  });

  it('controller steps down after 30 slow frames and back up only after 60 good frames, capped at the start scale', () => {
    const applied: number[] = [];
    const q = createQualityController({ initial: 2, apply: (s) => applied.push(s) });
    for (let i = 0; i < 29; i++) q.frame(30);
    expect(applied).toEqual([]);
    q.frame(30);
    expect(applied).toEqual([1.5]);
    expect(q.current()).toBe(1.5);
    for (let i = 0; i < 30; i++) q.frame(30);
    expect(applied).toEqual([1.5, 1]);
    // Hysteresis: the first down-step lifts the good-frame requirement to 120, the second to 240.
    for (let i = 0; i < 210; i++) q.frame(10);
    expect(applied).toEqual([1.5, 1]);
    for (let i = 0; i < 30; i++) q.frame(10);
    expect(applied).toEqual([1.5, 1, 1.5]);
    // A successful step-up decays the requirement (240 -> 180): the next rung needs 6 good windows,
    // and recovery accelerates instead of staying stuck at 240 for the rest of the session.
    for (let i = 0; i < 150; i++) q.frame(10);
    expect(q.current()).toBe(1.5);
    for (let i = 0; i < 30; i++) q.frame(10);
    expect(q.current()).toBe(2);
    expect(applied).toEqual([1.5, 1, 1.5, 2]);

    const capped: number[] = [];
    const q1 = createQualityController({ initial: 1, apply: (s) => capped.push(s) });
    for (let i = 0; i < 90; i++) q1.frame(10); // would want 1.5, capped at 1
    expect(capped).toEqual([]);
    expect(q1.current()).toBe(1);
    // resetWindow drops partial samples
    const q2 = createQualityController({ initial: 2, apply: () => { throw new Error('should not step'); } });
    for (let i = 0; i < 25; i++) q2.frame(40);
    q2.resetWindow();
    for (let i = 0; i < 29; i++) q2.frame(40);
    expect(q2.current()).toBe(2);
  });

  it('normalizes a non-ladder start scale to the ladder and never steps outside it', () => {
    const applied: number[] = [];
    const q = createQualityController({ initial: 1.25, apply: (s) => applied.push(s) });
    expect(q.current()).toBe(1);
    expect(applied).toEqual([1]); // applied once so the renderer matches the normalized rung
    for (let i = 0; i < 30; i++) q.frame(30);
    expect(applied).toEqual([1, 0.75]);
    expect(q.current()).toBe(0.75);
    for (let i = 0; i < 180; i++) q.frame(10); // fast recovery is capped at the start rung (1)
    expect(q.current()).toBe(1);
    expect(applied.every((s) => (SCALES as readonly number[]).includes(s))).toBe(true);
    // floor below the ladder clamps to the lowest rung
    const low: number[] = [];
    const q2 = createQualityController({ initial: 0.5, apply: (s) => low.push(s) });
    expect(q2.current()).toBe(0.6);
    expect(low).toEqual([0.6]);
  });

  it('damps ladder oscillation on borderline frame times via up-hysteresis', () => {
    const applied: number[] = [];
    const q = createQualityController({ initial: 1.5, apply: (s) => applied.push(s) });
    // 1.5x averages 25 ms (slow), 1x averages 10 ms (fast) — simulate 20 windows.
    let cur = q.current();
    for (let w = 0; w < 20; w++) {
      const dt = cur > 1.2 ? 25 : 10;
      for (let i = 0; i < 30; i++) q.frame(dt);
      cur = q.current();
    }
    // Without hysteresis this flipped every 1-2 windows (8+ changes); with it the changes damp.
    expect(applied.length).toBeLessThanOrEqual(5);
    expect(applied).toContain(1);
  });
});
