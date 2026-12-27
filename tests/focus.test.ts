import { describe, expect, it } from 'vitest';
import { nearestToCentre, pickHit, resolveFocus } from '../src/render/focus';
import { lightCenter, lightIntensity, shiftTarget, smoothShift } from '../src/render/response';
import type { Hit, Vec3 } from '../src/render/types';

const project = (v: Vec3) => ({ x: v[0], y: v[1] });
const at = (x: number, y: number) => ({ x, y });
const hit = (key: number, a: Vec3, b?: Vec3, t = 0): Hit => ({ key, t, a, ...(b ? { b } : {}) });

describe('M2 focus.hit-testing', () => {
  it('picks a segment near its midpoint (not its endpoints)', () => {
    const hits = [hit(1, [0, 0, 0], [100, 0, 0])];
    expect(pickHit(hits, project, at(50, 5), 14, Infinity)?.key).toBe(1);
    expect(pickHit(hits, project, at(50, 15), 14, Infinity)).toBeNull();
    expect(pickHit(hits, project, at(-5, 0), 14, Infinity)?.key).toBe(1);
    expect(pickHit(hits, project, at(-15, 0), 14, Infinity)).toBeNull();
  });

  it('picks a bare point within radius inclusive and rejects outside', () => {
    const hits = [hit(4, [10, 10, 0])];
    expect(pickHit(hits, project, at(10, 10), 14, Infinity)?.key).toBe(4);
    expect(pickHit(hits, project, at(24, 10), 14, Infinity)?.key).toBe(4);
    expect(pickHit(hits, project, at(24.01, 10), 14, Infinity)).toBeNull();
    expect(pickHit([hit(4, [10, 10, 0], undefined, 5)], project, at(10, 10), 24, 4.99)).toBeNull();
    expect(pickHit([hit(4, [10, 10, 0], undefined, 5)], project, at(10, 10), 24, 5)?.key).toBe(4);
  });

  it('ignores hidden future hits until the cutoff reaches their threshold', () => {
    const hits = [hit(1, [0, 0, 0], undefined, 10), hit(2, [0, 0, 0], undefined, 30)];
    expect(pickHit(hits, project, at(0, 0), 14, 9)?.key).toBeUndefined();
    expect(pickHit(hits, project, at(0, 0), 14, 9)).toBeNull();
    expect(pickHit(hits, project, at(0, 0), 14, 10)?.key).toBe(1);
    expect(pickHit(hits, project, at(0, 0), 14, 30)?.key).toBe(1);
    expect(pickHit([hit(2, [0, 0, 0], undefined, 30)], project, at(0, 0), 14, 29.9)).toBeNull();
  });

  it('breaks exact distance ties by nearest endpoint, then by lowest key', () => {
    const farEnds = hit(1, [0, 0, 0], [10, 0, 0]);
    const nearEnds = hit(2, [4, 0, 0], [6, 0, 0]);
    expect(pickHit([farEnds, nearEnds], project, at(5, 0), 14, Infinity)?.key).toBe(2);
    expect(pickHit([nearEnds, farEnds], project, at(5, 0), 14, Infinity)?.key).toBe(2);

    const lowButLater = hit(9, [10, 0, 0]);
    const lowKey = hit(3, [10, 0, 0]);
    expect(pickHit([lowButLater, lowKey], project, at(10, 0), 14, Infinity)?.key).toBe(3);
    const same = [hit(7, [10, 0, 0]), hit(7, [10, 0, 0])];
    expect(pickHit(same, project, at(10, 0), 14, Infinity)?.key).toBe(7);
  });

  it('hit-tests RECEIPT printed rows as rectangles and ignores the gaps between them', () => {
    const rows: Hit[] = [
      { key: 1, t: 0, a: [-1, 10, 0], b: [1, 6, 0], row: { x0: -0.5, x1: 0.5, y0: 10, y1: 6 } },
      { key: 2, t: 0, a: [-1, 4, 0], b: [1, 0, 0], row: { x0: -0.5, x1: 0.5, y0: 4, y1: 0 } },
    ];
    expect(pickHit(rows, project, at(0, 8), 14, Infinity)?.key).toBe(1);
    expect(pickHit(rows, project, at(0.4, 1), 14, Infinity)?.key).toBe(2);
    expect(pickHit(rows, project, at(0.55, 8), 14, Infinity)?.key).toBe(1); // within 14 px of the row edge
    expect(pickHit(rows, project, at(20, 8), 14, Infinity)).toBeNull(); // far outside the printed column
    expect(pickHit(rows, project, at(0, 5), 0.1, Infinity)).toBeNull(); // between rows, more than 0.1 px away
  });

  it('COMPASS rays break shared-origin ties toward the nearest tip', () => {
    const rays: Hit[] = [
      { key: 1, t: 0, a: [0, 0, 0], b: [100, 0, 0], ray: true },
      { key: 2, t: 0, a: [0, 0, 0], b: [0, 10, 0], ray: true },
    ];
    expect(pickHit(rays, project, at(0, 0), 14, Infinity)?.key).toBe(2);
    expect(pickHit([...rays].reverse(), project, at(0, 0), 14, Infinity)?.key).toBe(2);
    expect(pickHit(rays, project, at(95, 0), 14, Infinity)?.key).toBe(1);
  });

  it('returns null for an empty list', () => {
    expect(pickHit([], project, at(0, 0), 14, Infinity)).toBeNull();
  });

  it('nearestToCentre picks the smallest squared distance within radius, else null', () => {
    const pts = [at(10, 0), at(5, 0), at(-5, 0)];
    expect(nearestToCentre(pts, 0, 0, 6)).toBe(1);
    expect(nearestToCentre(pts, 0, 0, 5)).toBe(1);
    expect(nearestToCentre(pts, 0, 0, 4.99)).toBeNull();
    expect(nearestToCentre([], 0, 0, 10)).toBeNull();
    expect(nearestToCentre([at(0, 0), at(0, 0)], 0, 0, 1)).toBe(0);
  });

  it('focus precedence is preview > pin > none', () => {
    const pin = hit(1, [0, 0, 0]);
    const preview = hit(2, [1, 1, 0]);
    expect(resolveFocus(preview, pin)).toBe(preview);
    expect(resolveFocus(null, pin)).toBe(pin);
    expect(resolveFocus(undefined, pin)).toBe(pin);
    expect(resolveFocus(null, null)).toBeNull();
  });
});

describe('M2 passive response maths', () => {
  it('shiftTarget uses 12 CSS px * depth and sign follows input + depth', () => {
    expect(shiftTarget(0.5, -0.25, 1)).toEqual({ x: 6, y: -3 });
    expect(shiftTarget(1, 1, -1)).toEqual({ x: -12, y: -12 });
    expect(shiftTarget(0, 0, 0)).toEqual({ x: 0, y: 0 });
  });

  it('smoothShift uses 1-exp(-min(dt,50)/110) and caps dt at 50 ms', () => {
    const k16 = 1 - Math.exp(-16 / 110);
    expect(smoothShift({ x: 0, y: 0 }, { x: 12, y: -4 }, 16).x).toBeCloseTo(12 * k16, 12);
    expect(smoothShift({ x: 0, y: 0 }, { x: 12, y: -4 }, 16).y).toBeCloseTo(-4 * k16, 12);
    const capped = smoothShift({ x: 0, y: 0 }, { x: 12, y: 0 }, 500).x;
    const fifty = smoothShift({ x: 0, y: 0 }, { x: 12, y: 0 }, 50).x;
    expect(capped).toBe(fifty);
    expect(smoothShift({ x: 3, y: 4 }, { x: 3, y: 4 }, 0)).toEqual({ x: 3, y: 4 });
  });

  it('settles to the exact target and snaps within 0.001', () => {
    expect(smoothShift({ x: 11.9995, y: 0 }, { x: 12, y: 0 }, 16)).toEqual({ x: 12, y: 0 });
    expect(smoothShift({ x: 11.998, y: 0 }, { x: 12, y: 0 }, 16).x).toBeLessThan(12);
    let s = { x: 0, y: 0 };
    for (let i = 0; i < 400; i++) s = smoothShift(s, { x: 12, y: -7 }, 16);
    expect(s).toEqual({ x: 12, y: -7 });
  });

  it('settles the same at 16 ms and 8 ms frame steps (exponential smoothing)', () => {
    let a = { x: 0, y: 0 };
    let b = { x: 0, y: 0 };
    for (let i = 0; i < 5; i++) a = smoothShift(a, { x: 12, y: 0 }, 16);
    for (let i = 0; i < 10; i++) b = smoothShift(b, { x: 12, y: 0 }, 8);
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.x).toBeCloseTo(12 * (1 - Math.exp(-80 / 110)), 9);
  });

  it('light centre and falloff follow field-response (.5+.36*n, radius .22, max 12%)', () => {
    expect(lightCenter(0, 0)).toEqual({ u: 0.5, v: 0.5 });
    const c = lightCenter(0.5, -1);
    expect(c.u).toBeCloseTo(0.68, 12);
    expect(c.v).toBeCloseTo(0.14, 12);
    expect(lightIntensity(0.5, 0.5, 0, 0)).toBe(0);
    expect(lightIntensity(0.86, 0.5, 1, 0)).toBeCloseTo(0.12, 12);
    expect(lightIntensity(0.68, 0.5, 0.5, 0)).toBeCloseTo(0.06, 12);
    expect(lightIntensity(0.86 + 0.11, 0.5, 1, 0)).toBeCloseTo(0.06, 12);
    expect(lightIntensity(0.86 + 0.22, 0.5, 1, 0)).toBe(0);
    expect(lightIntensity(0.86 + 0.5, 0.5, 1, 0)).toBe(0);
  });
});
