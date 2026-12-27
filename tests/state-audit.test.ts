/**
 * Regression tests for the state/correctness audit fixes:
 * - dead AudioContext replay reset (audio/engine.ts enable() closed branch)
 * - presetCamera frames the programme's act-0 work (store.ts / scene.ts)
 * - story segments start from the work on screen during the pre-boundary dissolve (scene.ts)
 * - aggregate reveal quantisation (scene.ts aggregateRevealDue)
 * - sceneFor cache / SET_CUTOFF range memoisation keep their observable behaviour
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTrips } from '../src/data/index';
import { AudioEngine, type AudioEngineWindow } from '../src/audio/engine';
import { artTypeCount } from '../src/render/arttypes';
import { loadArtBuilders } from '../src/render/artRuntime';
import { ACT_MS, actRef, cycleAt, styleForAct, styleIndexOf } from '../src/render/cycle';
import { PRESETS } from '../src/render/presets/index';
import { buildProgramme } from '../src/render/programme';
import type { PresetId } from '../src/render/types';
import {
  AGGREGATE_REVEAL_STEP,
  aggregateRevealDue,
  artIndexForAct0,
  cameraOf,
  crossesTrip,
  sceneFor,
  storySegmentsFor,
} from '../src/app/scene';
import { createInitialState, presetCamera, reduce } from '../src/app/store';

const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const tMax = Math.max(...trips.map((t) => t.t0));
const tMin = Math.min(...trips.map((t) => t.t0));
const programme = buildProgramme(trips);
const PRESET_IDS: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];

/* ------------------------------------------------------------------ */
/* Fake Web Audio (probe for the dead-context replay bug)              */
/* ------------------------------------------------------------------ */

interface ParamCall {
  method: string;
  value?: number;
  time?: number;
  constant?: number;
}

class FakeParam {
  value: number;
  calls: ParamCall[] = [];

  constructor(value = 0) {
    this.value = value;
  }

  setValueAtTime(value: number, time: number): FakeParam {
    this.value = value;
    this.calls.push({ method: 'setValueAtTime', value, time });
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): FakeParam {
    this.value = value;
    this.calls.push({ method: 'linearRampToValueAtTime', value, time });
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): FakeParam {
    this.value = value;
    this.calls.push({ method: 'exponentialRampToValueAtTime', value, time });
    return this;
  }

  setTargetAtTime(value: number, time: number, constant: number): FakeParam {
    this.value = value;
    this.calls.push({ method: 'setTargetAtTime', value, time, constant });
    return this;
  }

  cancelScheduledValues(time: number): FakeParam {
    this.calls.push({ method: 'cancelScheduledValues', time });
    return this;
  }
}

class FakeNode {
  connections: Array<FakeNode | FakeParam> = [];

  connect(dest: FakeNode | FakeParam): FakeNode | FakeParam {
    this.connections.push(dest);
    return dest;
  }

  disconnect(): void {
    this.connections.length = 0;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam(1);
}

class FakeStereoPanner extends FakeNode {
  pan = new FakeParam(0);
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
  started: number[] = [];
  stopped: number[] = [];

  start(time: number): void {
    this.started.push(time);
  }

  stop(time: number): void {
    this.stopped.push(time);
  }
}

class FakeBufferSource extends FakeNode {
  buffer: FakeAudioBuffer | null = null;
  loop = false;
  started: number[] = [];
  stopped: number[] = [];

  start(time: number): void {
    this.started.push(time);
  }

  stop(time: number): void {
    this.stopped.push(time);
  }
}

class FakeBiquad extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
  detune = new FakeParam(0);
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam(-24);
  knee = new FakeParam(30);
  ratio = new FakeParam(12);
  attack = new FakeParam(0.003);
  release = new FakeParam(0.25);
}

class FakeDestination extends FakeNode {}

class FakeAnalyser extends FakeNode {
  private fft = 2048;
  smoothingTimeConstant = 0.8;

  get fftSize(): number {
    return this.fft;
  }

  set fftSize(n: number) {
    this.fft = n;
  }

  get frequencyBinCount(): number {
    return this.fft >> 1;
  }

  getFloatTimeDomainData(array: Float32Array): void {
    array.fill(0);
  }

  getFloatFrequencyData(array: Float32Array): void {
    array.fill(-Infinity);
  }
}

class FakeAudioBuffer {
  readonly channels: Float32Array[];

  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }

  get duration(): number {
    return this.length / this.sampleRate;
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? this.channels[0];
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];

  sampleRate = 48000;
  currentTime = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new FakeDestination();
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;

  gains: FakeGain[] = [];
  oscillators: FakeOscillator[] = [];
  bufferSources: FakeBufferSource[] = [];
  biquads: FakeBiquad[] = [];
  compressors: FakeCompressor[] = [];
  analysers: FakeAnalyser[] = [];
  panners: FakeStereoPanner[] = [];

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createGain(): FakeGain {
    const n = new FakeGain();
    this.gains.push(n);
    return n;
  }

  createOscillator(): FakeOscillator {
    const n = new FakeOscillator();
    this.oscillators.push(n);
    return n;
  }

  createBufferSource(): FakeBufferSource {
    const n = new FakeBufferSource();
    this.bufferSources.push(n);
    return n;
  }

  createBiquadFilter(): FakeBiquad {
    const n = new FakeBiquad();
    this.biquads.push(n);
    return n;
  }

  createDynamicsCompressor(): FakeCompressor {
    const n = new FakeCompressor();
    this.compressors.push(n);
    return n;
  }

  createAnalyser(): FakeAnalyser {
    const n = new FakeAnalyser();
    this.analysers.push(n);
    return n;
  }

  createStereoPanner(): FakeStereoPanner {
    const n = new FakeStereoPanner();
    this.panners.push(n);
    return n;
  }

  createBuffer(channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer(channels, length, sampleRate);
  }

  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.suspendCalls++;
    if (this.state !== 'closed') this.state = 'suspended';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls++;
    this.state = 'closed';
    return Promise.resolve();
  }
}

function makeFakeDoc() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    hidden: false,
    visibilityState: 'visible',
    addEventListener(type: string, fn: () => void): void {
      const set = listeners.get(type) ?? new Set<() => void>();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: () => void): void {
      listeners.get(type)?.delete(fn);
    },
  };
}

function fakeWin(): { win: AudioEngineWindow } {
  return {
    win: { AudioContext: FakeAudioContext, document: makeFakeDoc() } as unknown as AudioEngineWindow,
  };
}

beforeAll(async () => {
  await loadArtBuilders();
});

beforeEach(() => {
  FakeAudioContext.instances = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AudioEngine dead-context replay reset', () => {
  it('enable() after the AudioContext closed clears the old timeline so a restart happens', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(5, win);
    await engine.enable();
    const ctx1 = FakeAudioContext.instances[0]!;
    ctx1.currentTime = 20;
    engine.startReplay([{ at: 0.05, kind: 'chime', gain: 0.22, pan: 0 }], 16000, 0);
    expect(engine.activeVoiceCount).toBe(1);
    expect(engine.getReplayRemainingSec()).toBeGreaterThan(10);
    const osc = ctx1.oscillators[0]!;

    // The browser reclaims the context underneath the engine.
    ctx1.state = 'closed';
    expect(engine.enabled).toBe(false);
    expect(await engine.enable()).toBe(true);
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(ctx1.closeCalls).toBe(1);
    const ctx2 = FakeAudioContext.instances[1]!;

    // Stale replay timeline/voices are gone: remaining is 0, so actions.ts sees nothing
    // playing and calls startReplay() on the replacement context.
    expect(engine.activeVoiceCount).toBe(0);
    expect(engine.getReplayRemainingSec()).toBe(0);
    expect(osc.stopped.length).toBeGreaterThan(0);

    // No leftover interval schedules the dead replay on the new context.
    vi.advanceTimersByTime(600);
    expect(ctx2.oscillators).toHaveLength(0);

    // A fresh replay on the replacement context schedules normally.
    ctx2.currentTime = 3;
    engine.startReplay([{ at: 0.05, kind: 'chime', gain: 0.22, pan: 0 }], 16000, 0);
    expect(engine.getReplayRemainingSec()).toBeCloseTo(16, 5);
    expect(engine.activeVoiceCount).toBe(1);
    expect(ctx2.oscillators.length).toBeGreaterThan(0);
    engine.dispose();
  });
});

describe('presetCamera matches the displayed act-0 work', () => {
  it('uses the programme work the controller shows at act 0 (not always canonical index 0)', () => {
    const differing: PresetId[] = [];
    for (const id of PRESET_IDS) {
      const works = programme.chapters[id].works;
      expect(works.length).toBeGreaterThanOrEqual(3);
      const expected = works[0].artIndex;
      expect(artIndexForAct0(trips, id)).toBe(expected);
      // actRef(0, …) is what the controller's refFor(s, 0) returns.
      expect(actRef(0, works.length, 7, works).artTypeIndex).toBe(expected);
      if (expected !== 0) differing.push(id);
    }
    // The fixture's programme opens at least one view on a non-canonical work; otherwise the
    // old hard-coded artIndex 0 would have been indistinguishable.
    expect(differing.length).toBeGreaterThan(0);
  });

  it('frames that work: presetCamera equals sceneFor(cutoff, art-0 work) for every view', () => {
    const seed = 99;
    const cutoff = Math.round((tMin + tMax) / 2);
    for (const id of PRESET_IDS) {
      const art = artIndexForAct0(trips, id);
      const sceneCutoff = PRESETS[id].aggregate || id === 'receipt' ? cutoff : Infinity;
      const cam = presetCamera(trips, id, cutoff, seed);
      expect(cam).toEqual(cameraOf(sceneFor(id, trips, sceneCutoff, seed, art)));
      // The controller's first buildScene() asks for the same key, so it reuses this scene.
      expect(sceneFor(id, trips, sceneCutoff, seed, art)).toBe(sceneFor(id, trips, sceneCutoff, seed, art));
      if (art !== 0) {
        // The canonical art-0 camera is a different scene's camera, not the displayed work's.
        expect(cam).not.toEqual(cameraOf(sceneFor(id, trips, sceneCutoff, seed, 0)));
      }
    }
  });

  it('LOADED/SET_PRESET derive the default camera from the same act-0 work', () => {
    const s0 = createInitialState(31);
    const loaded = reduce(s0, { type: 'LOADED', trips });
    expect(loaded.camera).toEqual(presetCamera(trips, loaded.presetId, loaded.cutoff, 31));
    for (const id of PRESET_IDS) {
      const next = reduce(loaded, { type: 'SET_PRESET', id });
      if (next.presetId !== id) continue;
      expect(next.camera).toEqual(presetCamera(trips, id, loaded.cutoff, 31));
    }
  });
});

describe('story segments during the pre-boundary dissolve', () => {
  const works = programme.chapters.roads.works;

  it('segment 0 is the on-screen work while cycleAct still names the outgoing act', () => {
    // Mid-dissolve: act 1 has been entered on screen (sceneArtIndex/cycleStyle), clock still at 0.
    const segs = storySegmentsFor('roads', 7, works, {
      clockAct: 0, incomingAct: 1, sceneArtIndex: works[1].artIndex, style: works[1].style,
    });
    expect(segs).toHaveLength(3);
    expect(segs[0].artIndex).toBe(works[1].artIndex);
    expect(segs[0].style).toEqual(works[1].style);
    expect(segs[0].styleIndex).toBe(styleIndexOf(works[1].style));
    // Remaining clips continue after the on-screen act, not from the outgoing one.
    expect(segs[1].artIndex).toBe(works[2].artIndex);
    expect(segs[2].artIndex).toBe(works[3].artIndex);
    if (works[1].artIndex !== works[0].artIndex) {
      expect(segs[0].artIndex).not.toBe(works[0].artIndex);
    }
  });

  it('advances correctly across the cycle wrap (incoming act 0, clock still on the last act)', () => {
    const last = works.length - 1;
    const segs = storySegmentsFor('roads', 7, works, {
      clockAct: last, incomingAct: 0, sceneArtIndex: works[0].artIndex, style: works[0].style,
    });
    expect(segs).toHaveLength(3);
    expect(segs[0].artIndex).toBe(works[0].artIndex);
    expect(segs[1].artIndex).toBe(works[1].artIndex);
    expect(segs[2].artIndex).toBe(works[2].artIndex);
  });

  it('outside the dissolve segment 0 is the act the clock is on', () => {
    const segs = storySegmentsFor('roads', 7, works, {
      clockAct: 2, incomingAct: 2, sceneArtIndex: works[2].artIndex, style: works[2].style,
    });
    expect(segs[0].artIndex).toBe(works[2].artIndex);
    expect(segs[0].style).toEqual(works[2].style);
    expect(segs[1].artIndex).toBe(works[3].artIndex);
    expect(segs[2].artIndex).toBe(works[4].artIndex);
  });

  it('without a programme the fallback sequence also starts from what is on screen', () => {
    const seed = 7;
    const count = artTypeCount('roads');
    const onScreen = actRef(1, count, seed);
    const segs = storySegmentsFor('roads', seed, undefined, {
      clockAct: 0, incomingAct: 1, sceneArtIndex: onScreen.artTypeIndex, style: onScreen.style,
    });
    expect(segs[0].artIndex).toBe(onScreen.artTypeIndex);
    expect(segs[0].style).toEqual(onScreen.style);
    expect(segs[0].styleIndex).toBe(onScreen.style.phase);
    expect(segs[1].artIndex).toBe(actRef(2, count, seed).artTypeIndex);
    expect(segs[1].style).toEqual(styleForAct(2, seed));

    const still = storySegmentsFor('roads', seed, undefined, {
      clockAct: 0, incomingAct: -1, sceneArtIndex: 0, style: styleForAct(0, seed),
    });
    expect(still[0].artIndex).toBe(0);
    expect(still[1].artIndex).toBe(actRef(1, count, seed).artTypeIndex);
  });
});

describe('aggregate reveal quantisation', () => {
  const span = 10_000;
  const lo = 1_000;
  const hi = lo + span;

  it('rebuilds at 25% steps and always at full history', () => {
    expect(AGGREGATE_REVEAL_STEP).toBe(0.25);
    expect(aggregateRevealDue(lo, null, hi, span)).toBe(true);
    // A 10% move used to trigger a rebuild (~10 per reveal); now it does not.
    expect(aggregateRevealDue(lo + span * 0.10, lo + 1, hi, span)).toBe(false);
    expect(aggregateRevealDue(lo + span * 0.24, lo, hi, span)).toBe(false);
    expect(aggregateRevealDue(lo + span * 0.25, lo, hi, span)).toBe(true);
    // Full history always rebuilds, however small the last step.
    expect(aggregateRevealDue(hi - 0.2, hi - span * 0.9, hi, span)).toBe(true);
  });

  it('a 9 s clock reveal rebuilds far less often and still ends on the full scene', () => {
    const works = programme.chapters.clock.works;
    const count = artTypeCount('clock');
    const run = (legacy: boolean): { rebuilds: number; built: number | null } => {
      let built: number | null = null;
      let dispatched: number | null = null;
      let rebuilds = 0;
      for (let f = 0; f <= 564; f++) {
        const ms = Math.min(9000, f * 16);
        const cutoff = cycleAt(ms, tMin, tMax, count, 7, ACT_MS, works).cutoff;
        // applyCycleFrame only dispatches SET_CUTOFF when the cutoff moved more than 0.5 ms.
        if (dispatched !== null && Math.abs(cutoff - dispatched) <= 0.5) continue;
        dispatched = cutoff;
        const due = legacy
          ? built === null || cutoff >= tMax - 0.5 || Math.abs(cutoff - built) >= (tMax - tMin) * 0.10
          : aggregateRevealDue(cutoff, built, tMax, tMax - tMin);
        // sync() also requires a trip crossing between the built cutoff and the new cutoff.
        if (due && (built === null || crossesTrip(trips, built, cutoff))) {
          built = cutoff;
          rebuilds++;
        }
      }
      return { rebuilds, built };
    };
    const now = run(false);
    const legacy = run(true);
    expect(now.rebuilds).toBeLessThanOrEqual(6);
    expect(now.rebuilds).toBeGreaterThanOrEqual(3);
    expect(now.rebuilds).toBeLessThan(legacy.rebuilds);
    expect(now.built).toBeGreaterThanOrEqual(tMax - 0.5);
  });
});

describe('scene cache + store range memoisation keep observable behaviour', () => {
  it('sceneFor returns the cached object for the same key and rebuilds for a new cutoff', () => {
    const a = sceneFor('clock', trips, tMin + 1000, 3, 1);
    expect(sceneFor('clock', trips, tMin + 1000, 3, 1)).toBe(a);
    // A newer cutoff for the same work supersedes the old reveal scene (no stale retention).
    const b = sceneFor('clock', trips, tMin + 2000, 3, 1);
    expect(b).not.toBe(a);
    expect(sceneFor('clock', trips, tMin + 2000, 3, 1)).toBe(b);
    // A different art work keeps its own cached scene.
    const other = sceneFor('clock', trips, tMin + 2000, 3, 2);
    expect(other).not.toBe(b);
    expect(sceneFor('clock', trips, tMin + 2000, 3, 1)).toBe(b);
  });

  it('SET_CUTOFF clamping is unchanged across repeated dispatches', () => {
    const loaded = reduce(createInitialState(7), { type: 'LOADED', trips });
    const mid = Math.round((tMin + tMax) / 2);
    let s = loaded;
    for (let i = 0; i < 5; i++) {
      s = reduce(s, { type: 'SET_CUTOFF', ms: mid });
      expect(s.cutoff).toBe(mid);
    }
    expect(reduce(s, { type: 'SET_CUTOFF', ms: tMin - 999 }).cutoff).toBe(tMin);
    expect(reduce(s, { type: 'SET_CUTOFF', ms: tMax + 999 }).cutoff).toBe(tMax);
    expect(s.trips).toBe(trips);
  });
});
