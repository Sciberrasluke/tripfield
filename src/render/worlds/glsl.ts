/**
 * GLSL for the Phase 1B procedural worlds (docs/2026-12-29-phase1b-worlds.md).
 *
 * Every world is one full-screen fragment shader compiled as a three ShaderMaterial (GLSL 1 under
 * WebGL2 — no GLSL3-only syntax, no arrays, only constant-bounded loops). Fragment shaders share
 * PRELUDE (uniforms + hashes/noise/palette/grade helpers) and each ends in its own main().
 *
 * No DOM, network or console use; strings only.
 */
import type { WorldId } from './types';

/**
 * Full-bleed vertex stage: the plane's XY is written straight to clip space so the world ignores
 * the scene camera's position entirely. vAspect is derived from the projection matrix
 * (P11 / P00 = aspect for both perspective and orthographic cameras) so the picture stays
 * undistorted on any canvas shape without a resize hook.
 */
export const WORLD_VERTEX = `
varying vec2 vUv;
varying float vAspect;
void main() {
  vUv = uv;
  float aspect = projectionMatrix[1][1] / max(abs(projectionMatrix[0][0]), 1e-6);
  vAspect = clamp(aspect, 0.25, 4.0);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Uniforms, hashes, value noise / fbm / ridged fbm, hue rotation and the shared grade. */
const PRELUDE = `
precision highp float;

varying vec2 vUv;
varying float vAspect;

uniform float uTime;
uniform float uSeed;
uniform float uEnergy;
uniform float uDensity;
uniform float uSpeed;
uniform float uPalette;
uniform float uComplexity;
uniform float uLevel;
uniform float uBass;
uniform float uHigh;
uniform float uBeat;
uniform float uCamAz;
uniform float uCamPol;
uniform vec3 uInk;
uniform vec3 uAccent;

#define PI 3.14159265359
#define TAU 6.28318530718
#define DEG 0.01745329252

float sat(float x) { return clamp(x, 0.0, 1.0); }

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float hash31(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
const mat2 ROT = mat2(0.8, -0.6, 0.6, 0.8);

float fbm2(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 2; i++) {
    s += a * vnoise(p);
    p = ROT * p * 2.07 + 11.3;
    a *= 0.5;
  }
  return s;
}
float fbm3(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = ROT * p * 2.07 + 11.3;
    a *= 0.5;
  }
  return s;
}
float fbm4(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = ROT * p * 2.07 + 11.3;
    a *= 0.5;
  }
  return s;
}

float ridge1(vec2 p) { return 1.0 - abs(2.0 * vnoise(p) - 1.0); }
float fbmR2(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 2; i++) {
    s += a * ridge1(p);
    p = ROT * p * 2.13 + 5.7;
    a *= 0.5;
  }
  return s;
}
float fbmR3(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * ridge1(p);
    p = ROT * p * 2.13 + 5.7;
    a *= 0.5;
  }
  return s;
}

vec2 rot2(vec2 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

vec3 hueRot(vec3 c, float a) {
  const vec3 k = vec3(0.57735027);
  float ca = cos(a);
  float sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}

vec3 tonemap(vec3 c) {
  c = max(c, 0.0);
  return (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
}

/* Shared grade for the volumetric worlds: filmic shoulder, audio exposure, vignette, fine grain. */
vec3 finish(vec3 col, vec2 uv) {
  col = tonemap(col * (1.10 + 0.42 * uLevel + 0.32 * uBeat));
  float v = smoothstep(0.36, 0.98, length(uv - 0.5) * 1.38);
  col *= 1.0 - 0.55 * v;
  col += (hash21(uv * 1337.0 + fract(uTime) * 51.7) - 0.5) * 0.022;
  // Phase 1H: every world follows the active ART_STYLES ink/accent finish, not just the FX.
  vec3 styleTint = 0.55 + 0.55 * mix(uInk, uAccent, 0.5);
  col = mix(col, col * styleTint, 0.30);
  return clamp(col, 0.0, 1.0);
}

/* Flat grade for the hard-edged 2D world: authored colours pass through with only a light vignette. */
vec3 finishFlat(vec3 col, vec2 uv) {
  float v = smoothstep(0.56, 1.12, length(uv - 0.5) * 1.32);
  col *= 1.0 - 0.42 * v;
  col *= 0.94 + 0.14 * uLevel + 0.14 * uBeat;
  col += (hash21(uv * 1337.0 + fract(uTime) * 51.7) - 0.5) * 0.014;
  return clamp(col, 0.0, 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 1. ikedaTunnel (BLOOM CORRIDOR) — Phase 1F: an endless FORWARD ZOOM through TRIPFIELD flowers.
 *    The bloom silhouette now matches the older art types: layered LEAF-SHAPED petals (pointed
 *    teardrops with midribs) plus a ring of pollen dots, instead of a cosine rose curve. Blooms
 *    fly toward the camera from the vanishing point and pass through the centre of the frame.
 * ----------------------------------------------------------------------------------------------- */
const IKEDA = `
vec3 renderIkeda(vec2 q) {
  float t = uTime * uSpeed;
  // Phase 1H: ink/accent come straight from the active ART_STYLES finish.
  vec3 ink = uInk;
  vec3 acid = uAccent;
  float bass = uBass;
  vec2 cam = vec2(uCamAz, uCamPol) * DEG;

  // arrival cadence is DATA-driven: density packs blooms tighter, speed/energy set the zoom rate
  float flow = t * (0.42 + 0.22 * uSpeed) + fract(uSeed * 0.137);
  float N = 10.0 + floor(uDensity * 6.0);
  // Phase 1K: the corridor now carries real data variation between arrivals, not just speed:
  // complexity sets irregular spacing between bloom intervals, energy/level size, and per-ride
  // seeds vary petal count, petal width and flower aspect so no two blooms share a silhouette.
  vec3 col = vec3(0.0);

  for (int i = 0; i < 16; i++) {
    float fi = float(i);
    if (fi >= N) break;
    float id = floor(flow * 0.42) + fi;
    // Irregular interval between blooms: complexity swings each gap so spacing is data-shaped.
    float gap = (hash11(id * 2.71 + uSeed * 0.91) - 0.5) * (0.05 + 0.13 * uComplexity);
    float z = 1.0 - fract(flow * 0.42 + fi / N + gap); // 1 far -> 0 at the lens
    float zc = clamp(z, 0.015, 0.999);
    float scl = 0.17 / (0.045 + zc * 0.95);            // perspective size: fills frame as it arrives

    // flower species / petal count selected from the data seed + palette + complexity
    float pick = hash11(id * 3.17 + uSeed * 1.31 + uPalette * 0.73);
    float k = 5.0 + floor(pick * 3.99);                // 5..8 petals, same as bloom()
    k += 2.0 * step(0.55, uComplexity) * step(0.5, fract(pick * 7.3));
    float sizeVar = 0.78 + 0.46 * hash11(id * 8.13 + uSeed * 2.3);
    float radius = (0.52 + 0.28 * hash11(id * 5.31 + uSeed * 0.7)) * (0.85 + 0.25 * uEnergy) * (0.88 + 0.26 * uLevel) * sizeVar;
    float spin = id * 0.9 + t * (0.25 + 0.25 * fract(pick * 5.1)) + uSeed;
    // per-bloom shape: stretched aspect and asymmetric petal width keep silhouettes distinct
    float aspect = 0.84 + 0.32 * hash11(id * 4.19 + uSeed * 1.7);
    float petalW = 0.86 + 0.28 * hash11(id * 6.63 + uSeed * 2.9);
    float lobe = 0.9 + 0.2 * hash11(id * 9.31 + uSeed * 0.5);

    vec2 centre = vec2(0.16 * sin(id * 1.73 + uSeed), 0.12 * cos(id * 2.11 + uSeed * 1.7));
    centre += cam * (0.55 * zc);

    vec2 lp = (q - centre) / max(scl, 0.0001);
    lp.y /= aspect;
    lp = rot2(lp, spin);
    float r = length(lp);
    float a = atan(lp.y, lp.x);

    float lw = 0.012 + 0.006 * fract(pick * 3.3);
    float lineAmt = 0.0;
    // two layered rings of leaf-shaped petals (outer + inner, rotated half a petal)
    for (int L = 0; L < 2; L++) {
      float fl = float(L);
      float kL = max(4.0, floor(k * (1.0 - 0.23 * fl)));
      float RL = radius * (1.0 - 0.23 * fl);
      float sector = 6.2831853 / kL;
      float off = fl * 0.7 / max(1.0, k);
      float pa = mod(a + off + sector * 0.5, sector) - sector * 0.5;
      float fr = r / RL;
      // leaf petal: half-width widens around 40% of the length, pointed at base and tip
      float wA = 0.44 * sector * pow(max(0.0001, sin(3.14159 * clamp(fr * lobe, 0.0, 1.0))), 0.9) * petalW;
      float side = smoothstep(lw, lw * 0.22, abs(abs(pa) - wA) * r) * step(fr, 1.02) * step(0.07, fr);
      float mid = smoothstep(lw * 0.75, lw * 0.18, abs(pa) * r) * smoothstep(0.86, 0.10, fr) * step(0.05, fr) * 0.35;
      float tip = smoothstep(lw * 1.5, lw * 0.35, length(vec2((fr - 0.99) * RL, pa * RL))) * 0.65;
      lineAmt += (side + mid + tip) * (L == 0 ? 1.0 : 0.72);
    }
    // pollen ring dots around the centre (the original bloom's yellow centre)
    float dotK = k * 1.5;
    float ds = 6.2831853 / dotK;
    float dpa = mod(a + spin * 0.5 + ds * 0.5, ds) - ds * 0.5;
    float pollen = smoothstep(lw * 1.8, lw * 0.5, length(vec2(r - radius * 0.20, dpa * radius * 0.20))) * 0.9;
    float halo = exp(-abs(r - radius) * 10.0) * 0.05;
    float core = exp(-r * (30.0 + 10.0 * bass)) * 0.6;

    float accentMix = step(0.60 - 0.35 * uEnergy, fract(pick * 4.7 + id * 0.11));
    vec3 lineCol = mix(ink, acid, accentMix);

    float appear = smoothstep(0.0, 0.12, zc) * (1.0 - smoothstep(0.88, 0.995, 1.0 - zc) * 0.65);
    float energy = 0.7 + 0.4 * uEnergy + 0.45 * bass + 0.35 * uBeat;
    float flicker = 1.0 + 0.30 * uHigh * sin(id * 5.7 + uTime * 9.0);
    float fade = appear * energy * flicker / (0.75 + 0.55 * zc);

    col += (lineCol * lineAmt + lineCol * pollen + mix(ink * 0.35, acid, accentMix * 0.8) * halo
          + mix(ink, acid, accentMix * 0.6) * core) * fade;
  }

  // Phase 1K: drifting pollen motes fill the space around the flower corridor in three parallax
  // layers (near fast, far slow), twinkling with the high band and kicking on beats.
  float motes = 0.0;
  for (int s = 0; s < 3; s++) {
    float fs = float(s);
    float scale = 7.0 + 5.0 * fs;
    float drift = flow * (0.55 + 0.42 * fs);
    vec2 puv = q * (scale + 1.2 * sin(t * 0.2 + fs)) + vec2(0.18 * sin(t * 0.31 + fs * 2.1), -drift * 2.3 + fs * 3.1);
    vec2 cell = floor(puv);
    vec2 f = fract(puv) - 0.5;
    vec2 off = hash22(cell + fs * 7.3 + uSeed * 2.0) - 0.5;
    float h = hash21(cell * 1.31 + fs * 5.7 + uSeed);
    float d = length(f - off * 0.62);
    float dotp = smoothstep(0.080 - 0.016 * fs, 0.0, d) * step(0.84 - 0.02 * fs, h);
    float tw = 0.55 + 0.45 * sin(uTime * (1.4 + 0.7 * fs) + h * 40.0 + uHigh * 2.2);
    motes += dotp * tw * (0.55 + 0.32 * fs);
  }
  vec3 moteCol = mix(ink * 0.62, acid, 0.38 + 0.22 * sin(uTime * 0.23));
  col += moteCol * motes * (0.22 + 0.22 * uEnergy + 0.18 * uHigh + 0.42 * bass + 0.34 * uBeat);

  // luminous vanishing point at the centre of the zoom
  float vp = exp(-length(q) * 7.5);
  col += (ink * 0.45 + acid * 0.55) * vp * (0.12 + 0.22 * uEnergy + 0.3 * bass + 0.22 * uBeat);
  return col;
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finish(renderIkeda(q), uv), 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 2. asciiVoid — perspective lattice of dot-matrix glyph cells on the walls of a meandering
 *    corridor (dwcminh number-rain): 18 geometric depth slices, procedural 5x7 rune glyphs,
 *    sparse glyphs drifting through the void, beat flips the alphabet.
 * ----------------------------------------------------------------------------------------------- */
const ASCII = `
float glyphBit(float h, float k) { return step(0.5, fract(h * exp2(k))); }

/* Procedural 5x7 dot-matrix glyph: verticals, horizontals, diagonals and a lone dot, each
   switched by one bit of the cell hash. l is the within-cell uv. */
float glyphMask(vec2 l, float h) {
  vec2 grid = vec2(5.0, 7.0);
  vec2 q = (floor(l * grid) + 0.5) / grid;
  vec2 f = fract(l * grid);
  float b0 = glyphBit(h, 0.0);
  float b1 = glyphBit(h, 1.0);
  float b2 = glyphBit(h, 2.0);
  float b3 = glyphBit(h, 3.0);
  float b4 = glyphBit(h, 4.0);
  float b5 = glyphBit(h, 5.0);
  float b6 = glyphBit(h, 6.0);
  float b7 = glyphBit(h, 7.0);
  float any = max(max(b0, b1), max(max(b2, b3), max(b4, b5)));
  float m = 0.0;
  m = max(m, b0 * step(abs(q.x - 0.10), 0.11));
  m = max(m, b1 * step(abs(q.x - 0.50), 0.11));
  m = max(m, b2 * step(abs(q.x - 0.90), 0.11));
  m = max(m, b3 * step(abs(q.y - 0.07), 0.075));
  m = max(m, b4 * step(abs(q.y - 0.50), 0.075));
  m = max(m, b5 * step(abs(q.y - 0.93), 0.075));
  m = max(m, b6 * step(abs(q.x - q.y), 0.115));
  m = max(m, b7 * step(abs(q.x - (1.0 - q.y)), 0.115));
  m = max(m, (1.0 - any) * step(length(q - vec2(0.5, 0.5)), 0.1));
  return m * smoothstep(0.43, 0.30, length(f - 0.5));
}

vec3 renderAscii(vec2 q) {
  float t = uTime * uSpeed;
  vec3 ink = vec3(0.93, 0.90, 0.80);
  vec3 accA = hueRot(vec3(1.0, 0.44, 0.10), uPalette * 0.45);
  vec3 accB = hueRot(vec3(0.16, 0.72, 0.95), uPalette * 0.45 + 0.5);
  vec3 col = vec3(0.0);

  vec3 ro = vec3(uCamAz * DEG * 0.42, uCamPol * DEG * 0.30, 0.0);
  vec3 rd = normalize(vec3(q * 0.72, 1.0));
  float S = 0.52;
  float R = 1.85;
  float flip = floor(uBeat * 4.0 + 0.01);
  float dens = 0.25 + 0.75 * uDensity;

  for (int i = 0; i < 18; i++) {
    float fi = float(i) / 17.0;
    float z = 1.4 * pow(30.0 / 1.4, fi);
    vec3 p = ro + rd * z;
    p.x += 0.30 * sin(p.z * 0.17 + t * 0.35 + uSeed);
    p.y += 0.22 * cos(p.z * 0.14 - t * 0.27 + uSeed * 1.3);
    vec2 xy = p.xy / S;
    vec2 cid = floor(xy);
    vec2 l = fract(xy);
    vec2 cc = (cid + 0.5) * S;
    float rc = max(abs(cc.x), abs(cc.y));
    float h = hash31(vec3(cid, floor((p.z + t * 3.4) / S) + uSeed * 7.0 + flip * 0.37));

    // cells tile only the four walls of the corridor, plus a sparse dusting in the void
    float band = smoothstep(R - 0.56, R - 0.40, rc) * smoothstep(R + 0.42, R + 0.08, rc);
    float present = band * step(h, 0.22 + 0.50 * dens + 0.18 * uComplexity);
    present = max(present, step(h, 0.030 * dens) * (1.0 - band));

    float g = glyphMask(l, fract(h * 13.7 + 0.37));
    float fade = exp(-z * 0.075) * smoothstep(1.3, 3.0, z);
    float pick = fract(h * 31.3);
    vec3 gc = pick < 0.66 ? ink : (pick < 0.88 ? accA : accB);
    float pulse = 0.70 + 0.55 * uBass * (0.5 + 0.5 * sin(float(i) * 1.7 + uSeed));
    // highs shimmer individual depth slices
    pulse *= 1.0 + 0.40 * uHigh * sin(float(i) * 3.1 + uTime * 9.0);
    col += gc * g * present * fade * pulse;
  }

  // faint glow where the corridor vanishes (far glyphs pile up there)
  float core = exp(-length(q) * 10.0);
  col += (accA * 0.6 + ink * 0.4) * core * (0.04 + 0.25 * uBass + 0.40 * uBeat);
  return col * (0.72 + 0.45 * uEnergy + 0.5 * uBeat);
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finish(renderAscii(q), uv), 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 3. vectorStorm — hard-edged 2D motion graphics on black: rotating toothed gear ring, dashed
 *    counter-rotating dial arcs, petal rosettes, tick ring, side ladders, expanding shock ring.
 *    Three flat hues per palette; strong beats swap the palette and snap the rotation.
 * ----------------------------------------------------------------------------------------------- */
const VECTOR = `
vec3 renderVector(vec2 q) {
  float t = uTime * uSpeed;
  vec3 c1 = vec3(0.95, 0.92, 0.84);
  vec3 c2 = vec3(1.0, 0.23, 0.10);
  vec3 c3 = vec3(0.08, 0.33, 1.0);
  float pk = mod(floor(uPalette + 0.5), 4.0);
  if (pk > 0.5 && pk < 1.5) {
    c1 = vec3(0.93, 1.0, 0.22);
    c2 = vec3(1.0, 0.18, 0.52);
    c3 = vec3(0.10, 0.78, 1.0);
  } else if (pk > 1.5 && pk < 2.5) {
    c1 = vec3(1.0, 0.62, 0.10);
    c2 = vec3(0.96, 0.95, 0.90);
    c3 = vec3(0.22, 0.20, 0.86);
  } else if (pk > 2.5) {
    c1 = vec3(0.96, 0.96, 0.96);
    c2 = vec3(1.0, 0.14, 0.14);
    c3 = vec3(0.16, 0.86, 0.30);
  }
  if (uBeat > 0.62) {
    vec3 tmp = c1;
    c1 = c3;
    c3 = tmp;
  }

  float ang = t * 0.16 + 0.30 * sin(t * 0.27 + uSeed) + 0.22 * floor(uBeat * 2.0);
  vec2 p = rot2(q, ang * 0.55 + uCamAz * DEG * 0.4);
  p *= 1.02 + 0.07 * uBeat + 0.025 * uBass;
  p.y += uCamPol * DEG * 0.06;

  float r = length(p);
  float a = atan(p.y, p.x);
  vec3 col = vec3(0.0);

  // faint sunburst behind the dial (energy lifts it)
  float ray = step(0.5, fract(a / TAU * 18.0 + t * 0.03));
  col += c3 * (0.03 + 0.09 * uEnergy) * ray * smoothstep(0.30, 0.95, r) * step(r, 1.0);

  // outer tick ring
  float ticks = step(0.5, fract(a / TAU * 90.0 + 0.1));
  col = mix(col, c1, ticks * step(0.95, r) * step(r, 1.0));

  // inner tick ring: density adds ticks (absent at the sparsest setting)
  float iticks = step(0.5, fract(a / TAU * (48.0 + 48.0 * uDensity) + 0.25));
  col = mix(col, c1, iticks * step(0.60, r) * step(r, 0.63) * step(0.25, uDensity));

  // toothed gear ring
  float teethN = 18.0 + 12.0 * step(0.4, uComplexity) + 12.0 * step(0.75, uComplexity);
  float teeth = step(0.5, fract(a / TAU * teethN + 0.02 * sin(t * 0.4)));
  float gear = step(0.64, r) * step(r, 0.80 + 0.055 * teeth);
  col = mix(col, c1, gear);
  float slots = step(0.5, fract(a / TAU * (teethN * 0.5) + 0.25)) * step(0.68, r) * step(r, 0.755);
  col = mix(col, vec3(0.0), slots);

  // highs light a hairline arc between the gear teeth and the outer ticks
  float hiArc = step(abs(r - 0.905), 0.006) * step(0.5, fract(a / TAU * 36.0 - t * 0.6));
  col = mix(col, c2, hiArc * (0.2 + 0.8 * uHigh));

  // counter-rotating dashed dial arcs
  float a2 = a - t * 0.28;
  float arc1 = step(0.5, fract(a2 / TAU * 6.0)) * step(abs(r - 0.565), 0.022);
  col = mix(col, c2, arc1);
  float arc2 = step(0.5, fract(a2 / TAU * 6.0 + 0.5)) * step(abs(r - 0.515), 0.013);
  col = mix(col, c3, arc2);
  float a3 = a + t * 0.42;
  float arc3 = step(0.5, fract(a3 / TAU * 9.0)) * step(abs(r - 0.455), 0.016);
  col = mix(col, c2, arc3);

  // layered rosettes + core disc
  col = mix(col, c2, step(r, 0.405 * abs(cos(a * 6.0 - t * 0.32 + uSeed))));
  col = mix(col, c1, step(r, 0.255 * abs(cos(a * 8.0 + t * 0.5 + 0.4))));
  col = mix(col, c3, step(r, 0.10));
  col = mix(col, c1, step(r, 0.042));

  // side ladders (fill the frame on wide canvases)
  float lx = abs(p.x);
  float lcol = floor(lx * 7.0);
  float lfx = fract(lx * 7.0);
  float rung = step(fract(p.y * 9.0 + 0.5 * mod(lcol, 2.0)), 0.42);
  vec3 lc = mix(c3, c2, mod(lcol, 2.0));
  float inCol = step(0.16, lfx) * step(lfx, 0.84);
  col = mix(col, lc * rung, step(1.06, lx) * inCol);
  col = mix(col, vec3(0.0), step(1.06, lx) * (1.0 - inCol));

  // expanding shock ring
  float sp = fract(t * 0.55 + uSeed * 0.13);
  float shock = step(abs(r - (0.12 + sp * 0.95)), 0.028 * (1.0 - sp) + 0.002);
  col = mix(col, c2, shock * 0.85 * (1.0 - 0.4 * uBeat));

  col += c1 * 0.11 * uBeat;
  return col;
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finishFlat(renderVector(q), uv), 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 4. mycelialBloom — organic volumetric bloom: a domain-warped polar petal field with filament
 *    noise, glowing veins on the noise folds, a cream-hot core and a deep rose second shell
 *    behind it. Warm amber / rose / cream, breathing with bass, dark edges.
 * ----------------------------------------------------------------------------------------------- */
const MYCELIAL = `
vec3 renderMycelial(vec2 q) {
  float t = uTime * uSpeed;
  float br = 1.0 + 0.08 * uBass - 0.03 * uBeat;
  vec2 p = q * (1.9 / br);
  p += vec2(uCamAz, uCamPol * 0.55) * DEG * 0.40;
  p = rot2(p, 0.10 * sin(t * 0.21 + uSeed));

  vec2 wo = vec2(
    fbm2(p * 1.15 + vec2(uSeed, t * 0.10)),
    fbm2(p * 1.15 + vec2(t * 0.08 + 5.2, 2.7 - uSeed))
  );
  vec2 pw = p + (wo - 0.47) * 2.3;

  float r = length(pw);
  float a = atan(pw.y, pw.x);
  float k = 5.0 + floor(uComplexity * 4.0 + 0.5);

  vec3 cream = hueRot(vec3(1.0, 0.86, 0.66), uPalette * 0.18 - 0.09);
  vec3 rose = hueRot(vec3(0.95, 0.24, 0.30), uPalette * 0.42 - 0.2);
  vec3 amber = vec3(1.0, 0.55, 0.14);

  // main bloom: radial petal lobes warped by radius, cut by filament noise
  float lobe = cos(a * k + 2.4 * sin(r * 2.5 - t * 0.30 + uSeed) + 1.5 * sin(t * 0.23));
  float petal = 0.5 + 0.5 * lobe;
  float fil = fbm3(pw * 2.3 + vec2(t * 0.06, -t * 0.05));
  float body = petal * 0.95 + fil * 0.60 - r * 0.52 - 0.40 + 0.24 * uDensity;
  float bloom = smoothstep(0.0, 0.55, body);
  float edge = smoothstep(0.0, 0.20, body) * (1.0 - smoothstep(0.20, 0.52, body));
  float core = exp(-r * 2.6);

  // veins: thin emissive filaments where the noise folds
  float vn = 1.0 - abs(2.0 * fbm2(pw * 3.6 + vec2(-t * 0.07, t * 0.05)) - 1.0);
  float vein = pow(vn, 10.0);

  vec3 col = vec3(0.0);
  col += rose * bloom * (0.42 + 0.35 * fil) * (0.80 + 0.45 * uEnergy);
  col += amber * edge * (0.45 + 0.35 * fil) * (0.80 + 0.45 * uEnergy);     // glowing petal rim
  col += amber * vein * bloom * (0.75 + 0.40 * uEnergy + 0.5 * uBass + 0.45 * uHigh);
  col += cream * core * (0.95 + 0.5 * uBass + 0.4 * uBeat);

  // deeper second shell behind, scaled and turned so it reads as thickness
  vec2 p2 = rot2(p, 0.9 + 0.18 * sin(t * 0.17)) * 1.85 + vec2(0.7 + uSeed, -0.4);
  vec2 w2 = vec2(fbm2(p2 * 1.3 + vec2(t * 0.05, 3.1)), fbm2(p2 * 1.3 + vec2(7.7, -t * 0.04)));
  vec2 pw2 = p2 + (w2 - 0.47) * 2.0;
  float r2 = length(pw2);
  float a2 = atan(pw2.y, pw2.x);
  float lobe2 = cos(a2 * (k + 2.0) + 2.0 * sin(r2 * 2.2 + t * 0.22) + 1.1);
  float fil2 = fbm2(pw2 * 2.6 + vec2(-t * 0.05, t * 0.04));
  float body2 = (0.5 + 0.5 * lobe2) * 0.85 + fil2 * 0.62 - r2 * 0.55 - 0.26;
  col += mix(rose, amber, 0.45) * 0.34 * smoothstep(0.0, 0.5, body2) * (0.45 + 0.55 * fil2);

  // deep warm void tint + spore glints
  col += vec3(0.035, 0.012, 0.02) * (0.6 + 0.4 * sin(r * 1.3 - t * 0.2));
  col += cream * vein * 0.15 * core;
  return col * (1.0 + 0.35 * uLevel + 0.35 * uBeat);
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finish(renderMycelial(q), uv), 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 5. deepField — bioluminescent volumetric fog: warped fbm fog banks, ridged caustic folds, a
 *    wandering cyan bloom with a teal halo and three depths of drifting, twinkling motes.
 *    Cyan / green / teal over near-black.
 * ----------------------------------------------------------------------------------------------- */
const DEEP = `
vec3 renderDeep(vec2 q) {
  float t = uTime * uSpeed;
  vec2 p = q;
  p += vec2(uCamAz, uCamPol * 0.6) * DEG * 0.35;

  vec3 teal = hueRot(vec3(0.06, 0.62, 0.66), uPalette * 0.30 - 0.15);
  vec3 green = hueRot(vec3(0.30, 0.95, 0.52), uPalette * 0.30 - 0.15);
  vec3 cyan = vec3(0.62, 0.98, 1.0);

  // depth gradient
  vec3 col = mix(vec3(0.004, 0.022, 0.032), vec3(0.005, 0.010, 0.020), smoothstep(-0.6, 1.0, q.y));

  // warped volumetric fog
  vec2 w = vec2(
    fbm2(p * 1.05 + vec2(uSeed, t * 0.04)),
    fbm2(p * 1.05 + vec2(4.0 + t * 0.03, 1.3))
  );
  vec2 pw = p + (w - 0.47) * 1.7;
  float fogA = fbm4(pw * 1.45 + vec2(t * 0.05, -t * 0.03));
  float fogB = fbm2(pw * 3.4 - vec2(t * 0.09, t * 0.05));

  // wandering bloom
  vec2 bc = vec2(0.32 * sin(t * 0.21 + uSeed), 0.20 * cos(t * 0.17) + 0.05);
  float dist = length(p - bc);
  float bloom = exp(-dist * 2.2);
  float halo = exp(-dist * 0.85);

  col += teal * fogA * fogA * 1.35 * (0.40 + 0.6 * uEnergy + 0.4 * uBass);
  col += green * pow(fogB, 2.0) * 0.35 * exp(-dist * 1.4);

  // caustic folds (complexity tightens the network)
  float ca = 1.0 - abs(2.0 * fbm2(pw * (2.1 + 1.0 * uComplexity) + vec2(-t * 0.10, t * 0.06)) - 1.0);
  ca = pow(ca, 6.0);
  col += green * ca * (0.45 + 0.7 * bloom + 0.5 * uHigh);

  col += cyan * bloom * (0.80 + 0.55 * uBass + 0.5 * uBeat);
  col += teal * halo * 0.22 * (0.6 + 0.6 * uBass);

  // drifting motes at three parallax depths, rising and twinkling
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float sc = 9.0 * pow(1.9, fi) * (1.0 + 0.10 * sin(t * 0.2 + fi * 2.0));
    vec2 g = rot2(p, 0.2 * fi + t * 0.012 * (fi + 1.0)) * sc + vec2(fi * 13.1 + uSeed, fi * 5.3);
    g.y += t * (0.35 + 0.25 * fi);
    vec2 id = floor(g);
    vec2 f = fract(g);
    vec2 rnd = hash22(id + fi * 7.1);
    float d = length(f - (0.25 + 0.5 * rnd));
    float sz = 0.045 + 0.05 * fract(rnd.x * 7.7);
    float m = smoothstep(sz, sz * 0.2, d) * step(0.88 - 0.55 * uDensity, hash21(id + 2.7));
    float tw = 0.55 + 0.45 * sin(t * (1.5 + 2.0 * rnd.y) + rnd.x * 31.0);
    col += cyan * m * tw * (0.70 / (1.0 + fi * 0.7)) * (0.8 + 0.7 * uHigh + 0.6 * uBeat) * (0.35 + 1.2 * bloom);
  }
  return col;
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finish(renderDeep(q), uv), 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 6. terraIncognita — a fogged horizon landscape: hazy night sky, five parallax ridgelines that
 *    occlude each other (cool blue-green, rim-lit), and a perspective ground plane carrying three
 *    warm luminous routes with flowing pulses. You are moving through a place, not reading a map.
 * ----------------------------------------------------------------------------------------------- */
const TERRA = `
float terraStar(vec2 sp) {
  vec2 id = floor(sp);
  vec2 f = fract(sp);
  vec2 rnd = hash22(id);
  float d = length(f - (0.3 + 0.4 * rnd));
  return smoothstep(0.07, 0.0, d) * step(0.86, hash21(id + 4.1));
}

vec3 renderTerra(vec2 q) {
  float t = uTime * uSpeed;
  float x = q.x + uCamAz * DEG * 0.55;
  float horizon = -0.10 + 0.12 * (uCamPol * DEG);
  vec3 skyLo = vec3(0.045, 0.16, 0.22);
  vec3 skyHi = vec3(0.008, 0.022, 0.055);
  float dy = horizon - q.y;
  vec3 col;

  if (dy > 0.0) {
    // ground plane in perspective
    float persp = 1.0 / (dy * 1.15 + 0.035);
    vec2 g = vec2(q.x, 1.0) * persp * 0.55;
    g.y += t * 1.1;
    float terr = fbm2(g * vec2(1.1, 0.55) * (0.7 + 0.8 * uComplexity) + uSeed);
    vec3 ground = mix(vec3(0.010, 0.034, 0.052), vec3(0.020, 0.070, 0.080), terr);
    ground += vec3(0.05, 0.22, 0.22) * exp(-dy * 5.0) * 0.55;

    // luminous routes running along the ground, pulsing forward
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      float z = g.y;
      float xr = 0.55 * sin(z * 0.42 + fk * 2.1 + uSeed) + (fk - 1.0) * 0.62;
      float d = abs(g.x - xr);
      float w = 0.026 + 0.012 * fk + 0.012 * uDensity;
      float core = smoothstep(w, 0.0, d);
      float glow = exp(-d * 9.0);
      float flow = 0.62 + 0.38 * sin(z * 2.6 - t * 3.2 + fk * 1.9);
      float dash = 0.75 + 0.25 * sin(z * 9.0 - t * 5.0 + fk * 3.0);
      vec3 rc = mix(vec3(1.0, 0.62, 0.20), vec3(1.0, 0.30, 0.34), fk * 0.5);
      rc = hueRot(rc, uPalette * 0.22 - 0.1);
      float fog = exp(-persp * 0.055);
      ground += (rc * core * flow * dash + rc * glow * 0.35) * fog * (0.50 + 0.75 * uDensity + 0.5 * uBeat + 0.4 * uEnergy);
    }
    col = ground;
  } else {
    col = mix(skyLo, skyHi, smoothstep(horizon, 1.05, q.y));
    // stars
    float st = terraStar(vec2(q.x, q.y) * 46.0 + vec2(uSeed, 0.0));
    col += vec3(0.75, 0.88, 1.0) * st * smoothstep(horizon + 0.08, horizon + 0.45, q.y) * (0.55 + 0.7 * uHigh);
    // horizon haze
    col += vec3(0.08, 0.30, 0.32) * exp(-abs(q.y - horizon) * 8.0) * (0.55 + 0.35 * uBass);

    // ridgelines, far to near; distant ridges stand tallest and hazy, nearer ones sit lower,
    // darker and paint over the feet of the ones behind them
    vec3 rFar = vec3(0.10, 0.235, 0.31);
    vec3 rNear = vec3(0.012, 0.030, 0.050);
    for (int i = 0; i < 5; i++) {
      float fi = float(i) / 4.0;
      vec2 rp = vec2(x * (0.55 + fi * 1.25) + uSeed * 5.0 + fi * 23.7 + t * (0.012 + 0.016 * fi), fi * 4.3 + 1.7);
      float hh;
      if (i < 3) {
        hh = fbmR2(rp);
      } else {
        hh = fbmR3(rp);
      }
      float top = horizon - 0.025 + (0.29 - 0.17 * fi) * hh;
      if (q.y < top) {
        vec3 rc = mix(rFar, rNear, pow(fi, 0.8));
        rc += vec3(0.14, 0.27, 0.30) * exp(-(top - q.y) * 26.0) * 0.4;
        col = rc;
      }
    }
  }
  return col * (1.0 + 0.3 * uLevel + 0.3 * uBeat);
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finish(renderTerra(q), uv), 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 7. particleOcean — layered parallax star field flying past: six zoom-cycling layers of hashed
 *    cells whose dots grow, drift outward and fade in turn, plus domain-warped indigo/magenta/
 *    teal nebula clouds. Highs stretch the stars into radial speed lines.
 * ----------------------------------------------------------------------------------------------- */
const OCEAN = `
vec3 renderOcean(vec2 q) {
  float t = uTime * uSpeed;
  vec2 p = q;
  p += vec2(uCamAz, uCamPol * 0.6) * DEG * 0.30;

  // flowing nebula clouds
  vec2 w = vec2(
    fbm2(p * 0.85 + vec2(uSeed, t * 0.025)),
    fbm2(p * 0.85 + vec2(3.7, t * 0.02 + 1.1))
  );
  vec2 pw = p + (w - 0.47) * 1.5;
  float cloud = fbm4(pw * 1.15 + vec2(t * 0.03, -t * 0.02));
  float cloud2 = fbm2(pw * (2.1 + 1.6 * uComplexity) - vec2(t * 0.05, t * 0.03));

  vec3 col = vec3(0.004, 0.006, 0.018);
  vec3 indigo = hueRot(vec3(0.07, 0.11, 0.36), uPalette * 0.30);
  vec3 magenta = hueRot(vec3(0.30, 0.08, 0.34), uPalette * 0.30 + 0.3);
  vec3 teal = hueRot(vec3(0.04, 0.30, 0.34), uPalette * 0.30 - 0.3);
  col += indigo * smoothstep(0.36, 0.92, cloud) * (0.55 + 0.35 * uEnergy);
  col += magenta * smoothstep(0.46, 0.95, cloud2 * (0.45 + 0.62 * cloud)) * 0.55;
  col += teal * pow(cloud, 3.0) * (0.6 + 0.5 * uBass);

  // six zoom-cycling parallax star layers
  float flow = t * 0.10;
  float stretch = 1.0 + 1.8 * uHigh + 0.9 * uBeat;
  float damp = 1.0 / (1.0 + 0.35 * (stretch - 1.0));
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float ph = fract(flow + fi * 0.171 + 0.5);
    float sc = 2.2 * pow(1.85, fi) * (0.60 + 0.70 * ph);
    vec2 qq = rot2(p, (fi - 2.5) * 0.05 + t * 0.008 * (fi - 2.5));
    vec2 g = qq * sc + vec2(fi * 17.3 + uSeed, fi * 9.1);
    vec2 id = floor(g);
    vec2 f = fract(g);
    vec2 rnd = hash22(id + fi * 3.7);
    vec2 df = f - (0.2 + 0.6 * rnd);
    vec2 dir = normalize(qq + vec2(0.0001));
    float rad = dot(df, dir);
    float tan = dot(df, vec2(-dir.y, dir.x));
    float dist = length(vec2(rad / stretch, tan));
    float sz = 0.04 + 0.075 * fract(rnd.x * 7.1);
    float m = smoothstep(sz, sz * 0.25, dist);
    float gl = smoothstep(sz * 4.5, 0.0, dist) * 0.16;
    float present = step(0.86 - 0.55 * uDensity, hash21(id + 2.3));
    float tw = 0.6 + 0.4 * sin(t * (1.6 + 2.4 * rnd.y) + rnd.x * 23.0);
    float alpha = sin(PI * ph) * present * tw;
    vec3 sc3 = mix(vec3(0.84, 0.92, 1.0), vec3(1.0, 0.72, 0.42), step(0.82, fract(rnd.y * 5.3)));
    col += sc3 * (m + gl) * alpha * damp * (0.85 + 0.35 * fi * 0.2) * (0.8 + 0.8 * uBass + 0.5 * uBeat);
  }
  return col * (1.0 + 0.25 * uLevel);
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finish(renderOcean(q), uv), 1.0);
}
`;

/* -------------------------------------------------------------------------------------------------
 * 8. auroraFront — volumetric aurora curtains rippling over a dark horizon: three bands, each a
 *    wobbling baseline with vertically striated rays fading upward from green through teal to
 *    violet, over a star field, a rim-lit foreground ridge and a faint ground glow.
 * ----------------------------------------------------------------------------------------------- */
const AURORA = `
float auroraStar(vec2 sp) {
  vec2 id = floor(sp);
  vec2 f = fract(sp);
  vec2 rnd = hash22(id);
  float d = length(f - (0.3 + 0.4 * rnd));
  return smoothstep(0.07, 0.0, d) * step(0.86, hash21(id + 4.1));
}

vec3 renderAurora(vec2 q) {
  float t = uTime * uSpeed;
  float horizon = -0.20 + 0.10 * (uCamPol * DEG);
  float x = q.x + uCamAz * DEG * 0.5;
  vec3 col = mix(vec3(0.006, 0.010, 0.026), vec3(0.012, 0.022, 0.055), smoothstep(horizon, 0.9, q.y));
  col = mix(col, vec3(0.02, 0.05, 0.06), exp(-max(q.y - horizon, 0.0) * 6.0) * 0.55);

  float st = auroraStar(vec2(q.x, q.y) * 44.0 + vec2(uSeed * 3.0, 1.0));
  col += vec3(0.78, 0.86, 1.0) * st * smoothstep(horizon + 0.10, horizon + 0.5, q.y) * (0.55 + 0.7 * uHigh);

  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float wob = fbm2(vec2(x * (0.95 + fi * 0.30) + t * (0.10 + 0.03 * fi) + fi * 7.0 + uSeed, fi * 3.1 + 0.5));
    float y0 = horizon + 0.30 + fi * 0.10 + 0.42 * (wob - 0.45);
    float dy = q.y - y0;
    float fold = x * (2.2 + fi * 1.0) * (0.85 + 0.5 * uDensity) + 0.5 * sin(x * 2.6 + t * 0.25 + fi * 1.7) + fi * 4.0;
    float rays = fbm3(vec2(fold, t * 0.20 + fi * 5.0));
    float fine = vnoise(vec2(fold * 3.1 + 11.0, t * 0.33 + fi * 2.0));
    float rayMask = pow(sat(rays * 0.8 + fine * (0.30 + 0.25 * uComplexity)), 1.7 + uComplexity);
    float above = smoothstep(-0.015, 0.05, dy);
    float fall = exp(-max(dy, 0.0) * (3.3 - fi * 0.35));
    float curtain = above * fall * (0.22 + 1.15 * rayMask);
    vec3 ac = mix(vec3(0.22, 1.0, 0.62), vec3(0.10, 0.72, 0.86), smoothstep(0.0, 0.20, dy));
    ac = mix(ac, vec3(0.56, 0.20, 0.86), smoothstep(0.18, 0.55, dy));
    ac = hueRot(ac, uPalette * 0.26 - 0.13);
    col += ac * curtain * (0.62 + 0.30 * fi) * (0.80 + 0.5 * uEnergy + 0.6 * uBass) * (1.0 + 0.5 * uBeat);
  }

  // foreground ridge silhouette with aurora light spilling onto the dark ground
  float ridge = fbmR3(vec2(x * 0.85 + 4.0 + uSeed, 2.3));
  float skyline = horizon + 0.015 + 0.07 * ridge;
  float under = smoothstep(skyline + 0.006, skyline - 0.006, q.y);
  float below = max(skyline - q.y, 0.0);
  vec3 dark = vec3(0.008, 0.014, 0.024);
  dark += vec3(0.030, 0.12, 0.10) * exp(-below * 7.0) * 0.55;
  dark += vec3(0.02, 0.055, 0.07) * exp(-below * 1.8) * 0.45 * (0.6 + 0.6 * uEnergy);
  col = mix(col, dark, under);
  // thin rim glow just above the ridge line
  col += vec3(0.06, 0.24, 0.20) * exp(-abs(q.y - skyline) * 70.0) * 0.30 * (1.0 - under);
  return col;
}
void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(vAspect, 1.0) * 2.0;
  gl_FragColor = vec4(finish(renderAurora(q), uv), 1.0);
}
`;

/** Complete fragment sources keyed by WorldId (shared prelude + one world body each). */

export const WORLD_FRAGMENTS: Record<WorldId, string> = {
  ikedaTunnel: PRELUDE + IKEDA,
  asciiVoid: PRELUDE + ASCII,
  vectorStorm: PRELUDE + VECTOR,
  mycelialBloom: PRELUDE + MYCELIAL,
  deepField: PRELUDE + DEEP,
  terraIncognita: PRELUDE + TERRA,
  particleOcean: PRELUDE + OCEAN,
  auroraFront: PRELUDE + AURORA,
};
