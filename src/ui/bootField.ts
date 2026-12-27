/**
 * Boot background noise: the same full-frame additive digital grain pass the WebGL artwork uses
 * (fine + coarse hash grain, chroma split, rare sensor flecks, regenerated at 30 fps), rendered
 * with the same fragment shader over the void background behind the intro and landing screen.
 * Static single frame under prefers-reduced-motion; no network, no assets.
 */
export interface BootField {
  start(): void;
  stop(): void;
}

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Mirrors the artwork's noise pass in src/render/engine.ts (audio boost terms omitted: boot is silent).
const FRAG = `
precision highp float;
uniform float uTime;
uniform vec2 uRes;
varying vec2 vUv;
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec2 res = max(uRes, vec2(1.0));
  vec2 px = floor(vUv * res);
  float frame = floor(uTime * 30.0);
  float seed = fract(sin(frame * 12.9898 + 4.1414) * 43758.5453) * 113.0;
  vec2 fp = px + vec2(seed, seed * 1.37);
  float fine = hash(fp);
  float fine2 = hash(fp + 7.31);
  float coarse = hash(floor(px * 0.5) + vec2(seed * 0.7, seed * 2.1));
  float n = (fine - 0.5) * 0.72 + (coarse - 0.5) * 0.42;
  float chroma = (fine2 - 0.5) * 0.7;
  vec3 col = vec3(0.72, 0.80, 0.90) * max(n, 0.0) * 0.15
           + vec3(0.60, 0.74, 0.92) * max(n + chroma * 0.22, 0.0) * 0.032
           + vec3(0.52, 0.62, 0.78) * max(n - chroma * 0.22, 0.0) * 0.022;
  float fleck = step(0.9975, hash(px + vec2(frame * 9.13, seed * 3.7)));
  col += vec3(0.82, 0.93, 1.0) * fleck * 0.07;
  // Same void (#050506) the WebGL renderer clears to, with the additive grain on top.
  gl_FragColor = vec4(vec3(0.0196078, 0.0196078, 0.0235294) + col, 1.0);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
  return sh;
}

export function createBootField(canvas: HTMLCanvasElement, reduced: boolean): BootField {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false })
    ?? canvas.getContext('experimental-webgl', { alpha: false, antialias: false, depth: false, stencil: false }) as WebGLRenderingContext | null;
  if (!gl) return { start() {}, stop() {} };
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return { start() {}, stop() {} };
  const prog = gl.createProgram();
  if (!prog) return { start() {}, stop() {} };
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return { start() {}, stop() {} };
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.useProgram(prog);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  const uTime = gl.getUniformLocation(prog, 'uTime');
  const uRes = gl.getUniformLocation(prog, 'uRes');

  let w = 0; let h = 0;
  let raf = 0; let running = false; let last = 0;

  const resize = (): void => {
    const r = canvas.getBoundingClientRect();
    w = Math.max(1, Math.round(r.width || window.innerWidth || 390));
    h = Math.max(1, Math.round(r.height || window.innerHeight || 844));
    const dpr = Math.min(2, typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1);
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    gl.viewport(0, 0, bw, bh);
    // Engine noise cells are 1.35 CSS px (uRes = view size / 1.35); match that here.
    gl.uniform2f(uRes, Math.max(1, w / 1.35), Math.max(1, h / 1.35));
  };

  const paint = (timeSec: number): void => {
    gl.uniform1f(uTime, timeSec);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const draw = (now: number): void => {
    if (!running) return;
    raf = 0;
    if (now - last < 32) { raf = requestAnimationFrame(draw); return; }
    last = now;
    paint(now / 1000);
    raf = requestAnimationFrame(draw);
  };

  const onResize = (): void => {
    resize();
    paint(running ? performance.now() / 1000 : 0);
  };
  window.addEventListener('resize', onResize);
  gl.canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); running = false; if (raf) cancelAnimationFrame(raf); raf = 0; });

  return {
    start() {
      if (running) return;
      resize();
      if (reduced) {
        // One deterministic static grain frame.
        paint(0);
        return;
      }
      running = true;
      last = 0;
      raf = requestAnimationFrame(draw);
    },
    stop() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
