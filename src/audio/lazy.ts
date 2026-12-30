/**
 * Lazy sound runtime for the entry controller. The audio chunk (AudioEngine + procedural score)
 * is only fetched when the visitor first turns sound on, keeping it out of the boot/landing JS.
 * The AudioContext is still created and resumed synchronously inside the click turn before the
 * chunk request resolves, so iOS Safari's autoplay unlock is preserved.
 */
import type { AudioEngine, ReactiveLevels } from './engine';
import type { AudioEvent } from './schedule';
import type { PresetId } from '../render/types';

type AudioEngineCtor = typeof import('./engine').AudioEngine;
type AudioSchedule = typeof import('./schedule');
type AudioComposed = typeof import('./score2');

let EngineCtor: AudioEngineCtor | null = null;
let scheduleMod: AudioSchedule | null = null;
let composedMod: AudioComposed | null = null;
let loading: Promise<void> | null = null;

function loadAudioRuntime(): Promise<void> {
  if (EngineCtor && scheduleMod) return Promise.resolve();
  if (!loading) {
    loading = Promise.all([import('./engine'), import('./schedule'), import('./score2')])
      .then(([engineMod, schedMod, composeMod]) => {
        EngineCtor = engineMod.AudioEngine;
        scheduleMod = schedMod;
        composedMod = composeMod;
      })
      .catch((err) => { loading = null; throw err; });
  }
  return loading;
}

/** Warm the audio chunk in the background so the first sound click never waits on the network. */
export function preloadAudioRuntime(): Promise<void> {
  return loadAudioRuntime();
}

/** True once the lazy audio chunk is available. */
export function audioRuntimeReady(): boolean {
  return EngineCtor !== null && scheduleMod !== null;
}

/** Pure score builder; only valid after the audio runtime loaded (i.e. while sound is enabled). */
export function buildReplayEvents(...args: Parameters<AudioSchedule['buildReplayEvents']>): AudioEvent[] {
  if (!scheduleMod) throw new Error('Audio runtime has not loaded');
  return scheduleMod.buildReplayEvents(...args);
}

/**
 * Phase-1 composed score builder (docs/2026-12-29-phase1-registers-design.md §3.3): one act of
 * the composed generative score (groove clock + moving harmony + melody contour + phrases).
 * Only valid after the audio runtime loaded.
 */
export function buildComposedEvents(...args: Parameters<AudioComposed['buildComposedScore']>): AudioEvent[] {
  if (!composedMod) throw new Error('Audio runtime has not loaded');
  return composedMod.buildComposedScore(...args);
}

export class LazyAudioEngine {
  private impl: AudioEngine | null = null;
  private pending = false;
  private pendingCtx: AudioContext | null = null;
  private cancelled = false;

  constructor(private readonly seed: number) {}

  get enabled(): boolean {
    return this.impl?.enabled ?? false;
  }

  /** True while the audio chunk is loading / context is being unlocked. */
  get enabling(): boolean {
    return this.pending;
  }

  /** Create/unlock the AudioContext in the click turn, then load the audio chunk and enable. */
  enable(): Promise<boolean> {
    if (this.impl) return this.impl.enable();
    if (this.pending) return Promise.resolve(false);
    this.pending = true;
    this.cancelled = false;

    // SYNCHRONOUS inside the click turn (before any await): create and resume the context.
    let ctx: AudioContext | null = null;
    if (typeof window !== 'undefined') {
      const w = window as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext };
      const Ctor = w.AudioContext ?? w.webkitAudioContext;
      if (typeof Ctor === 'function') {
        try {
          ctx = new Ctor();
          const resumed = ctx.resume();
          if (resumed && typeof resumed.catch === 'function') resumed.catch(() => undefined);
        } catch {
          ctx = null;
        }
      }
    }
    this.pendingCtx = ctx;

    return loadAudioRuntime().then(() => {
      const pre = this.pendingCtx;
      this.pendingCtx = null;
      this.pending = false;
      if (this.cancelled || !EngineCtor) {
        if (pre) { try { void pre.close(); } catch { /* ignore */ } }
        return false;
      }
      if (!this.impl) this.impl = new EngineCtor(this.seed);
      const attempt = pre ? this.impl.enable(pre) : this.impl.enable();
      return attempt.catch(() => false);
    }).catch(() => {
      const pre = this.pendingCtx;
      this.pendingCtx = null;
      this.pending = false;
      if (pre) { try { void pre.close(); } catch { /* ignore */ } }
      return false;
    });
  }

  disable(): void {
    if (this.pending) {
      this.cancelled = true;
      if (this.pendingCtx) { try { void this.pendingCtx.close(); } catch { /* ignore */ } }
      this.pendingCtx = null;
      return;
    }
    this.impl?.disable();
  }

  stop(): void { this.impl?.stop(); }
  setPreset(id: PresetId): void { this.impl?.setPreset(id); }
  startReplay(...args: Parameters<AudioEngine['startReplay']>): void { this.impl?.startReplay(...args); }
  appendReplay(...args: Parameters<AudioEngine['appendReplay']>): void { this.impl?.appendReplay(...args); }
  getReplayRemainingSec(): number { return this.impl?.getReplayRemainingSec() ?? 0; }
  readReactive(dtSec: number): ReactiveLevels {
    return this.impl?.readReactive(dtSec) ?? { level: 0, bass: 0, high: 0 };
  }
}
