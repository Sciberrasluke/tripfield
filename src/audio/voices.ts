/**
 * D.2 synth recipes (chime, engine, indicator, meter, arrival, whoosh, printer, hum) built from
 * Web Audio primitives; shared seeded noise buffer. No audio files/URLs. `playVoice` must stay
 * tolerant of missing noise/mock nodes for unit tests. Graph/mix lives in engine.ts.
 */
import type { AudioEvent, Voice } from './schedule';
import { clamp } from '../util/clamp';
import { mulberry32 } from '../util/seeded';

/** Shared white-noise buffer length in seconds (D.2). */
export const NOISE_SECONDS = 1;

/** A deterministic uint32 seed for the noise buffer. */
export function noiseSeed(seed: number): number {
  return Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 0;
}

/**
 * Create the one seconds-long mono white-noise buffer from mulberry32(seed).
 * It is deterministic for a given sample rate + seed and is shared by all
 * replay voices in an AudioEngine.
 */
export function createNoiseBuffer(
  ctx: Pick<BaseAudioContext, 'createBuffer' | 'sampleRate'>,
  seed: number,
): AudioBuffer {
  const rate = Number.isFinite(ctx.sampleRate) && ctx.sampleRate > 0
    ? Math.floor(ctx.sampleRate)
    : 44100;
  const length = Math.max(1, rate);
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  const rng = mulberry32(noiseSeed(seed));
  for (let i = 0; i < data.length; i++) {
    data[i] = rng() * 2 - 1;
  }
  return buffer;
}

export interface VoiceHandle {
  /** Envelope / output gain node for this voice. */
  gain: GainNode;
  panner: StereoPannerNode | null;
  sources: AudioScheduledSourceNode[];
  /** Natural voice duration in seconds from startTime. */
  duration: number;
  /** AudioContext time at which the voice begins. */
  startTime: number;
  /** Fade the voice gain down over fadeSec (default .05 s) and stop its sources. */
  stop(when?: number, fadeSec?: number): void;
}

/* ------------------------------------------------------------------ */
/* AudioParam / node helpers (tolerant of minimal test doubles)        */
/* ------------------------------------------------------------------ */

function setParam(param: AudioParam, value: number, time: number): void {
  if (typeof param.setValueAtTime === 'function') param.setValueAtTime(value, time);
  else param.value = value;
}

function linearRamp(param: AudioParam, value: number, time: number): void {
  if (typeof param.linearRampToValueAtTime === 'function') param.linearRampToValueAtTime(value, time);
  else param.value = value;
}

function expRamp(param: AudioParam, value: number, time: number): void {
  if (typeof param.exponentialRampToValueAtTime === 'function') param.exponentialRampToValueAtTime(value, time);
  else param.value = value;
}

function cancelParam(param: AudioParam, time: number): void {
  if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(time);
}

function safeGain(g: number): number {
  return Number.isFinite(g) ? Math.max(0, g) : 0;
}

function positive(v: number | undefined, fallback: number): number {
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : fallback;
}

function makeOutput(
  ctx: AudioContext,
  dest: AudioNode,
  pan: number,
): { gain: GainNode; panner: StereoPannerNode | null } {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  let panner: StereoPannerNode | null = null;
  const canPan = typeof (ctx as { createStereoPanner?: unknown }).createStereoPanner === 'function';
  if (canPan) {
    panner = ctx.createStereoPanner();
    if (panner.pan) {
      panner.pan.value = clamp(Number.isFinite(pan) ? pan : 0, -1, 1);
    }
    gain.connect(panner);
    panner.connect(dest);
  } else {
    gain.connect(dest);
  }
  return { gain, panner };
}

function makeOscillator(
  ctx: AudioContext,
  type: OscillatorType,
  frequency: number,
  start: number,
  stop: number,
  dest: AudioNode,
  detune?: number,
): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = frequency;
  if (detune !== undefined && osc.detune) osc.detune.value = detune;
  osc.connect(dest);
  osc.start(start);
  osc.stop(stop);
  return osc;
}

function makeNoiseSource(
  ctx: AudioContext,
  noise: AudioBuffer | null | undefined,
  start: number,
  stop: number,
  dest: AudioNode,
  loop = true,
): AudioBufferSourceNode | null {
  if (!noise) return null;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = loop;
  src.connect(dest);
  src.start(start);
  src.stop(stop);
  return src;
}

function makeHandle(
  ctx: AudioContext,
  gain: GainNode,
  panner: StereoPannerNode | null,
  sources: AudioScheduledSourceNode[],
  duration: number,
  startTime: number,
): VoiceHandle {
  return {
    gain,
    panner,
    sources,
    duration,
    startTime,
    stop(when = ctx.currentTime, fadeSec = 0.05): void {
      const fade = Number.isFinite(fadeSec) ? Math.max(0.01, fadeSec) : 0.05;
      const total = Math.abs(fade - 0.05) < 1e-9 ? 0.1 : fade + 0.05;
      for (const src of sources) {
        try {
          src.stop(when + total);
        } catch {
          /* already stopped / ended */
        }
      }
      try {
        cancelParam(gain.gain, when);
        const current = Number.isFinite(gain.gain.value) ? gain.gain.value : 0;
        setParam(gain.gain, Math.max(0, current), when);
        linearRamp(gain.gain, 0, when + fade);
      } catch {
        /* ignore */
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Voice recipes (D.2)                                                 */
/* ------------------------------------------------------------------ */

type Recipe = (
  ctx: AudioContext,
  dest: AudioNode,
  ev: AudioEvent,
  noise: AudioBuffer | null | undefined,
  start: number,
) => VoiceHandle;

const chime: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const end = t + 0.36;
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + 0.01);
  expRamp(gain.gain, 0.0001, end);
  const a = makeOscillator(ctx, 'sine', 880, t, end, gain);
  const b = makeOscillator(ctx, 'sine', 1320, t, end, gain);
  return makeHandle(ctx, gain, panner, [a, b], 0.36, t);
};

const arrival: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const scale = positive(ev.pitch, 150) / 150;
  const end = t + 0.45;
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + 0.01);
  expRamp(gain.gain, 0.0001, end);
  const a = makeOscillator(ctx, 'sine', 660 * scale, t, end, gain);
  const b = makeOscillator(ctx, 'sine', 990 * scale, t, end, gain);
  return makeHandle(ctx, gain, panner, [a, b], 0.45, t);
};

const engine: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const pitch = positive(ev.pitch, 100);
  const dur = positive(ev.dur, 0.2);
  const end = t + dur;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = pitch * 6;
  if (filter.Q) filter.Q.value = 1;
  filter.connect(gain);

  const saw = makeOscillator(ctx, 'sawtooth', pitch, t, end, filter);
  const square = makeOscillator(ctx, 'square', pitch, t, end, filter, 7);

  const rise = Math.min(0.05, dur * 0.5);
  const fall = Math.min(0.15, dur - rise);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + rise);
  const holdEnd = end - fall;
  if (holdEnd > t + rise) setParam(gain.gain, level, holdEnd);
  linearRamp(gain.gain, 0, end);

  return makeHandle(ctx, gain, panner, [saw, square], dur, t);
};

const indicator: Recipe = (ctx, dest, ev, noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const sources: AudioScheduledSourceNode[] = [];
  for (let j = 0; j < 2; j++) {
    const tick = t + j * 0.03;
    const end = tick + 0.03;
    setParam(gain.gain, 0, tick);
    linearRamp(gain.gain, level, tick + 0.002);
    expRamp(gain.gain, 0.0001, end);
    sources.push(makeOscillator(ctx, 'square', 1000, tick, end, gain));
    const burst = makeNoiseSource(ctx, noise, tick, tick + 0.02, gain, false);
    if (burst) sources.push(burst);
  }
  return makeHandle(ctx, gain, panner, sources, 0.06, t);
};

const meter: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const end = t + 0.012;
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + 0.001);
  expRamp(gain.gain, 0.0001, end);
  const click = makeOscillator(ctx, 'square', 2400, t, end, gain);
  return makeHandle(ctx, gain, panner, [click], 0.012, t);
};

const whoosh: Recipe = (ctx, dest, ev, noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const end = t + 0.18;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  if (filter.Q) filter.Q.value = 1.2;
  setParam(filter.frequency, 700, t);
  expRamp(filter.frequency, 1800, end);
  filter.connect(gain);

  const src = makeNoiseSource(ctx, noise, t, end, filter, true);

  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + 0.01);
  linearRamp(gain.gain, 0.0001, end);

  return makeHandle(ctx, gain, panner, src ? [src] : [], 0.18, t);
};

const printer: Recipe = (ctx, dest, ev, noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const end = t + 0.06;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1200;
  if (filter.Q) filter.Q.value = 1.5;
  filter.connect(gain);

  const sources: AudioScheduledSourceNode[] = [];
  const src = makeNoiseSource(ctx, noise, t, end, filter, true);
  if (src) sources.push(src);

  // Fast 70 Hz tremolo on the envelope, +/- 50% around a 50% base.
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 70;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = level * 0.5;
  lfo.connect(lfoDepth);
  lfoDepth.connect(gain.gain);
  lfo.start(t);
  lfo.stop(end);
  sources.push(lfo);

  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level * 0.5, t + 0.005);
  setParam(gain.gain, level * 0.5, t + 0.05);
  linearRamp(gain.gain, 0, end);

  return makeHandle(ctx, gain, panner, sources, 0.06, t);
};

const hum: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const pitch = positive(ev.pitch, 96);
  const dur = positive(ev.dur, 20);
  const end = t + dur;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = pitch * 6;
  if (filter.Q) filter.Q.value = 0.7;
  filter.connect(gain);

  const a = makeOscillator(ctx, 'sine', pitch, t, end, filter);
  const b = makeOscillator(ctx, 'sine', pitch * 1.5, t, end, filter);

  // Slow 0.2 Hz LFO on gain, +/- 30%.
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.2;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = level * 0.3;
  lfo.connect(lfoDepth);
  lfoDepth.connect(gain.gain);
  lfo.start(t);
  lfo.stop(end);

  const fin = Math.min(0.4, dur * 0.4);
  const fout = Math.min(0.6, dur * 0.4);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + fin);
  const holdEnd = end - fout;
  if (holdEnd > t + fin) setParam(gain.gain, level, holdEnd);
  linearRamp(gain.gain, 0, end);

  return makeHandle(ctx, gain, panner, [a, b, lfo], dur, t);
};

/* ------------------------------------------------------------------ */
/* v2 generative voices: melody, ambient bed, risers/braams/drops      */
/* ------------------------------------------------------------------ */

const note: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const f = positive(ev.pitch, 440);
  const dur = positive(ev.dur, 0.8);
  const end = t + dur;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.min(9000, f * 5);
  if (filter.Q) filter.Q.value = 0.8;
  filter.connect(gain);
  const a = makeOscillator(ctx, 'sine', f, t, end, filter);
  const b = makeOscillator(ctx, 'triangle', f * 2.003, t, end, filter, 3);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + 0.014);
  expRamp(gain.gain, 0.0001, end);
  return makeHandle(ctx, gain, panner, [a, b], dur, t);
};

const pad: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const f = positive(ev.pitch, 146);
  const dur = positive(ev.dur, 20);
  const end = t + dur;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = f * 5.2;
  if (filter.Q) filter.Q.value = 0.7;
  filter.connect(gain);
  const a = makeOscillator(ctx, 'sine', f, t, end, filter);
  const b = makeOscillator(ctx, 'triangle', f * 1.5, t, end, filter, 5);
  const c = makeOscillator(ctx, 'sine', f * 2, t, end, filter, -4);
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.07;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = f * 1.4;
  lfo.connect(lfoDepth);
  lfoDepth.connect(filter.frequency);
  lfo.start(t);
  lfo.stop(end);
  const fin = Math.min(2.6, dur * 0.22);
  const fout = Math.min(3.4, dur * 0.28);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + fin);
  const holdEnd = end - fout;
  if (holdEnd > t + fin) setParam(gain.gain, level, holdEnd);
  linearRamp(gain.gain, 0, end);
  return makeHandle(ctx, gain, panner, [a, b, c, lfo], dur, t);
};

const drone: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const f = positive(ev.pitch, 49);
  const dur = positive(ev.dur, 20);
  const end = t + dur;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.max(180, f * 5);
  if (filter.Q) filter.Q.value = 0.6;
  filter.connect(gain);
  const a = makeOscillator(ctx, 'sine', f, t, end, filter);
  const b = makeOscillator(ctx, 'triangle', f * 1.006, t, end, filter, 3);
  const c = makeOscillator(ctx, 'sine', f * 2.002, t, end, filter, -5);
  const fin = Math.min(3.2, dur * 0.25);
  const fout = Math.min(3.2, dur * 0.25);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + fin);
  const holdEnd = end - fout;
  if (holdEnd > t + fin) setParam(gain.gain, level, holdEnd);
  linearRamp(gain.gain, 0, end);
  return makeHandle(ctx, gain, panner, [a, b, c], dur, t);
};

const air: Recipe = (ctx, dest, ev, noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const centre = positive(ev.pitch, 900);
  const dur = positive(ev.dur, 20);
  const end = t + dur;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = centre;
  if (filter.Q) filter.Q.value = 0.7;
  filter.connect(gain);
  const sources: AudioScheduledSourceNode[] = [];
  const src = makeNoiseSource(ctx, noise, t, end, filter, true);
  if (src) sources.push(src);
  else sources.push(makeOscillator(ctx, 'sine', centre * 0.25, t, end, filter)); // silent fallback if noise is absent
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.055;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = centre * 0.5;
  lfo.connect(lfoDepth);
  lfoDepth.connect(filter.frequency);
  lfo.start(t);
  lfo.stop(end);
  sources.push(lfo);
  const fin = Math.min(3, dur * 0.25);
  const fout = Math.min(3.2, dur * 0.25);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + fin);
  const holdEnd = end - fout;
  if (holdEnd > t + fin) setParam(gain.gain, level, holdEnd);
  linearRamp(gain.gain, 0, end);
  return makeHandle(ctx, gain, panner, sources, dur, t);
};

const riser: Recipe = (ctx, dest, ev, noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const dur = positive(ev.dur, 2.4);
  const end = t + dur;
  const f = positive(ev.pitch, 440);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 220;
  if (filter.Q) filter.Q.value = 0.9;
  filter.connect(gain);
  const sources: AudioScheduledSourceNode[] = [];
  const src = makeNoiseSource(ctx, noise, t, end, filter, true);
  if (src) sources.push(src);
  setParam(filter.frequency, 180, t);
  expRamp(filter.frequency, 2800, end);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = f * 0.5;
  setParam(osc.frequency, f * 0.5, t);
  expRamp(osc.frequency, f * 2, end);
  osc.connect(filter);
  osc.start(t);
  osc.stop(end);
  sources.push(osc);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level * 0.35, t + dur * 0.35);
  linearRamp(gain.gain, level, Math.max(t + 0.05, end - 0.08));
  expRamp(gain.gain, 0.0001, end);
  return makeHandle(ctx, gain, panner, sources, dur, t);
};

const braam: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const f = positive(ev.pitch, 98);
  const dur = positive(ev.dur, 2.8);
  const end = t + dur;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 2.4;
  setParam(filter.frequency, f * 2.4, t);
  expRamp(filter.frequency, Math.min(9000, f * 10), t + 0.16);
  expRamp(filter.frequency, Math.max(f * 1.6, 120), end);
  filter.connect(gain);
  const a = makeOscillator(ctx, 'sawtooth', f, t, end, filter);
  const b = makeOscillator(ctx, 'sawtooth', f * 1.007, t, end, filter, 7);
  const c = makeOscillator(ctx, 'sawtooth', f * 0.5, t, end, filter, -6);
  const sub = makeOscillator(ctx, 'sine', f * 0.5, t, end, gain);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + 0.06);
  setParam(gain.gain, level * 0.72, t + dur * 0.4);
  expRamp(gain.gain, 0.0001, end);
  return makeHandle(ctx, gain, panner, [a, b, c, sub], dur, t);
};

const drop: Recipe = (ctx, dest, ev, _noise, t) => {
  const { gain, panner } = makeOutput(ctx, dest, ev.pan);
  const level = safeGain(ev.gain);
  const f = positive(ev.pitch, 42);
  const dur = positive(ev.dur, 1.8);
  const end = t + dur;
  const a = ctx.createOscillator();
  a.type = 'sine';
  setParam(a.frequency, f * 3.4, t);
  expRamp(a.frequency, f, end);
  a.connect(gain);
  a.start(t);
  a.stop(end);
  const b = ctx.createOscillator();
  b.type = 'sine';
  setParam(b.frequency, f * 2.0, t);
  expRamp(b.frequency, f * 0.55, end);
  b.connect(gain);
  b.start(t);
  b.stop(end);
  setParam(gain.gain, 0, t);
  linearRamp(gain.gain, level, t + 0.012);
  expRamp(gain.gain, 0.0001, end);
  return makeHandle(ctx, gain, panner, [a, b], dur, t);
};

const RECIPES: Record<Voice, Recipe> = {
  chime,
  engine,
  indicator,
  meter,
  arrival,
  whoosh,
  printer,
  hum,
  note,
  pad,
  drone,
  air,
  riser,
  braam,
  drop,
};

/**
 * Build one voice's node graph for this call, schedule its envelope and
 * sources, and return a handle the engine can stop and budget.
 *
 * `when` is the absolute AudioContext time to start at (default now).
 */
export function playVoice(
  ctx: AudioContext,
  dest: AudioNode,
  voice: Voice,
  ev: AudioEvent,
  noise?: AudioBuffer | null,
  when?: number,
): VoiceHandle {
  const start = when !== undefined && Number.isFinite(when) ? when : ctx.currentTime;
  const recipe = RECIPES[voice];
  return recipe(ctx, dest, ev, noise, start);
}
