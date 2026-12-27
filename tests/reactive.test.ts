import { describe, expect, it } from 'vitest';
import { FieldRenderer } from '../src/render/engine';

function fakeEngine() {
  const fake = Object.create(FieldRenderer.prototype) as Record<string, unknown>;
  fake.audioLevel = 0;
  fake.audioBass = 0;
  fake.pointMat = { uniforms: { uAudio: { value: 0 }, uBass: { value: 0 }, uHigh: { value: 0 }, uBeat: { value: 0 } } };
  fake.lineMat = { uniforms: { uAudio: { value: 0 }, uBass: { value: 0 }, uHigh: { value: 0 }, uBeat: { value: 0 } } };
  fake.textMat = { color: { r: 1, g: 1, b: 1, setRGB(r: number, g: number, b: number) { this.r = r; this.g = g; this.b = b; } } };
  fake.frames = 0;
  fake.requestFrame = () => { (fake.frames as number) += 1; };
  return fake;
}

describe('M6.7 setAudioReactive', () => {
  it('clamps to 0..1, snaps sub-epsilon tails to exact zero and requests a frame', () => {
    const f = fakeEngine();
    FieldRenderer.prototype.setAudioReactive.call(f, NaN, -2);
    expect(f.audioLevel).toBe(0);
    expect(f.audioBass).toBe(0);
    expect(f.frames).toBe(0); // no change from initial zero

    FieldRenderer.prototype.setAudioReactive.call(f, 2, 2);
    expect(f.audioLevel).toBe(1);
    expect(f.audioBass).toBe(1);
    expect((f.pointMat as any).uniforms.uAudio.value).toBe(1);
    expect((f.pointMat as any).uniforms.uBass.value).toBe(1);
    expect((f.lineMat as any).uniforms.uBass.value).toBe(1);
    expect(f.frames).toBe(1);

    // Tail below epsilon snaps to exact zero and updates uniforms (no early-return trap).
    FieldRenderer.prototype.setAudioReactive.call(f, 0.0015, 0.0019);
    expect(f.audioLevel).toBe(0);
    expect(f.audioBass).toBe(0);
    expect((f.pointMat as any).uniforms.uAudio.value).toBe(0);
    expect((f.pointMat as any).uniforms.uBass.value).toBe(0);
    expect((f.textMat as any).color.r).toBe(1);
    expect(f.frames).toBe(2);

    // A second identical zero call is a no-op.
    FieldRenderer.prototype.setAudioReactive.call(f, 0, 0.0001);
    expect(f.frames).toBe(2);
  });

  it('applies nonzero values to points, lines and receipt text brightness', () => {
    const f = fakeEngine();
    FieldRenderer.prototype.setAudioReactive.call(f, 0.5, 0.25);
    expect((f.pointMat as any).uniforms.uAudio.value).toBe(0.5);
    expect((f.lineMat as any).uniforms.uAudio.value).toBe(0.5);
    expect((f.lineMat as any).uniforms.uBass.value).toBe(0.25);
    expect((f.textMat as any).color.r).toBeCloseTo(1 + 0.45 * 0.5 + 0.4 * 0.25, 6);
    FieldRenderer.prototype.setAudioReactive.call(f, 0.4, 0.6, 0.3, 0.9);
    expect((f.pointMat as any).uniforms.uHigh.value).toBe(0.3);
    expect((f.pointMat as any).uniforms.uBeat.value).toBe(0.9);
    expect((f.lineMat as any).uniforms.uHigh.value).toBe(0.3);
    expect((f.lineMat as any).uniforms.uBeat.value).toBe(0.9);
    expect((f.textMat as any).color.r).toBeCloseTo(1 + 0.45 * 0.4 + 0.4 * 0.6 + 0.28 * 0.3 + 0.65 * 0.9, 6);
  });
});
