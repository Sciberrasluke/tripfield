import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Mesh, PlaneGeometry, ShaderMaterial } from 'three';
import { WORLD_FRAGMENTS, WORLD_VERTEX } from '../src/render/worlds/glsl';
import {
  WORLD_IDS,
  WORLD_PARAM_DEFAULTS,
  WORLD_UNIFORMS,
  WorldLayer,
  type WorldAudio,
  type WorldCamera,
  type WorldId,
  type WorldParams,
} from '../src/render/worlds/worlds';

/** The eight ids promised by docs/2026-12-29-phase1b-worlds.md (SIGNAL, GROWTH, PLACE). */
const EXPECTED_IDS: WorldId[] = [
  'ikedaTunnel', 'asciiVoid', 'vectorStorm', 'mycelialBloom',
  'deepField', 'particleOcean', 'terraIncognita', 'auroraFront',
];

const PARAMS: WorldParams = { seed: 7, energy: 0.6, density: 0.55, speed: 1.2, palette: 2, complexity: 0.7 };
const AUDIO: WorldAudio = { level: 0.4, bass: 0.5, high: 0.3, beat: 0.2 };
const CAMERA: WorldCamera = { az: 24, pol: -12 };

/** Everything after the prelude's uniform block: the world body + shared helpers. */
function bodyOf(shader: string): string {
  const marker = 'uniform float uCamPol;';
  const at = shader.indexOf(marker);
  expect(at, 'shader declares uCamPol').toBeGreaterThan(-1);
  return shader.slice(at + marker.length);
}

function materialOf(layer: WorldLayer): ShaderMaterial {
  const mat = layer.mesh.material;
  expect(mat).toBeInstanceOf(ShaderMaterial);
  return mat as ShaderMaterial;
}

function makeParams(over: Partial<WorldParams> = {}): WorldParams {
  return { ...PARAMS, ...over };
}

describe('worlds module contract', () => {
  it('exports the eight world ids with one fragment shader each', () => {
    expect([...WORLD_IDS]).toEqual(EXPECTED_IDS);
    expect(new Set(WORLD_IDS).size).toBe(8);
    expect(Object.keys(WORLD_FRAGMENTS).sort()).toEqual([...EXPECTED_IDS].sort());
    const sources = WORLD_IDS.map((id) => WORLD_FRAGMENTS[id]);
    for (const src of sources) expect(typeof src).toBe('string');
    expect(new Set(sources).size).toBe(8);
  });

  it('constructs without a WebGL context and configures the quad for full-bleed first render', () => {
    const layer = new WorldLayer();
    const mesh = layer.mesh;
    expect(mesh).toBeInstanceOf(Mesh);
    expect(mesh.geometry).toBeInstanceOf(PlaneGeometry);
    const geo = mesh.geometry as PlaneGeometry;
    expect(geo.parameters.width).toBe(2);
    expect(geo.parameters.height).toBe(2);
    expect(mesh.frustumCulled).toBe(false);
    expect(mesh.renderOrder).toBe(-1000);
    expect(mesh.visible).toBe(true);
    const mat = materialOf(layer);
    expect(mat.depthTest).toBe(false);
    expect(mat.depthWrite).toBe(false);
    expect(layer.world).toBe('ikedaTunnel');
    layer.dispose();
  });

  it('vertex shader writes clip space directly and derives aspect from the projection matrix', () => {
    const src = WORLD_VERTEX;
    expect(src).toContain('gl_Position = vec4(position.xy, 0.0, 1.0);');
    expect(src).toContain('varying vec2 vUv;');
    expect(src).toContain('projectionMatrix');
    expect(src).not.toContain('modelViewMatrix');
    expect(src).not.toContain('gl_Position = projectionMatrix');
    // Every world material uses that exact vertex stage.
    const layer = new WorldLayer();
    for (const id of WORLD_IDS) {
      layer.setWorld(id, PARAMS);
      const mat = materialOf(layer);
      expect(mat.vertexShader).toBe(WORLD_VERTEX);
      expect(mat.fragmentShader).toBe(WORLD_FRAGMENTS[id]);
      expect(mat.depthTest).toBe(false);
      expect(mat.depthWrite).toBe(false);
    }
    layer.dispose();
  });

  it('every fragment shader is GLSL1 three-ShaderMaterial style with all uniforms declared and used', () => {
    for (const id of WORLD_IDS) {
      const src = WORLD_FRAGMENTS[id];
      expect(src.length, id).toBeGreaterThan(1500);
      expect(src, id).toContain('precision highp float;');
      expect(src, id).toContain('varying vec2 vUv;');
      expect(src, id).toContain('varying float vAspect;');
      expect(src, id).toContain('void main()');
      expect(src, id).toContain('gl_FragColor');
      for (const name of WORLD_UNIFORMS) {
        const decl = name === 'uInk' || name === 'uAccent' ? 'vec3' : 'float';
        expect(src, `${id} declares ${name}`).toContain(`uniform ${decl} ${name};`);
        // The world body itself must react to the uniform (not just the shared grade).
        expect(bodyOf(src), `${id} uses ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
      }
      // GLSL1 only: no GLSL3 / ES3 syntax that three's default (non-GLSL3) material would reject.
      expect(src, id).not.toContain('#version');
      expect(src, id).not.toContain('texture(');
      expect(src, id).not.toMatch(/\bin\s+(vec|float)\b/);
      expect(src, id).not.toMatch(/\bout\s+(vec|float)\b/);
      expect(src, id).not.toContain('layout(');
      expect(src, id).not.toMatch(/\buniform\s+\w+\s+\w+\[\d+\]/);
      // Balanced delimiters catch truncated/pasted shader text without a GPU.
      const count = (ch: string): number => src.split(ch).length - 1;
      expect(count('{'), `${id} braces`).toBe(count('}'));
      expect(count('('), `${id} parens`).toBe(count(')'));
    }
  });

  it('keeps every loop bounded and raymarch step counts under 96', () => {
    for (const id of WORLD_IDS) {
      const src = WORLD_FRAGMENTS[id];
      const loops = src.match(/for\s*\(/g) ?? [];
      const parsed = [...src.matchAll(/for\s*\(\s*int\s+(\w+)\s*=\s*0;\s*\1\s*<\s*(\d+);\s*\1\+\+\s*\)/g)];
      expect(parsed.length, `${id} constant-bounded loops`).toBe(loops.length);
      expect(src, `${id} no while loops`).not.toMatch(/\bwhile\s*\(/);
      for (const m of parsed) {
        const bound = Number(m[2]);
        expect(bound, `${id} loop bound`).toBeGreaterThan(0);
        expect(bound, `${id} loop bound`).toBeLessThanOrEqual(96);
      }
      expect(src.length).toBeGreaterThan(parsed.length * 100);
    }
  });
});

describe('WorldLayer runtime API', () => {
  it('setWorld accepts every id, binds a cached ShaderMaterial per id, and never leaks uniforms', () => {
    const layer = new WorldLayer();
    const first = materialOf(layer);
    const seen = new Map<WorldId, ShaderMaterial>();
    for (const id of WORLD_IDS) {
      layer.setWorld(id, makeParams({ seed: 3 }));
      const mat = materialOf(layer);
      expect(mat, id).toBeInstanceOf(ShaderMaterial);
      expect(layer.world).toBe(id);
      expect(mat.fragmentShader).toBe(WORLD_FRAGMENTS[id]);
      seen.set(id, mat);
    }
    // eight distinct cached materials, all added to the quad's parent-less mesh
    expect(new Set(seen.values()).size).toBe(8);
    expect(seen.get('ikedaTunnel')).toBe(first);
    // switching back reuses the cached material rather than compiling a new one
    layer.setWorld('auroraFront', PARAMS);
    const again = materialOf(layer);
    expect(again).toBe(seen.get('auroraFront'));
    layer.setWorld('ikedaTunnel', PARAMS);
    expect(materialOf(layer)).toBe(first);
    // shared uniform record: one update() feeds whichever material is bound
    for (const mat of seen.values()) expect(mat.uniforms.uTime).toBe(first.uniforms.uTime);
    layer.dispose();
  });

  it('setWorld clamps and sanitises params, and falls back for an unknown id', () => {
    const layer = new WorldLayer();
    const mat = materialOf(layer);
    layer.setWorld('deepField', { seed: 1234, energy: 2, density: -1, speed: 0.01, palette: 9, complexity: 1.5 });
    expect(mat.uniforms.uSeed.value).toBe(237); // wrapped into 0..997
    expect(mat.uniforms.uEnergy.value).toBe(1);
    expect(mat.uniforms.uDensity.value).toBe(0);
    expect(mat.uniforms.uSpeed.value).toBe(0.1);
    expect(mat.uniforms.uPalette.value).toBe(1); // wrapped to an 8-scheme index
    expect(mat.uniforms.uComplexity.value).toBe(1);

    layer.setWorld('vectorStorm', { seed: -4, energy: 0.25, density: 0.5, speed: 9, palette: -1, complexity: -0.5 });
    expect(mat.uniforms.uSeed.value).toBe(993);
    expect(mat.uniforms.uSpeed.value).toBe(4);
    expect(mat.uniforms.uPalette.value).toBe(7);
    expect(mat.uniforms.uComplexity.value).toBe(0);

    layer.setWorld(EXPECTED_IDS[0], PARAMS);
    const before = materialOf(layer);
    layer.setWorld('notAWorld' as WorldId, PARAMS);
    expect(layer.world).toBe('ikedaTunnel');
    expect(materialOf(layer)).toBe(before);
    layer.dispose();
  });

  it('starts from the documented default params and updates every uniform from update()', () => {
    const layer = new WorldLayer();
    const mat = materialOf(layer);
    expect(mat.uniforms.uSeed.value).toBe(WORLD_PARAM_DEFAULTS.seed);
    expect(mat.uniforms.uEnergy.value).toBe(WORLD_PARAM_DEFAULTS.energy);
    expect(mat.uniforms.uDensity.value).toBe(WORLD_PARAM_DEFAULTS.density);
    expect(mat.uniforms.uSpeed.value).toBe(WORLD_PARAM_DEFAULTS.speed);
    expect(mat.uniforms.uPalette.value).toBe(WORLD_PARAM_DEFAULTS.palette);
    expect(mat.uniforms.uComplexity.value).toBe(WORLD_PARAM_DEFAULTS.complexity);

    // safe before setWorld
    layer.update(1.5, AUDIO, CAMERA);
    layer.update(2.25, { level: 0.4, bass: 0.5, high: 0.3, beat: 0.2 }, { az: 24, pol: -12 });
    expect(mat.uniforms.uTime.value).toBe(2.25);
    expect(mat.uniforms.uLevel.value).toBeCloseTo(0.4, 10);
    expect(mat.uniforms.uBass.value).toBeCloseTo(0.5, 10);
    expect(mat.uniforms.uHigh.value).toBeCloseTo(0.3, 10);
    expect(mat.uniforms.uBeat.value).toBeCloseTo(0.2, 10);
    expect(mat.uniforms.uCamAz.value).toBe(24);
    expect(mat.uniforms.uCamPol.value).toBe(-12);

    // audio is clamped to 0..1, non-finite values never reach the shader
    layer.update(Number.NaN, { level: 5, bass: -2, high: Number.POSITIVE_INFINITY, beat: 0.5 }, { az: Number.NaN, pol: 3 });
    expect(mat.uniforms.uTime.value).toBe(0);
    expect(mat.uniforms.uLevel.value).toBe(1);
    expect(mat.uniforms.uBass.value).toBe(0);
    expect(mat.uniforms.uHigh.value).toBe(0);
    expect(mat.uniforms.uBeat.value).toBe(0.5);
    expect(mat.uniforms.uCamAz.value).toBe(0);
    expect(mat.uniforms.uCamPol.value).toBe(3);

    // the uniform record is exactly the contract names (incl. ART_STYLES uInk/uAccent)
    for (const name of WORLD_UNIFORMS) expect(mat.uniforms[name], name).toBeDefined();
    expect(Object.keys(mat.uniforms).sort()).toEqual([...WORLD_UNIFORMS].sort());
    layer.dispose();
  });

  it('setVisible toggles the mesh visibility', () => {
    const layer = new WorldLayer();
    layer.setVisible(false);
    expect(layer.mesh.visible).toBe(false);
    layer.setVisible(true);
    expect(layer.mesh.visible).toBe(true);
    layer.setVisible(0 as unknown as boolean);
    expect(layer.mesh.visible).toBe(false);
    layer.dispose();
  });

  it('dispose frees the geometry and every cached material once, detaches the quad, and is safe to repeat', () => {
    const layer = new WorldLayer();
    let geoDisposed = 0;
    let matDisposed = 0;
    layer.mesh.geometry.addEventListener('dispose', () => { geoDisposed++; });
    for (const id of WORLD_IDS) {
      layer.setWorld(id, PARAMS);
      materialOf(layer).addEventListener('dispose', () => { matDisposed++; });
    }
    layer.dispose();
    expect(geoDisposed).toBe(1);
    expect(matDisposed).toBe(8);

    // idempotent; post-dispose calls are no-ops and never throw or allocate
    const bound = materialOf(layer);
    layer.dispose();
    expect(geoDisposed).toBe(1);
    expect(matDisposed).toBe(8);
    expect(() => {
      layer.setWorld('particleOcean', PARAMS);
      layer.update(3, AUDIO, CAMERA);
      layer.setVisible(true);
    }).not.toThrow();
    expect(materialOf(layer)).toBe(bound);
    expect(layer.world).toBe('auroraFront');
  });

  it('keeps the world sources free of DOM, network, storage and console APIs', () => {
    const dir = 'src/render/worlds';
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(3);
    const forbidden = /(?:\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\s*\(|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.|window\.|\bconsole\.|\bnew Function\b|\beval\s*\()/;
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, `${f} avoids DOM/network/storage/console`).not.toMatch(forbidden);
    }
  });
});
