import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {
  FX_DEFAULTS, FX_DURATION, FX_MODES, FX_SHADER, FX_UNIFORMS,
  applyFxState, createFxUniforms,
} from '../src/render/post/fx';

/** Phase 1D authored event-move slate: zoomThrough / displacementReveal / chromaticPunch. */
const SRC = readFileSync('src/render/post/fx.ts', 'utf8');
const VERT = FX_SHADER.vertexShader;
const FRAG = FX_SHADER.fragmentShader;

const REQUIRED = [
  'tDiffuse', 'uTime', 'uActive', 'uStrength', 'uMode', 'uProgress',
  'uLevel', 'uBass', 'uHigh', 'uBeat', 'uSeed',
] as const;

const IDENTITY_RE = /if\s*\(\s*uActive\s*<\s*0\.5\s*\)\s*\{\s*gl_FragColor\s*=\s*texture2D\(tDiffuse,\s*vUv\)\s*;\s*return\s*;\s*\}/;

describe('Phase 1D authored screen FX (src/render/post/fx.ts)', () => {
  it('is a ShaderPass-shaped RegisterShader with vertex + fragment source', () => {
    expect(FX_SHADER.name).toBe('FxAuthoredMoves');
    expect(typeof VERT).toBe('string');
    expect(typeof FRAG).toBe('string');
    expect(VERT).toContain('varying vec2 vUv;');
    expect(VERT).toContain('gl_Position = vec4(position.xy, 0.0, 1.0);');
    expect(FRAG).toMatch(/^\s*precision highp float;/);
    expect(FRAG).toContain('varying vec2 vUv;');
    expect(FRAG).toContain('gl_FragColor');
    expect(FRAG).not.toContain('#version');
    expect(FRAG).not.toContain('#include');
  });

  it('declares every required uniform in both the JS object and the GLSL', () => {
    for (const name of REQUIRED) {
      expect(FX_SHADER.uniforms, `${name} in FX_SHADER.uniforms`).toHaveProperty(name);
      const decl = name === 'tDiffuse' ? 'sampler2D' : 'float';
      expect(FRAG, `${name} declared in GLSL`).toMatch(new RegExp(`uniform\\s+${decl}\\s+${name}\\s*;`));
    }
    expect([...FX_UNIFORMS]).toEqual([...REQUIRED]);
    expect(Object.keys(FX_SHADER.uniforms)).toEqual([...REQUIRED]);
  });

  it('is an EXACT identity when uActive < 0.5 before any effect', () => {
    expect(FRAG.match(IDENTITY_RE)).not.toBeNull();
    expect(FRAG.match(new RegExp(IDENTITY_RE.source, 'g'))).toHaveLength(1);
    const mainStart = FRAG.indexOf('void main()');
    const body = FRAG.slice(FRAG.indexOf('{', mainStart) + 1);
    const identityAt = body.search(IDENTITY_RE);
    const between = body.slice(0, identityAt).replace(/\/\/[^\n]*/g, '').trim();
    expect(between).toBe('');
  });

  it('has no tacky preset FX: no slice shear, glitch blocks, strobe, posterise or negative flash', () => {
    const src = SRC.toLowerCase();
    for (const banned of ['slice shear', 'block dropout', 'negative frame', 'posterise', 'strobe', 'uPalette']) {
      expect(src, banned).not.toContain(banned);
    }
    expect(FRAG).not.toMatch(/shearAmp|bandY|bandKick/);
  });

  it('implements the three authored moves with trimmed durations', () => {
    expect([...FX_MODES]).toEqual(['off', 'zoomThrough', 'displacementReveal', 'chromaticPunch']);
    expect(Object.keys(FX_DURATION)).toEqual(['1', '2', '3']);
    expect(FX_DURATION[1]).toBeGreaterThanOrEqual(0.25);
    expect(FX_DURATION[1]).toBeLessThanOrEqual(0.45);
    expect(FRAG).toContain('mode > 0.5 && mode < 1.5');
    expect(FRAG).toContain('mode > 1.5 && mode < 2.5');
    expect(FRAG).toContain('mode > 2.5');
    // envelope is an eased 0->1->0 accent across progress, not a constant
    expect(FRAG).toContain('sin(p * 3.14159265)');
    expect(FRAG).toContain('float ease');
    // radial zoom blur samples and fbm displacement present
    expect(FRAG).toContain('for (int i = 0; i < 8; i++)');
    expect(FRAG).toContain('fbm3(');
    expect(FRAG).toContain('chromaAt(');
  });

  it('is pure: no console/DOM/three runtime import', () => {
    expect(SRC).not.toMatch(/\bconsole\b|\bdocument\b|\bwindow\b|\blocalStorage\b|\bsessionStorage\b/);
    expect(SRC).not.toMatch(/\bfetch\s*\(/);
    expect(SRC).toMatch(/^import type \{ RegisterShader \} from '\.\/shaders';$/m);
    expect(SRC).not.toMatch(/^import .* from 'three/m);
  });

  it('createFxUniforms() returns fresh inert state with expected defaults', () => {
    const a = createFxUniforms();
    const b = createFxUniforms();
    expect(a).toEqual({
      tDiffuse: { value: null }, uTime: { value: 0 }, uActive: { value: 0 }, uStrength: { value: 1 },
      uMode: { value: 0 }, uProgress: { value: 0 }, uLevel: { value: 0 }, uBass: { value: 0 },
      uHigh: { value: 0 }, uBeat: { value: 0 }, uSeed: { value: 1 },
    });
    expect(Object.keys(a)).toEqual([...FX_UNIFORMS]);
    expect(FX_DEFAULTS.active).toBe(false);
    expect(FX_DEFAULTS.mode).toBe(0);
    expect(a).not.toBe(b);
    for (const key of FX_UNIFORMS) {
      expect(a[key], `${key} fresh`).not.toBe(b[key]);
      expect(a[key], `${key} not FX_SHADER`).not.toBe(FX_SHADER.uniforms[key]);
    }
    expect(FX_SHADER.uniforms).toEqual(createFxUniforms());
  });

  it('applyFxState clamps audio, quantises active, wraps mode, leaves tDiffuse alone', () => {
    const u = createFxUniforms();
    u.tDiffuse.value = 'rt';
    applyFxState(u, { active: true, time: 12.5, strength: 0.8, mode: 2, progress: 0.4, level: 0.4, bass: 0.3, high: 0.2, beat: 0.1, seed: 7 });
    expect(u.uActive.value).toBe(1);
    expect(u.uTime.value).toBe(12.5);
    expect(u.uStrength.value).toBe(0.8);
    expect(u.uMode.value).toBe(2);
    expect(u.uProgress.value).toBe(0.4);
    expect(u.uBass.value).toBe(0.3);
    expect(u.uSeed.value).toBe(7);
    expect(u.tDiffuse.value).toBe('rt');
    applyFxState(u, { active: false, strength: 4, progress: 3, level: 2, bass: -1, high: Number.NaN, beat: Number.POSITIVE_INFINITY });
    expect(u.uActive.value).toBe(0);
    expect(u.uStrength.value).toBe(1);
    expect(u.uProgress.value).toBe(1);
    expect(u.uBass.value).toBe(0);
    expect(u.uHigh.value).toBe(0);
    applyFxState(u, { mode: FX_MODES.length + 1 });
    expect(u.uMode.value).toBe(1);
    applyFxState(u, { time: 5 });
    applyFxState(u, { time: Number.NaN, seed: Number.NaN });
    expect(u.uTime.value).toBe(5);
    expect(u.uSeed.value).toBe(7);
  });

  it('is accepted by ShaderPass with isolated uniforms and stays loop-free/cheap', () => {
    const pass = new ShaderPass(FX_SHADER);
    for (const name of REQUIRED) expect(pass.uniforms).toHaveProperty(name);
    pass.uniforms.uActive.value = 1;
    expect(FX_SHADER.uniforms.uActive.value).toBe(0);
    expect(FRAG).not.toMatch(/\bwhile\s*\(/);
    const fetches = FRAG.match(/texture2D\(/g) ?? [];
    expect(fetches.length).toBeLessThanOrEqual(16);
  });
});
