import { AdditiveBlending, Color, NormalBlending, ShaderMaterial, Vector2, type Texture } from 'three';
import { GLYPH_CHARS, GLYPH_COLS, GLYPH_ROWS } from './glyphs';

/**
 * Art marks. Points switch glyph via uGlyph (0 disc, 1 ring, 2 diamond, 3 plus) and both
 * materials carry a travelling wave (uWaveAmp/uWaveSpeed/uPhase), a grain/dither texture mode
 * (uTex) and a screen-space dissolve (uFade 0..1 with uFadeOn) used for seamless art-type
 * cross-transitions. Do not declare `position`; Three declares built-in attributes.
 */
const DISSOLVE = `
  float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float dissolveAlpha(float fade, vec3 wpos){
    vec2 cell = floor(gl_FragCoord.xy / 7.0) + floor(wpos.xz * 22.0) + floor(wpos.y * 17.0);
    float n = hash21(cell);
    return smoothstep(n * 0.85 - 0.10, n * 0.85 + 0.10, fade * 1.4 - 0.2);
  }
  float grain(float t, float mode){
    float g = hash21(floor(gl_FragCoord.xy * 0.5) + floor(t * 24.0));
    if (mode > 1.5) return 1.0 - 0.28 * step(0.5, fract(gl_FragCoord.y * 0.5));
    if (mode > 0.5) return 0.84 + 0.28 * g;
    return 1.0;
  }
`;

export function makePointMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uCutoff: { value: Infinity }, uReveal: { value: 0 }, uScale: { value: 1 },
      uInk: { value: new Color('#ECEAE4') }, uAcid: { value: new Color('#C8FF1E') },
      uShift: { value: new Vector2(0, 0) }, uResolution: { value: new Vector2(1, 1) }, uDepthMode: { value: 0 },
      uAudio: { value: 0 }, uBass: { value: 0 }, uHigh: { value: 0 }, uBeat: { value: 0 }, uTime: { value: 0 },
      uGlyph: { value: 0 }, uStyle: { value: 0 }, uWaveAmp: { value: 0.16 }, uWaveSpeed: { value: 1.15 }, uPhase: { value: 0 },
      uTex: { value: 0 }, uFade: { value: 1 }, uFadeOn: { value: 0 }, uBuild: { value: 1 }, uCamDist: { value: 1 }, uRange: { value: 1 },
      uSpin: { value: 0 }, uGrow: { value: 0 }, uDrift: { value: 0 }, uBob: { value: 0 },
    },
    vertexShader: `
      attribute float aBright; attribute float aAccent; attribute float aTime; attribute float aOrder; attribute vec3 aPivot;
      uniform float uSpin; uniform float uGrow; uniform float uDrift; uniform float uBob;
      uniform float uCutoff; uniform float uReveal; uniform float uScale;
      uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat; uniform float uTime; uniform float uGlyph;
      uniform float uWaveAmp; uniform float uWaveSpeed; uniform float uPhase; uniform float uBuild;
      uniform vec2 uShift; uniform vec2 uResolution; uniform float uDepthMode;
      varying float vB; varying float vA; varying vec3 vWpos; varying float vDepth;
      void main(){
        float on = mix(1.0, step(aTime, uCutoff), uReveal);
        float bArg = uBuild * 1.015 - aOrder;
        float appear = smoothstep(0.0, 0.015, bArg);
        // Phase 1I per-art-type whole-object motion: grouped by aTime, pivoted on the object
        // centre (aPivot). Anchored forms (uDrift/uBob = 0) only spin/grow on the spot.
        float sd = fract(sin(aTime * 0.000017) * 43758.5453);
        float lifeT = fract(uTime * (0.026 + 0.012 * sd) + sd * 5.3);
        float life = smoothstep(0.0, 0.16, lifeT) * smoothstep(1.0, 0.80, lifeT);
        vec3 p = position;
        float relSpin = sin(uTime * (0.35 + 0.22 * sd) + sd * 6.2831) * uSpin;
        if (abs(relSpin) > 0.00001) {
          vec3 loc = p - aPivot;
          float cs = cos(relSpin), sn = sin(relSpin);
          loc.xz = mat2(cs, -sn, sn, cs) * loc.xz;
          p = aPivot + loc;
        }
        float growPulse = 1.0 + uGrow * (0.55 * smoothstep(0.0, 0.4, lifeT) - 0.45 * smoothstep(0.72, 1.0, lifeT) + 0.12 * sin(uTime * 0.4 + sd * 11.0));
        p = aPivot + (p - aPivot) * growPulse;
        p.x += uDrift * sin(uTime * (0.35 + 0.20 * sd) + sd * 9.0);
        p.z += uDrift * cos(uTime * (0.30 + 0.22 * sd) + sd * 7.0);
        p.y += uBob * sin(uTime * (0.40 + 0.30 * sd) + sd * 17.0);
        float lifeVis = 0.55 + 0.45 * life;
        float wave = (1.0 - uWaveAmp) + uWaveAmp * sin(uTime * uWaveSpeed + uPhase + p.x * 6.0 + p.z * 4.5 + p.y * 3.0);
        vB = aBright * on * appear * lifeVis * (1.0 + 0.35 * (1.0 - appear)) * wave * (1.0 + 0.38 * uAudio + 0.42 * uBass + 0.22 * uHigh + 0.68 * uBeat); vA = aAccent;
        vWpos = p;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vDepth = -mv.z;
        float glyph = uGlyph > 0.5 && uGlyph < 1.5 ? 1.16 : (uGlyph > 1.5 && uGlyph < 2.5 ? 1.05 : (uGlyph > 2.5 ? 0.96 : 1.0));
        gl_PointSize = uScale * glyph * (5.0 + 9.0 * aAccent) * (0.25 + aBright) * (0.3 + 0.7 * appear) * (0.4 + 0.6 * life) * (1.0 + 0.55 * uAudio + 0.55 * uBass + 0.25 * uHigh + 0.7 * uBeat);
        gl_Position = projectionMatrix * mv;
        float depth = 0.0;
        if (uDepthMode > 1.5) depth = clamp(p.y / 0.53, -1.0, 1.0);
        else if (uDepthMode > 0.5) depth = clamp(p.y / 0.12, -1.0, 1.0);
        gl_Position.xy += vec2(2.0 * uShift.x / uResolution.x, -2.0 * uShift.y / uResolution.y) * gl_Position.w * depth;
      }`,
    fragmentShader: `
      uniform vec3 uInk; uniform vec3 uAcid; uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat; uniform float uGlyph;
      uniform float uTex; uniform float uTime; uniform float uFade; uniform float uFadeOn; uniform float uCamDist; uniform float uRange;
      varying float vB; varying float vA; varying vec3 vWpos; varying float vDepth;
      ${DISSOLVE}
      void main(){
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        float a = smoothstep(0.5, 0.05, d);
        // Strong beats flip the glyph for a pulse so symbols visibly change with the music.
        float g = uBeat > 0.55 ? mod(uGlyph + 1.0, 4.0) : uGlyph;
        if (g > 0.5 && g < 1.5) {
          float ring = smoothstep(0.50, 0.40, d) * smoothstep(0.12, 0.24, d);
          a = max(ring, 0.16 * smoothstep(0.36, 0.04, d));
        } else if (g > 1.5 && g < 2.5) {
          float dia = abs(p.x) + abs(p.y);
          float edge = smoothstep(0.50, 0.40, dia) * smoothstep(0.10, 0.22, dia);
          a = max(edge, 0.30 * smoothstep(0.28, 0.04, dia));
        } else if (g > 2.5) {
          float bar = min(abs(p.x), abs(p.y));
          float plus = smoothstep(0.14, 0.07, bar) * smoothstep(0.52, 0.40, max(abs(p.x), abs(p.y)));
          a = max(plus, 0.42 * smoothstep(0.30, 0.04, d));
        }
        float fadeA = 1.0;
        if (uFadeOn > 0.001) fadeA = dissolveAlpha(uFade, vWpos);
        float tex = 1.0;
        if (uTex > 0.25) tex = grain(uTime + vWpos.x * 0.3, uTex);
        vec3 col = mix(uInk, uAcid, vA);
        col = mix(col, uAcid, clamp(0.30 * uAudio + 0.38 * uBass + 0.20 * uHigh + 0.58 * uBeat, 0.0, 0.8));
        col *= 1.0 + 0.28 * uAudio + 0.26 * uBass + 0.16 * uHigh + 0.42 * uBeat;
        col = mix(col, vec3(1.0), clamp(0.06 * uHigh + 0.12 * uBeat, 0.0, 0.22));
        float gamma = 1.0 - clamp(0.16 * uAudio + 0.10 * uBass + 0.14 * uBeat + 0.06 * uHigh, 0.0, 0.28);
        col = pow(max(col, vec3(0.0)), vec3(gamma));
        // Depth grade: near geometry is brighter, more saturated and lower-gamma; far geometry
        // drops toward dim, desaturated tones so overlapping layers separate in 3D.
        float depthN = clamp((vDepth - max(0.001, uCamDist - uRange)) / max(0.001, 2.0 * uRange), 0.0, 1.0);
        float nearF = 1.0 - depthN;
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(luma), col, mix(0.32, 1.34, nearF));
        col *= mix(0.46, 1.24, nearF);
        col = pow(max(col, vec3(0.0)), vec3(gamma * mix(1.3, 0.86, nearF)));
        gl_FragColor = vec4(col, a * vB * fadeA * tex);
      }`,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  });
}

/** Line material: coiled light wave, optional grain/dither, and the same dissolve transition. */
export function makeLineMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uCutoff: { value: Infinity }, uReveal: { value: 0 },
      uInk: { value: new Color('#ECEAE4') }, uAcid: { value: new Color('#C8FF1E') },
      uShift: { value: new Vector2(0, 0) }, uResolution: { value: new Vector2(1, 1) }, uDepthMode: { value: 0 },
      uAudio: { value: 0 }, uBass: { value: 0 }, uHigh: { value: 0 }, uBeat: { value: 0 }, uTime: { value: 0 },
      uStyle: { value: 0 }, uWaveAmp: { value: 0.16 }, uWaveSpeed: { value: 1.15 }, uPhase: { value: 0 },
      uTex: { value: 0 }, uFade: { value: 1 }, uFadeOn: { value: 0 }, uBuild: { value: 1 }, uCamDist: { value: 1 }, uRange: { value: 1 },
      uSpin: { value: 0 }, uGrow: { value: 0 }, uDrift: { value: 0 }, uBob: { value: 0 },
    },
    vertexShader: `
      attribute float aBright; attribute float aAccent; attribute float aTime; attribute float aOrder; attribute float aU; attribute vec3 aStart; attribute vec3 aPivot;
      uniform float uSpin; uniform float uGrow; uniform float uDrift; uniform float uBob;
      uniform float uCutoff; uniform float uReveal;
      uniform vec2 uShift; uniform vec2 uResolution; uniform float uDepthMode;
      uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat; uniform float uTime; uniform float uStyle;
      uniform float uWaveAmp; uniform float uWaveSpeed; uniform float uPhase; uniform float uBuild;
      varying float vB; varying float vA; varying vec3 vWpos; varying float vDepth;
      void main(){
        float on = mix(1.0, step(aTime, uCutoff), uReveal);
        // Procedural build: every segment draws from its start point to its end in buffer
        // order, so stems, leaves and flowers literally plot themselves line by line.
        float grow = clamp((uBuild * 1.015 - aOrder) / 0.015, 0.0, 1.0);
        float appear = smoothstep(0.0, 0.22, grow);
        // Phase 1I per-art-type whole-object motion, pivoted per object (aPivot) and grouped by ride.
        float sd = fract(sin(aTime * 0.000017) * 43758.5453);
        float lifeT = fract(uTime * (0.026 + 0.012 * sd) + sd * 5.3);
        float life = smoothstep(0.0, 0.16, lifeT) * smoothstep(1.0, 0.80, lifeT);
        vec3 pos = aU > 0.5 ? mix(aStart, position, grow) : position;
        float relSpin = sin(uTime * (0.33 + 0.22 * sd) + sd * 6.2831) * uSpin;
        if (abs(relSpin) > 0.00001) {
          vec3 loc = pos - aPivot;
          float cs = cos(relSpin), sn = sin(relSpin);
          loc.xz = mat2(cs, -sn, sn, cs) * loc.xz;
          pos = aPivot + loc;
        }
        float growPulse = 1.0 + uGrow * (0.55 * smoothstep(0.0, 0.4, lifeT) - 0.45 * smoothstep(0.72, 1.0, lifeT) + 0.12 * sin(uTime * 0.4 + sd * 11.0));
        pos = aPivot + (pos - aPivot) * growPulse;
        pos.x += uDrift * sin(uTime * (0.35 + 0.20 * sd) + sd * 9.0);
        pos.z += uDrift * cos(uTime * (0.30 + 0.22 * sd) + sd * 7.0);
        pos.y += uBob * sin(uTime * (0.40 + 0.30 * sd) + sd * 17.0);
        float lifeVis = 0.55 + 0.45 * life;
        float wave = (1.0 - uWaveAmp) + uWaveAmp * sin(uTime * uWaveSpeed + uPhase + pos.x * 5.0 + pos.z * 4.0 + pos.y * 4.0 + uStyle * 1.9);
        vB = aBright * on * appear * lifeVis * (1.0 + 0.35 * (1.0 - grow)) * wave * (1.0 + 0.38 * uAudio + 0.42 * uBass + 0.22 * uHigh + 0.68 * uBeat); vA = aAccent;
        vWpos = pos;
        vec4 mvL = modelViewMatrix * vec4(pos, 1.0);
        vDepth = -mvL.z;
        gl_Position = projectionMatrix * mvL;
        float depth = 0.0;
        if (uDepthMode > 1.5) depth = clamp(pos.y / 0.53, -1.0, 1.0);
        else if (uDepthMode > 0.5) depth = clamp(pos.y / 0.12, -1.0, 1.0);
        gl_Position.xy += vec2(2.0 * uShift.x / uResolution.x, -2.0 * uShift.y / uResolution.y) * gl_Position.w * depth;
      }`,
    fragmentShader: `
      uniform vec3 uInk; uniform vec3 uAcid; uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat; uniform float uStyle; uniform float uTime;
      uniform float uWaveAmp; uniform float uTex; uniform float uFade; uniform float uFadeOn; uniform float uCamDist; uniform float uRange;
      varying float vB; varying float vA; varying vec3 vWpos; varying float vDepth;
      ${DISSOLVE}
      void main(){
        float amp = uWaveAmp * (1.0 + 0.85 * uBeat + 0.35 * uBass);
        float sp = uTime * (1.15 + 0.22 * uStyle) * (1.0 + 0.18 * uHigh + 0.22 * uBeat);
        float pulse = 1.0 - 0.42 * amp + 0.42 * amp * sin(sp + vWpos.x * 6.5 + vWpos.z * 5.0 - vWpos.y * 3.0);
        float fadeA = 1.0;
        if (uFadeOn > 0.001) fadeA = dissolveAlpha(uFade, vWpos);
        float tex = 1.0;
        if (uTex > 0.25) tex = grain(uTime + vWpos.x * 0.3, uTex);
        vec3 col = mix(uInk, uAcid, vA);
        col = mix(col, uAcid, clamp(0.28 * uAudio + 0.40 * uBass + 0.20 * uHigh + 0.60 * uBeat, 0.0, 0.8));
        col *= 1.0 + 0.26 * uAudio + 0.26 * uBass + 0.16 * uHigh + 0.40 * uBeat;
        col = mix(col, vec3(1.0), clamp(0.06 * uHigh + 0.12 * uBeat, 0.0, 0.22));
        float gamma = 1.0 - clamp(0.16 * uAudio + 0.10 * uBass + 0.14 * uBeat + 0.06 * uHigh, 0.0, 0.28);
        col = pow(max(col, vec3(0.0)), vec3(gamma));
        // Depth grade: near geometry is brighter, more saturated and lower-gamma; far geometry
        // drops toward dim, desaturated tones so overlapping layers separate in 3D.
        float depthN = clamp((vDepth - max(0.001, uCamDist - uRange)) / max(0.001, 2.0 * uRange), 0.0, 1.0);
        float nearF = 1.0 - depthN;
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(luma), col, mix(0.32, 1.34, nearF));
        col *= mix(0.46, 1.24, nearF);
        col = pow(max(col, vec3(0.0)), vec3(gamma * mix(1.3, 0.86, nearF)));
        gl_FragColor = vec4(col, vB * pulse * fadeA * tex);
      }`,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  });
}


/** Draw the 8×8 glyph atlas (2048×2048, cell 256 px) used by 3D typographic art. */
export function drawGlyphAtlas(target?: HTMLCanvasElement): HTMLCanvasElement {
  const cell = 256;
  const size = cell * GLYPH_COLS;
  const canvas = target && target.width === size && target.height === size ? target : document.createElement('canvas');
  if (canvas.width !== size || canvas.height !== size) { canvas.width = size; canvas.height = size; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  try {
    ctx.font = `600 188px "JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo, monospace`;
  } catch { /* canvas font fallback */ }
  for (let i = 0; i < GLYPH_CHARS.length; i++) {
    const ch = GLYPH_CHARS[i];
    if (ch === ' ') continue;
    const cx = (i % GLYPH_COLS) * cell + cell / 2;
    const cy = Math.floor(i / GLYPH_COLS) * cell + cell * 0.52;
    ctx.fillText(ch, cx, cy);
  }
  return canvas;
}

/** 3D billboard glyph material: samples the atlas, swaps to alternate glyphs on strong beats. */
export function makeGlyphMaterial(atlas: Texture): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uCutoff: { value: Infinity }, uReveal: { value: 0 },
      uInk: { value: new Color('#ECEAE4') }, uAcid: { value: new Color('#C8FF1E') },
      uShift: { value: new Vector2(0, 0) }, uResolution: { value: new Vector2(1, 1) }, uDepthMode: { value: 0 },
      uAudio: { value: 0 }, uBass: { value: 0 }, uHigh: { value: 0 }, uBeat: { value: 0 }, uTime: { value: 0 },
      uWaveAmp: { value: 0.16 }, uWaveSpeed: { value: 1.15 }, uPhase: { value: 0 },
      uTex: { value: 0 }, uFade: { value: 1 }, uFadeOn: { value: 0 }, uAtlas: { value: atlas }, uBuild: { value: 1 }, uCamDist: { value: 1 }, uRange: { value: 1 },
      uSpin: { value: 0 }, uGrow: { value: 0 }, uDrift: { value: 0 }, uBob: { value: 0 },
    },
    vertexShader: `
      attribute vec2 aCorner; attribute float aSize; attribute float aChar; attribute float aAlt; attribute float aOrder;
      attribute float aBright; attribute float aAccent; attribute float aTime; attribute vec3 aPivot;
      uniform float uSpin; uniform float uGrow; uniform float uDrift; uniform float uBob;
      uniform float uCutoff; uniform float uReveal;
      uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat;
      uniform float uTime; uniform float uWaveAmp; uniform float uWaveSpeed; uniform float uPhase; uniform float uBuild;
      uniform vec2 uShift; uniform vec2 uResolution; uniform float uDepthMode;
      varying float vB; varying float vA; varying vec3 vWpos; varying vec2 vUv; varying float vDepth;
      varying float vChar; varying float vAlt; varying float vOn;
      void main(){
        float on = mix(1.0, step(aTime, uCutoff), uReveal);
        float appear = smoothstep(0.0, 0.02, uBuild * 1.02 - aOrder);
        vOn = on;
        // Phase 1I per-art-type whole-object motion for glyphs (pivot per object).
        float sd = fract(sin(aTime * 0.000017) * 43758.5453);
        float lifeT = fract(uTime * (0.026 + 0.012 * sd) + sd * 5.3);
        float life = smoothstep(0.0, 0.16, lifeT) * smoothstep(1.0, 0.80, lifeT);
        vec3 gp = position;
        float relSpin = sin(uTime * (0.33 + 0.22 * sd) + sd * 6.2831) * uSpin;
        if (abs(relSpin) > 0.00001) {
          vec3 loc = gp - aPivot;
          float cs = cos(relSpin), sn = sin(relSpin);
          loc.xz = mat2(cs, -sn, sn, cs) * loc.xz;
          gp = aPivot + loc;
        }
        float growPulse = 1.0 + uGrow * (0.55 * smoothstep(0.0, 0.4, lifeT) - 0.45 * smoothstep(0.72, 1.0, lifeT) + 0.12 * sin(uTime * 0.4 + sd * 11.0));
        gp = aPivot + (gp - aPivot) * growPulse;
        gp.x += uDrift * sin(uTime * (0.35 + 0.20 * sd) + sd * 9.0);
        gp.z += uDrift * cos(uTime * (0.30 + 0.22 * sd) + sd * 7.0);
        gp.y += uBob * sin(uTime * (0.40 + 0.30 * sd) + sd * 17.0);
        float lifeVis = 0.55 + 0.45 * life;
        float wave = (1.0 - uWaveAmp) + uWaveAmp * sin(uTime * uWaveSpeed + uPhase + gp.x * 5.0 + gp.z * 4.0 + gp.y * 3.5);
        vB = aBright * 0.54 * appear * lifeVis * (1.0 + 0.3 * (1.0 - appear)) * wave * (1.0 + 0.35 * uAudio + 0.4 * uBass + 0.2 * uHigh + 0.55 * uBeat);
        vA = aAccent; vWpos = gp; vUv = aCorner * 0.5 + 0.5; vChar = aChar; vAlt = aAlt;
        vec4 mv = modelViewMatrix * vec4(gp, 1.0);
        // Expansion: glyphs grow with bass/beats in world space, scaled per glyph; they type in during the build.
        float sc = aSize * 0.5 * (0.35 + 0.65 * appear) * (0.45 + 0.55 * life) * (1.0 + 0.14 * uAudio + 0.2 * uBass + 0.08 * uHigh + 0.32 * uBeat);
        mv.xy += aCorner * sc;
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
        float depth = 0.0;
        if (uDepthMode > 1.5) depth = clamp(gp.y / 0.53, -1.0, 1.0);
        else if (uDepthMode > 0.5) depth = clamp(gp.y / 0.12, -1.0, 1.0);
        gl_Position.xy += vec2(2.0 * uShift.x / uResolution.x, -2.0 * uShift.y / uResolution.y) * gl_Position.w * depth;
      }`,
    fragmentShader: `
      uniform sampler2D uAtlas;
      uniform vec3 uInk; uniform vec3 uAcid; uniform float uAudio; uniform float uBass; uniform float uHigh; uniform float uBeat; uniform float uTime;
      uniform float uWaveAmp; uniform float uTex; uniform float uFade; uniform float uFadeOn; uniform float uCamDist; uniform float uRange;
      varying float vB; varying float vA; varying vec3 vWpos; varying vec2 vUv; varying float vDepth;
      varying float vChar; varying float vAlt; varying float vOn;
      ${DISSOLVE}
      void main(){
        // Strong beats swap every character for its data-derived alternate glyph.
        float ch = uBeat > 0.55 ? vAlt : vChar;
        vec2 cell = vec2(mod(ch, ${GLYPH_COLS.toFixed(1)}), ${(GLYPH_ROWS - 1).toFixed(1)} - floor(ch / ${GLYPH_COLS.toFixed(1)}));
        vec2 uv = (cell + vec2(0.04) + vUv * 0.92) / vec2(${GLYPH_COLS.toFixed(1)}, ${GLYPH_ROWS.toFixed(1)});
        float mask = smoothstep(0.04, 0.72, texture2D(uAtlas, uv).a);
        float amp = uWaveAmp * (1.0 + 0.8 * uBeat + 0.35 * uBass);
        float pulse = 1.0 - 0.3 * amp + 0.3 * amp * sin(uTime * (1.1 + 0.25 * uHigh) + vWpos.x * 5.5 + vWpos.y * 3.0 - vWpos.z * 4.0);
        float fadeA = 1.0;
        if (uFadeOn > 0.001) fadeA = dissolveAlpha(uFade, vWpos);
        float tex = 1.0;
        if (uTex > 0.25) tex = grain(uTime + vWpos.x * 0.3, uTex);
        vec3 col = mix(uInk, uAcid, vA);
        col = mix(col, uAcid, clamp(0.28 * uAudio + 0.42 * uBass + 0.2 * uHigh + 0.62 * uBeat, 0.0, 0.82));
        col *= 1.0 + 0.28 * uAudio + 0.26 * uBass + 0.16 * uHigh + 0.42 * uBeat;
        col = mix(col, vec3(1.0), clamp(0.06 * uHigh + 0.12 * uBeat, 0.0, 0.22));
        float gamma = 1.0 - clamp(0.16 * uAudio + 0.10 * uBass + 0.14 * uBeat + 0.06 * uHigh, 0.0, 0.28);
        col = pow(max(col, vec3(0.0)), vec3(gamma));
        // Depth grade: near geometry is brighter, more saturated and lower-gamma; far geometry
        // drops toward dim, desaturated tones so overlapping layers separate in 3D.
        float depthN = clamp((vDepth - max(0.001, uCamDist - uRange)) / max(0.001, 2.0 * uRange), 0.0, 1.0);
        float nearF = 1.0 - depthN;
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(luma), col, mix(0.32, 1.34, nearF));
        col *= mix(0.46, 1.24, nearF);
        col = pow(max(col, vec3(0.0)), vec3(gamma * mix(1.3, 0.86, nearF)));
        gl_FragColor = vec4(col, mask * vB * pulse * fadeA * tex * vOn);
      }`,
    transparent: true, depthWrite: false, blending: NormalBlending,
  });
}
