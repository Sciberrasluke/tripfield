import { describe, expect, it } from 'vitest';
import type { WebGLRenderer } from 'three';
import { PostPipeline } from '../src/render/post/post';
import { REGISTER_TONES } from '../src/render/post/shaders';

/**
 * The pipeline's eager passes (UnrealBloomPass / ShaderPass / OutputPass) are
 * GL-free to construct; EffectComposer + BokehPass build lazily inside render().
 * These tests exercise the configuration + state paths only, so a bare stub
 * renderer (never dereferenced by the constructor) is enough.
 */
function makePipeline(): PostPipeline {
  const renderer = {} as WebGLRenderer; // stored, not called, at construction
  return new PostPipeline(renderer, { width: 64, height: 64 });
}

describe('Phase 1 post pipeline', () => {
  it('(a) default / "none" material is a no-op: the marker uniform stays 0 and the pipeline bypasses', () => {
    const p = makePipeline();
    expect(p.status().material).toBe('default');
    expect(p.bypass()).toBe(true);
    // The grade pass "active" marker is 0 -> the scene render target passes through unmodified.
    expect(p.marker).toBe(0);
    // No register effect should have leaked into the tone uniforms.
    expect(p.tone).toEqual([0, 0, 0]);
    expect(p.bloomActive).toBe(false);
    expect(p.signalActive).toBe(false);
    expect(p.rgbShiftActive).toBe(false);
    expect(p.bokehActive).toBe(false);

    // Explicit "none" (post:'none') behaves the same.
    p.setMaterial('default');
    expect(p.bypass()).toBe(true);
    expect(p.marker).toBe(0);
  });

  it('(b) reduced-motion forces the whole pipeline off (no shimmer / scanline / beat)', () => {
    const p = makePipeline();
    p.setMaterial('bloom');
    p.setRegister('signal');
    p.setAudioReactive(0.8, 0.8, 0.8, 0.8);
    expect(p.bypass()).toBe(false);
    expect(p.marker).toBe(1);

    p.setReducedMotion(true);
    // Everything deactivates even though material is a "post" one.
    expect(p.bypass()).toBe(true);
    expect(p.marker).toBe(0);
    expect(p.bloomActive).toBe(false);
    expect(p.signalActive).toBe(false);
    expect(p.rgbShiftActive).toBe(false);
    // Beat-driven shimmer/scanline lifts are zeroed, so no audio motion leaks through.
    expect(p.signalBeat).toBe(0);
    expect(p.gradeBeat).toBe(0);
    expect(p.gradeAudio).toBe(0);

    // Toggling reduced-motion back on re-activates.
    p.setReducedMotion(false);
    expect(p.bypass()).toBe(false);
    expect(p.marker).toBe(1);
  });

  it('(c) quality.stepDown disables bloom first (before the cheaper overlay passes)', () => {
    const p = makePipeline();
    p.setMaterial('bloom');
    p.setRegister('signal');
    expect(p.quality.level()).toBe(3);
    expect(p.bloomActive).toBe(true); // top rung only

    // Step down to 2: bloom is the first thing to drop; the signal overlay + grade survive.
    p.quality.stepDown();
    expect(p.quality.level()).toBe(2);
    expect(p.bloomActive).toBe(false);
    expect(p.signalActive).toBe(true);
    expect(p.marker).toBe(1);

    // Step down to 1: the signal overlay + rgbshift drop, the tone grade remains.
    p.quality.stepDown();
    expect(p.quality.level()).toBe(1);
    expect(p.signalActive).toBe(false);
    expect(p.rgbShiftActive).toBe(false);
    expect(p.marker).toBe(1);

    // Step down to 0: the grade deactivates too (marker back to the no-op value).
    p.quality.stepDown();
    expect(p.quality.level()).toBe(0);
    expect(p.marker).toBe(0);

    // Floor: stepDown at level 0 is inert; stepUp recovers in reverse order.
    p.quality.stepDown();
    expect(p.quality.level()).toBe(0);
    p.quality.stepUp();
    p.quality.stepUp();
    p.quality.stepUp();
    expect(p.quality.level()).toBe(3);
    expect(p.bloomActive).toBe(true); // re-enabled only when back on the top rung
  });

  it('(d) the register grade shifts the tone uniform per register', () => {
    const p = makePipeline();
    p.setMaterial('bloom'); // active

    p.setRegister('signal');
    expect(p.tone).toEqual(REGISTER_TONES.signal);
    p.setRegister('growth');
    expect(p.tone).toEqual(REGISTER_TONES.growth);
    p.setRegister('place');
    expect(p.tone).toEqual(REGISTER_TONES.place);

    // Each register has a distinct grade (the three registers differ from one another).
    const [sig, gro, pla] = [REGISTER_TONES.signal, REGISTER_TONES.growth, REGISTER_TONES.place];
    expect(JSON.stringify(sig)).not.toBe(JSON.stringify(gro));
    expect(JSON.stringify(gro)).not.toBe(JSON.stringify(pla));

    // When the pipeline is bypassed, the tone uniforms are reset to neutral regardless of register.
    p.setRegister('growth');
    p.setMaterial('default');
    expect(p.marker).toBe(0);
    expect(p.tone).toEqual([0, 0, 0]);
  });

  it('resizes and disposes without throwing', () => {
    const p = makePipeline();
    p.setMaterial('bloom');
    p.setSize(128, 96);
    p.dispose();
    // post-dispose config calls are inert, not fatal.
    expect(() => p.setMaterial('bloom')).not.toThrow();
    expect(() => p.setReducedMotion(true)).not.toThrow();
  });
});
