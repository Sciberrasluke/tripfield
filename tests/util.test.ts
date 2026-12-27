import { describe, expect, it } from 'vitest';
import { clamp } from '../src/util/clamp';
import { mulberry32 } from '../src/util/seeded';
import { fnv1a } from '../src/util/hash';

describe('M2 utilities', () => {
  it('clamp keeps values inside [lo, hi]', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0,10)).toBe(10);
    expect(clamp(0.6, 0.6, 0.6)).toBe(0.6);
  });

  it('mulberry32 is deterministic, in [0, 1), and normalises the seed to uint32', () => {
    const a = mulberry32(42);
    expect(a()).toBe(0.6011037519201636);
    expect(a()).toBe(0.44829055899754167); // see note below
    expect(a()).toBe(0.8524657934904099);
    const b = mulberry32(42);
    const c = mulberry32(0);
    expect(c()).toBe(0.26642920868471265);
    expect(b()).toBe(0.6011037519201636);
    expect(mulberry32(-1)()).toBe(0.8964226141106337);
    expect(mulberry32(4294967295)()).toBe(0.8964226141106337);
    for (let i = 0; i < 100; i++) {
      const v = b();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('fnv1a hashes the raw float32 bytes as 8-char hex, honouring subarray offsets', () => {
    expect(fnv1a(new Float32Array([]))).toBe('811c9dc5');
    expect(fnv1a(new Float32Array([1, 2]))).toBe('b82facd8');
    expect(fnv1a(new Float32Array([1, 2, 3]))).toBe('ec72a158');
    const view = new Float32Array([9, 1, 2]).subarray(1);
    expect(fnv1a(view)).toBe('b82facd8');
    expect(fnv1a(new Float32Array([2, 1]))).not.toBe('b82facd8');
  });
});
