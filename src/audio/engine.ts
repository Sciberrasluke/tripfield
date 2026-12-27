/**
 * AudioEngine (D.3): owns AudioContext + master->compressor->analyser->destination, the look-ahead
 * replay scheduler on AudioContext.currentTime, voice budget (soft 28 / hard 32), scrub pass-bys,
 * visibility suspend/resume, and smoothed reactive levels. Created lazily inside the sound click in
 * actions.ts; sound is off by default. Never schedule from rAF. See docs/ARCHITECTURE.md §2.
 */
import type { PresetId } from '../render/types';
import { clamp } from '../util/clamp';
import type { AudioEvent, Voice } from './schedule';
import {
  collectLookahead,
  LOOKAHEAD_SECONDS,
  SCHEDULER_INTERVAL_MS,
  sortEvents,
} from './scheduler';
import { createNoiseBuffer, noiseSeed, playVoice, type VoiceHandle } from './voices';

export interface ReactiveLevels {
  /** Broadband time-domain RMS, 0..1, smoothed. */
  level: number;
  /** Low frequency band energy, 0..1, smoothed. */
  bass: number;
  /** High frequency band energy, 0..1, smoothed. */
  high: number;
}

export interface VisibilityDocumentLike {
  hidden?: boolean;
  visibilityState?: string;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

/** Minimal Window surface needed by AudioEngine; injectable for tests. */
export interface AudioEngineWindow {
  AudioContext?: new (options?: AudioContextOptions) => AudioContext;
  webkitAudioContext?: new (options?: AudioContextOptions) => AudioContext;
  document?: VisibilityDocumentLike;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export const MAX_VOICES = 28;
const HARD_VOICE_CAP = 32; // D.3 ceiling: core voices may overflow 28 up to this
export const PASSBY_THROTTLE_SEC = 0.08;
export const PASSBY_GAIN = 0.14;
/** Extra scheduling tail beyond `ms` so arrival voices at the replay edge play. */
const REPLAY_TAIL_SEC = 1;

interface ActiveVoice {
  handle: VoiceHandle;
  kind: Voice;
  priority: number;
  timer: ReturnType<typeof setTimeout> | null;
}

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

function priorityOf(kind: Voice): number {
  // Sustained ambient bed is protected so the piece never loses its floor.
  if (kind === 'pad' || kind === 'drone' || kind === 'air') return 3;
  // Melodic line + accents: melodic note, arrival bell, braam, sub drop and legacy core voices.
  if (kind === 'note' || kind === 'braam' || kind === 'drop'
    || kind === 'chime' || kind === 'engine' || kind === 'arrival') return 2;
  if (kind === 'riser' || kind === 'whoosh' || kind === 'hum') return 1;
  // meter / indicator / printer are the first to go under pressure.
  return 0;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? clamp(v, 0, 1) : 0;
}

/** Map an average dB level (0 dB full scale, -90 dB floor) into 0..1. */
function bandDbTo01(data: Float32Array, start: number, end: number): number {
  if (end <= start) return 0;
  let sum = 0;
  let count = 0;
  const stop = Math.min(end, data.length);
  for (let i = start; i < stop; i++) {
    const db = data[i];
    const clampedDb = Number.isFinite(db) ? clamp(db, -90, 0) : -90;
    sum += clampedDb;
    count++;
  }
  if (count === 0) return 0;
  return clamp01((sum / count + 90) / 90);
}

/**
 * D.3 AudioEngine: native Web Audio only (no files, no worklets, no network).
 *
 * enable() must be called from a click handler. It constructs the AudioContext
 * synchronously before awaiting resume(), so iOS Safari unlocks audio.
 */
export class AudioEngine {
  private seed: number;
  private win: AudioEngineWindow | undefined;

  private ctx: AudioContext | null = null;
  private pendingCtx: AudioContext | null = null;
  private disableTimer: ReturnType<typeof setTimeout> | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private captureOnly = false;
  private captureDest: MediaStreamAudioDestinationNode | null = null;
  private noise: AudioBuffer | null = null;
  private timeBuf: Float32Array<ArrayBuffer> | null = null;
  private freqBuf: Float32Array<ArrayBuffer> | null = null;

  private enabledFlag = false;
  private silenced = true;
  private presetId: PresetId = 'roads';

  private visibilityHandler: (() => void) | null = null;
  private visibilityTarget: VisibilityDocumentLike | AudioEngineWindow | null = null;

  private active: ActiveVoice[] = [];
  private replayEvents: AudioEvent[] = [];
  private replayScheduled: boolean[] = [];
  private replayNextIndex = 0;
  private replayStart = 0;
  private replayBaseSec = 0;
  private replayEndSec = 20;
  private replayInterval: ReturnType<typeof setInterval> | null = null;

  private lastPassBy = -Infinity;
  private reactive: ReactiveLevels = { level: 0, bass: 0, high: 0 };

  constructor(seed = 1, win?: AudioEngineWindow, opts?: { captureOnly?: boolean }) {
    this.seed = noiseSeed(seed);
    this.captureOnly = opts?.captureOnly === true;
    this.win =
      win ??
      (typeof window !== 'undefined' ? (window as unknown as AudioEngineWindow) : undefined);
    this.attachVisibility();
  }

  /** True when audio is switched on and a live context exists. */
  get enabled(): boolean {
    return this.enabledFlag && this.ctx !== null && this.contextState !== 'closed';
  }

  /** AudioContext.state, or 'closed' when no context is live. */
  get contextState(): string {
    const ctx = this.ctx;
    if (!ctx) return 'closed';
    return typeof ctx.state === 'string' ? ctx.state : 'closed';
  }

  /** Number of voices currently counted against the budget (test/debug aid). */
  get activeVoiceCount(): number {
    return this.active.length;
  }

  get preset(): PresetId {
    return this.presetId;
  }

  /** Store the current visual preset (drives no DSP state yet). */
  setPreset(preset: PresetId): void {
    this.presetId = preset;
  }

  /**
   * Create the AudioContext synchronously inside the call (click gesture),
   * build master → compressor → analyser → destination, then await resume().
   * Resolves true when audio is available/running, false on missing API/throw.
   */
  enable(provided?: AudioContext): Promise<boolean> {
    this.attachVisibility();
    if (this.ctx && this.enabledFlag) {
      if (this.contextState !== 'closed') return this.resumeExisting(this.ctx);
      // The context died underneath us (browser reclaimed it); drop the corpse and rebuild.
      const dead = this.ctx;
      // The replay timeline and voices belonged to the dead context. Reset them too: leaving a
      // stale replay in place keeps getReplayRemainingSec() positive on the replacement context,
      // so actions.ts believes the score is still playing and never restarts it (silent audio).
      this.resetReplay(dead.currentTime);
      this.ctx = null;
      this.enabledFlag = false;
      this.resetGraph();
      this.closeContext(dead);
    }

    this.clearDisableTimer();
    if (this.pendingCtx) {
      const old = this.pendingCtx;
      this.pendingCtx = null;
      this.closeContext(old);
    }

    let ctx: AudioContext;
    if (provided) {
      // The lazy sound runtime created and resumed this context synchronously inside the click
      // gesture before its code chunk finished loading (iOS Safari autoplay unlock).
      ctx = provided;
    } else {
      const Ctor = this.resolveCtor();
      if (!Ctor) return Promise.resolve(false);
      try {
        // SYNCHRONOUS: must happen before the first await / promise boundary.
        ctx = new Ctor();
      } catch {
        return Promise.resolve(false);
      }
    }

    try {
      this.ctx = ctx;
      this.buildGraph(ctx);
      this.enabledFlag = true;
      this.silenced = true;
      this.lastPassBy = -Infinity;
    } catch {
      this.failEnable(ctx);
      return Promise.resolve(false);
    }

    let resumed: Promise<void>;
    try {
      const result = ctx.resume();
      resumed =
        result && typeof (result as Promise<void>).then === 'function'
          ? result
          : Promise.resolve();
    } catch {
      this.failEnable(ctx);
      return Promise.resolve(false);
    }

    return resumed.then(
      () => {
        if (this.ctx !== ctx || !this.enabledFlag) return false;
        // A resume() promise can settle while the context is still suspended/interrupted
        // (iOS audio sessions, autoplay policies). Treat that as failure, not silent SOUND ON.
        if (this.contextState !== 'running') {
          this.failEnable(ctx);
          return false;
        }
        return true;
      },
      () => {
        if (this.ctx === ctx) this.failEnable(ctx);
        return false;
      },
    );
  }

  /** Alias for enable(). */
  start(): Promise<boolean> {
    return this.enable();
  }

  /**
   * Fade master to 0, stop scheduling/voices, and suspend the context after
   * 200 ms. Safe to call repeatedly. The retired context is closed on the next
   * enable() or dispose().
   */
  disable(): void {
    const ctx = this.ctx;
    this.enabledFlag = false;
    this.silenced = true;
    this.reactive = { level: 0, bass: 0, high: 0 };
    this.stopReplayTimer();
    this.replayEvents = [];
    this.replayScheduled = [];
    this.replayNextIndex = 0;
    const now = ctx ? ctx.currentTime : 0;
    this.releaseAllVoices(now);

    if (!ctx) return;

    try {
      if (this.master) {
        const gain = this.master.gain;
        if (typeof gain.cancelScheduledValues === 'function') {
          gain.cancelScheduledValues(now);
        }
        if (typeof gain.setTargetAtTime === 'function') {
          gain.setTargetAtTime(0, now, 0.05);
        } else {
          gain.value = 0;
        }
      }
    } catch {
      /* ignore */
    }

    this.ctx = null;
    this.resetGraph();
    this.pendingCtx = ctx;

    this.clearDisableTimer();
    const pending = ctx;
    this.disableTimer = setTimeout(() => {
      this.disableTimer = null;
      if (this.pendingCtx === pending) this.callAsync(() => pending.suspend());
    }, 200);
  }

  /** Rebuild the shared noise buffer when the seed changes and a context exists. */
  setSeed(seed: number): void {
    const next = noiseSeed(seed);
    if (next === this.seed) {
      if (this.ctx && !this.noise) {
        try {
          this.noise = createNoiseBuffer(this.ctx, this.seed);
        } catch {
          this.noise = null;
        }
      }
      return;
    }
    this.seed = next;
    if (this.ctx) {
      try {
        this.noise = createNoiseBuffer(this.ctx, this.seed);
      } catch {
        this.noise = null;
      }
    }
  }

  /**
   * Schedule `events` from `fromMs/1000` onward on a 100 ms timer with a 250 ms
   * look-ahead, using AudioContext.currentTime. Each event plays at most once.
   */
  startReplay(events: AudioEvent[], ms = 20000, fromMs = 0, opts?: { crossfadeSec?: number }): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabledFlag) return;

    const xfade = opts && Number.isFinite(opts.crossfadeSec) ? Math.max(0, opts.crossfadeSec as number) : 0;
    if (xfade > 0.05 && this.active.length > 0) {
      // Seamless handoff: old voices fade under the incoming score instead of cutting to silence.
      this.stopReplayTimer();
      this.replayEvents = [];
      this.replayScheduled = [];
      this.replayNextIndex = 0;
      const now = ctx.currentTime;
      const entries = this.active.slice();
      this.active.length = 0;
      for (const entry of entries) {
        if (entry.timer !== null) clearTimeout(entry.timer);
        try { entry.handle.stop(now, xfade); } catch { /* ignore */ }
        this.disconnectLater(entry.handle, xfade * 1000 + 150);
      }
    } else {
      this.stop();
    }

    const fromSec = Number.isFinite(fromMs) && fromMs > 0 ? fromMs / 1000 : 0;
    const durationSec = Number.isFinite(ms) && ms > 0 ? ms / 1000 : 0;
    const kept: AudioEvent[] = [];
    for (const ev of events) {
      if (ev.at >= fromSec) { kept.push(ev); continue; }
      // Mid-replay enable: keep sustained voices (hums, long engine notes) that are still sounding,
      // clipped so they end when the replay does.
      if (typeof ev.dur === 'number' && ev.dur > 0) {
        const remaining = ev.dur - (fromSec - ev.at);
        const leftInReplay = Math.max(0, durationSec - fromSec);
        const dur = Math.min(remaining, leftInReplay);
        if (dur > 0.05) kept.push({ ...ev, at: fromSec, dur });
      }
    }
    const trimmed: AudioEvent[] = [];
    for (const ev of kept) {
      if (typeof ev.dur === 'number' && ev.dur > 0) {
        const dur = Math.min(ev.dur, Math.max(0, durationSec - ev.at));
        if (dur > 0.05) trimmed.push({ ...ev, dur });
      } else {
        trimmed.push(ev);
      }
    }
    const list = sortEvents(trimmed);

    this.replayEvents = list;
    this.replayScheduled = new Array<boolean>(list.length).fill(false);
    this.replayNextIndex = 0;
    this.replayStart = ctx.currentTime;
    this.replayBaseSec = fromSec;
    this.replayEndSec = durationSec;
    this.silenced = false;

    const tick = (): void => this.replayTick();
    this.replayInterval = setInterval(tick, SCHEDULER_INTERVAL_MS);
    this.replayTick();
  }

  /** Seconds left before the current replay timeline reaches its scheduled end. */
  getReplayRemainingSec(): number {
    const ctx = this.ctx;
    if (!ctx || !this.enabledFlag || this.replayEvents.length === 0) return 0;
    const elapsed = this.replayBaseSec + Math.max(0, ctx.currentTime - this.replayStart);
    return Math.max(0, this.replayEndSec - elapsed);
  }

  /**
   * Extend a running replay with future events (non-decreasing `at`, on the same timeline) without
   * stopping any voice: used for the endless score stream so acts evolve without restarting audio.
   */
  appendReplay(events: AudioEvent[], endSec: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabledFlag || this.replayEvents.length === 0) return;
    // Drop already-scheduled events every few hundred entries so an hour-long ambient stream
    // does not retain every event object for the lifetime of the page.
    if (this.replayNextIndex > 512) {
      const drop = this.replayNextIndex;
      this.replayEvents = this.replayEvents.slice(drop);
      this.replayScheduled = this.replayScheduled.slice(drop);
      this.replayNextIndex = 0;
    }
    for (const ev of events) {
      this.replayEvents.push(ev);
      this.replayScheduled.push(false);
    }
    if (Number.isFinite(endSec) && endSec > this.replayEndSec) this.replayEndSec = endSec;
    if (!this.replayInterval) {
      this.replayInterval = setInterval(() => this.replayTick(), SCHEDULER_INTERVAL_MS);
    }
    this.replayTick();
  }

  /** Stop scheduling, ramp every active voice out over .05 s and stop it. */
  stop(): void {
    this.stopReplayTimer();
    this.replayEvents = [];
    this.replayScheduled = [];
    this.replayNextIndex = 0;
    const now = this.ctx ? this.ctx.currentTime : 0;
    this.releaseAllVoices(now);
    this.silenced = true;
    this.reactive = { level: 0, bass: 0, high: 0 };
  }

  /** Throttled scrub pass-by whoosh (ignored within 80 ms of the last one). */
  passBy(pan: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabledFlag) return;
    const now = ctx.currentTime;
    if (now - this.lastPassBy < PASSBY_THROTTLE_SEC) return;
    this.lastPassBy = now;
    const p = clamp(Number.isFinite(pan) ? pan : 0, -1, 1);
    const ev: AudioEvent = {
      at: 0,
      kind: 'whoosh',
      gain: PASSBY_GAIN,
      pan: p,
      dur: 0.18,
    };
    this.triggerVoice(ctx, 'whoosh', ev, now, PASSBY_GAIN, p);
  }

  /** Audio track of the capture-only destination, or null when none exists. */
  getCaptureStream(): MediaStream | null {
    return this.captureDest ? this.captureDest.stream : null;
  }

  /** Smoothly fade the master bus to silence over `sec` seconds (used at the end of a story clip). */
  fadeOut(sec = 0.5): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    try {
      const now = ctx.currentTime;
      const g = this.master.gain;
      if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(now);
      if (typeof g.setValueAtTime === 'function' && typeof g.linearRampToValueAtTime === 'function') {
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(0, now + Math.max(0.02, sec));
      } else {
        g.value = 0;
      }
    } catch { /* best effort */ }
  }

  /**
   * Read smoothed 0..1 reactive levels from the AnalyserNode. When disabled,
   * suspended, or stopped the levels decay toward zero.
   */
  readReactive(dtSec = 1 / 60): ReactiveLevels {
    const ctx = this.ctx;
    const analyser = this.analyser;
    const live =
      !!ctx &&
      !!analyser &&
      this.enabledFlag &&
      !this.silenced &&
      ctx.state === 'running';

    if (!live) return this.decayReactive(dtSec);

    let levelTarget = 0;
    let bassTarget = 0;
    let highTarget = 0;

    try {
      const fft = Math.max(1, analyser.fftSize || 256);
      if (!this.timeBuf || this.timeBuf.length !== fft) {
        this.timeBuf = new Float32Array(fft);
      }
      let rms = 0;
      if (typeof analyser.getFloatTimeDomainData === 'function') {
        analyser.getFloatTimeDomainData(this.timeBuf);
        let sum = 0;
        for (let i = 0; i < this.timeBuf.length; i++) {
          const v = this.timeBuf[i];
          sum += v * v;
        }
        rms = Math.sqrt(sum / Math.max(1, this.timeBuf.length));
      } else if (typeof analyser.getByteTimeDomainData === 'function') {
        const bytes = new Uint8Array(this.timeBuf.length);
        analyser.getByteTimeDomainData(bytes);
        let sum = 0;
        for (let i = 0; i < bytes.length; i++) {
          const v = (bytes[i] - 128) / 128;
          sum += v * v;
        }
        rms = Math.sqrt(sum / Math.max(1, bytes.length));
      }
      levelTarget = clamp01(rms * 2.5);

      const bins = Math.max(1, analyser.frequencyBinCount || 128);
      if (!this.freqBuf || this.freqBuf.length !== bins) {
        this.freqBuf = new Float32Array(bins);
      }
      if (typeof analyser.getFloatFrequencyData === 'function') {
        analyser.getFloatFrequencyData(this.freqBuf);
        const rate =
          Number.isFinite(ctx.sampleRate) && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
        const binHz = rate / fft;
        const bassEnd = Math.max(1, Math.min(bins - 1, Math.floor(250 / binHz) + 1));
        const highStart = Math.max(
          bassEnd,
          Math.min(bins - 1, Math.floor(2000 / binHz)),
        );
        bassTarget = bandDbTo01(this.freqBuf, 0, bassEnd);
        highTarget = bandDbTo01(this.freqBuf, highStart, bins);
      }
    } catch {
      /* analyser unavailable: decay towards silence below */
    }

    const dt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(0.1, dtSec) : 1 / 60;
    const k = 1 - Math.pow(0.75, dt * 60); // frame-rate independent version of smooth(…, 0.25)
    this.reactive.level += (levelTarget - this.reactive.level) * k;
    this.reactive.bass += (bassTarget - this.reactive.bass) * k;
    this.reactive.high += (highTarget - this.reactive.high) * k;
    return { ...this.reactive };
  }

  /** Close the context, clear timers/voices and remove visibility listeners. */
  dispose(): void {
    this.stop();
    this.enabledFlag = false;
    this.silenced = true;
    this.clearDisableTimer();
    this.detachVisibility();
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      this.closeContext(ctx);
    }
    if (this.pendingCtx) {
      const pending = this.pendingCtx;
      this.pendingCtx = null;
      this.closeContext(pending);
    }
    this.resetGraph();
    this.reactive = { level: 0, bass: 0, high: 0 };
  }

  /* ---------------------------------------------------------------- */
  /* internals                                                         */
  /* ---------------------------------------------------------------- */

  private resolveCtor(): AudioContextCtor | null {
    const w = this.win;
    if (!w) return null;
    const ctor = w.AudioContext ?? w.webkitAudioContext;
    return typeof ctor === 'function' ? ctor : null;
  }

  private buildGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = 0.8;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.7;

    master.connect(compressor);
    compressor.connect(analyser);
    if (this.captureOnly) {
      // Story-video export: route the score into a MediaStreamDestination (MediaRecorder audio
      // track) instead of the speakers, so the same synth voices/score can be muxed into the MP4.
      try {
        const dest = ctx.createMediaStreamDestination();
        analyser.connect(dest);
        this.captureDest = dest;
      } catch {
        this.captureDest = null;
        analyser.connect(ctx.destination);
      }
    } else {
      analyser.connect(ctx.destination);
    }

    this.master = master;
    this.analyser = analyser;
    this.timeBuf = new Float32Array(analyser.fftSize || 256);
    this.freqBuf = new Float32Array(analyser.frequencyBinCount || 128);

    try {
      this.noise = createNoiseBuffer(ctx, this.seed);
    } catch {
      this.noise = null;
    }
  }

  private resetGraph(): void {
    this.master = null;
    this.analyser = null;
    this.captureDest = null;
    this.noise = null;
    this.timeBuf = null;
    this.freqBuf = null;
  }

  private failEnable(ctx: AudioContext): void {
    this.enabledFlag = false;
    if (this.ctx === ctx) this.ctx = null;
    // Same dead-context trap as the closed branch: clear the old replay timeline/voices so the
    // next successful enable() can restart the score instead of inheriting stale remaining time.
    this.resetReplay(ctx.currentTime);
    this.resetGraph();
    this.closeContext(ctx);
  }

  private resumeExisting(ctx: AudioContext): Promise<boolean> {
    try {
      const result = ctx.resume();
      return Promise.resolve(result).then(
        () => {
          if (this.ctx !== ctx || !this.enabledFlag) return false;
          if (this.contextState !== 'running') {
            this.failEnable(ctx);
            return false;
          }
          return true;
        },
        () => {
          // resume() rejected (e.g. context closed/interrupted): tear the dead context down so
          // enabledFlag/ctx do not stay stale while the UI reports sound off.
          if (this.ctx === ctx) this.failEnable(ctx);
          return false;
        },
      );
    } catch {
      this.failEnable(ctx);
      return Promise.resolve(false);
    }
  }

  private closeContext(ctx: AudioContext): void {
    try {
      if (typeof ctx.close !== 'function') return;
      const result = ctx.close();
      if (result && typeof (result as Promise<void>).then === 'function') {
        void (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* ignore */
    }
  }

  private callAsync(fn: () => Promise<void> | void): void {
    try {
      const result = fn();
      if (result && typeof (result as Promise<void>).then === 'function') {
        void (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* ignore */
    }
  }

  private clearDisableTimer(): void {
    if (this.disableTimer !== null) {
      clearTimeout(this.disableTimer);
      this.disableTimer = null;
    }
  }

  private attachVisibility(): void {
    if (this.visibilityHandler) return;
    const doc = this.win?.document;
    const target: VisibilityDocumentLike | AudioEngineWindow | null =
      doc && typeof doc.addEventListener === 'function'
        ? doc
        : this.win && typeof this.win.addEventListener === 'function'
          ? this.win
          : null;
    if (!target || typeof target.addEventListener !== 'function') return;
    this.visibilityHandler = () => this.onVisibilityChange();
    this.visibilityTarget = target;
    target.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private detachVisibility(): void {
    if (this.visibilityHandler && this.visibilityTarget) {
      try {
        if (typeof this.visibilityTarget.removeEventListener === 'function') {
          this.visibilityTarget.removeEventListener(
            'visibilitychange',
            this.visibilityHandler,
          );
        }
      } catch {
        /* ignore */
      }
    }
    this.visibilityHandler = null;
    this.visibilityTarget = null;
  }

  private onVisibilityChange(): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabledFlag) return;
    const doc = this.win?.document;
    const hidden = doc?.hidden === true || doc?.visibilityState === 'hidden';
    if (hidden) {
      this.callAsync(() => ctx.suspend());
    } else {
      this.callAsync(() => ctx.resume());
    }
  }

  private stopReplayTimer(): void {
    if (this.replayInterval !== null) {
      clearInterval(this.replayInterval);
      this.replayInterval = null;
    }
  }

  /**
   * Drop all replay bookkeeping and release active voices. Used when the AudioContext dies or
   * fails to resume: without it getReplayRemainingSec() keeps reporting time left on a timeline
   * that no longer exists, so actions.ts skips startReplay() on the replacement context.
   */
  private resetReplay(now = this.ctx ? this.ctx.currentTime : 0): void {
    this.stopReplayTimer();
    this.replayEvents = [];
    this.replayScheduled = [];
    this.replayNextIndex = 0;
    this.replayStart = 0;
    this.replayBaseSec = 0;
    this.replayEndSec = 20;
    this.silenced = true;
    this.reactive = { level: 0, bass: 0, high: 0 };
    this.releaseAllVoices(now);
  }

  private releaseAllVoices(now: number): void {
    const entries = this.active.slice();
    this.active.length = 0;
    for (const entry of entries) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      try {
        entry.handle.stop(now);
      } catch {
        /* ignore */
      }
      this.disconnectLater(entry.handle);
    }
  }

  /** Detach a finished voice's output chain so nodes do not accumulate on the master bus. */
  private disconnectLater(handle: VoiceHandle, delay = 130): void {
    const drop = (): void => {
      try {
        const g = handle.gain as unknown as { disconnect?: () => void };
        if (typeof g.disconnect === 'function') g.disconnect();
      } catch { /* mock or already detached */ }
      try {
        const p = handle.panner as unknown as { disconnect?: () => void } | null;
        if (p && typeof p.disconnect === 'function') p.disconnect();
      } catch { /* ignore */ }
      try {
        for (const src of handle.sources) {
          const s = src as unknown as { disconnect?: () => void };
          if (typeof s.disconnect === 'function') s.disconnect();
        }
      } catch { /* ignore */ }
    };
    try {
      setTimeout(drop, Math.max(0, delay));
    } catch {
      drop();
    }
  }

  /** Make room under MAX_VOICES; evict lowest-priority voices first. */
  private canPlay(kind: Voice): boolean {
    const priority = priorityOf(kind);
    if (this.active.length >= HARD_VOICE_CAP) return false;
    while (this.active.length >= MAX_VOICES) {
      if (priority === 0) return false;
      let victimIndex = -1;
      let victimPriority = priority;
      for (let i = 0; i < this.active.length; i++) {
        const p = this.active[i].priority;
        if (p < victimPriority) {
          victimIndex = i;
          victimPriority = p;
        }
      }
      // Core voices (chime / arrival / engine) may overflow the soft budget up to the D.3 ceiling
      // rather than being silently skipped when every slot is already core.
      if (victimIndex < 0) return priority < 2 ? false : true;
      const [victim] = this.active.splice(victimIndex, 1);
      if (victim.timer !== null) clearTimeout(victim.timer);
      try {
        victim.handle.stop(this.ctx ? this.ctx.currentTime : 0);
      } catch {
        /* ignore */
      }
      this.disconnectLater(victim.handle);
    }
    return true;
  }

  private triggerVoice(
    ctx: AudioContext,
    kind: Voice,
    ev: AudioEvent,
    when: number,
    gain: number,
    pan: number,
  ): boolean {
    if (!this.master) return false;
    if (!this.canPlay(kind)) return false;
    const event: AudioEvent = { ...ev, kind, gain, pan };
    let handle: VoiceHandle;
    try {
      handle = playVoice(ctx, this.master, kind, event, this.noise, when);
    } catch {
      return false;
    }
    const entry: ActiveVoice = {
      handle,
      kind,
      priority: priorityOf(kind),
      timer: null,
    };
    const delaySec = Math.max(0, when - ctx.currentTime) + Math.max(0, handle.duration);
    const endAt = ctx.currentTime + delaySec;
    const retire = (): void => {
      // Retire on the AudioContext clock, not wall time: while the context is suspended
      // (hidden tab / interruption) currentTime freezes, so sustained voices must keep waiting.
      if (this.ctx !== ctx) {
        const idx0 = this.active.indexOf(entry);
        if (idx0 >= 0) this.active.splice(idx0, 1);
        this.disconnectLater(handle, 0);
        return;
      }
      const now = ctx.currentTime;
      if (now + 0.02 < endAt) {
        const waitMs = Math.max(50, Math.min(1000, (endAt - now) * 1000));
        entry.timer = setTimeout(retire, waitMs);
        return;
      }
      const idx = this.active.indexOf(entry);
      if (idx >= 0) this.active.splice(idx, 1);
      this.disconnectLater(handle, 0);
    };
    entry.timer = setTimeout(retire, Math.max(1, delaySec * 1000));
    this.active.push(entry);
    this.silenced = false;
    return true;
  }

  private replayTick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabledFlag) {
      this.stopReplayTimer();
      return;
    }
    const now = ctx.currentTime;
    const elapsed = this.replayBaseSec + Math.max(0, now - this.replayStart);
    const until = elapsed + LOOKAHEAD_SECONDS;
    const batch = collectLookahead(this.replayEvents, this.replayNextIndex, until);
    this.replayNextIndex = batch.end;

    for (let i = batch.start; i < batch.end; i++) {
      if (this.replayScheduled[i]) continue;
      this.replayScheduled[i] = true;
      const ev = this.replayEvents[i];
      const delay = Math.max(0, ev.at - elapsed);
      const when = now + delay;
      this.triggerVoice(ctx, ev.kind, ev, when, ev.gain, ev.pan);
    }

    if (
      this.replayNextIndex >= this.replayEvents.length ||
      elapsed >= this.replayEndSec + REPLAY_TAIL_SEC
    ) {
      this.stopReplayTimer();
    }
  }

  private decayReactive(dtSec = 1 / 60): ReactiveLevels {
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(0.1, dtSec) : 1 / 60;
    const decay = Math.pow(0.8, dt * 60);
    const snap = (v: number): number => {
      if (!Number.isFinite(v)) return 0;
      const next = clamp01(v * decay);
      return next < 0.001 ? 0 : next;
    };
    this.reactive.level = snap(this.reactive.level);
    this.reactive.bass = snap(this.reactive.bass);
    this.reactive.high = snap(this.reactive.high);
    return { ...this.reactive };
  }
}
