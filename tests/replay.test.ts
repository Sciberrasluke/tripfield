import { describe, expect, it } from 'vitest';
import { easeInOutCubic, linear, runSweep } from '../src/render/replay';

function q() {
  const frames: Array<(t: number) => void> = [];
  const cancelled: number[] = [];
  let next = 0;
  return {
    frames,
    cancelled,
    raf: (cb: (t: number) => void) => { frames.push(cb); return ++next; },
    caf: (id: number) => { cancelled.push(id); },
  };
}

describe('M4 replay sweep', () => {
  it('eases 0..1 correctly', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625, 12);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(0.75)).toBeCloseTo(0.9375, 12);
    expect(easeInOutCubic(1)).toBe(1);
    expect(linear(0.3)).toBe(0.3);
  });

  it('linear runSweep over 20 s reports tMin..tMax and stops at the end', () => {
    const { frames, raf, caf } = q();
    const vals: number[] = [];
    runSweep({ tMin: 1000, tMax: 3000, ms: 20000, ease: linear, onUpdate: (v) => vals.push(v), raf, caf });
    expect(frames).toHaveLength(1);
    frames.shift()!(100); // first frame establishes origin -> tMin
    expect(vals[0]).toBe(1000);
    frames.shift()!(10100); // halfway (10 s in)
    expect(vals[1]).toBeCloseTo(2000, 6);
    frames.shift()!(20100); // end
    expect(vals[2]).toBe(3000);
    expect(frames).toHaveLength(0);
    expect(vals).toHaveLength(3);
  });

  it('first-light timing uses easeInOutCubic over 3500 ms', () => {
    const { frames, raf, caf } = q();
    const vals: number[] = [];
    runSweep({ tMin: 0, tMax: 100, ms: 3500, ease: easeInOutCubic, onUpdate: (v) => vals.push(v), raf, caf });
    frames.shift()!(0);
    frames.shift()!(875);
    expect(vals[1]).toBeCloseTo(6.25, 9);
    frames.shift()!(1750);
    expect(vals[2]).toBeCloseTo(50, 9);
    frames.shift()!(2625);
    expect(vals[3]).toBeCloseTo(93.75, 9);
    frames.shift()!(3500);
    expect(vals[4]).toBe(100);
  });

  it('cancel stops updates and cancels the pending frame; ms <= 0 reports tMax immediately', () => {
    const { frames, cancelled, raf, caf } = q();
    const vals: number[] = [];
    const cancel = runSweep({ tMin: 0, tMax: 100, ms: 1000, onUpdate: (v) => vals.push(v), raf, caf });
    const cb = frames.shift()!;
    cb(500);
    expect(vals).toEqual([0]);
    cancel();
    expect(cancelled).toEqual([2]);
    cb(1000);
    expect(vals).toEqual([0]);
    expect(frames).toHaveLength(1);

    const zero = q();
    const zvals: number[] = [];
    runSweep({ tMin: 10, tMax: 20, ms: 0, onUpdate: (v) => zvals.push(v), raf: zero.raf, caf: zero.caf });
    expect(zvals).toEqual([20]);
    expect(zero.frames).toHaveLength(0);
  });
});
