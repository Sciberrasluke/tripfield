import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trip } from '../src/data/types';
import type { PresetId } from '../src/render/types';
import {
  buildReplayEvents,
  MAX_SAMPLED_TRIPS,
  REPLAY_SECONDS,
  type AudioEvent,
  type Voice,
} from '../src/audio/schedule';
import {
  collectLookahead,
  dueEvents,
  LOOKAHEAD_SECONDS,
  SCHEDULER_INTERVAL_MS,
  sortEvents,
} from '../src/audio/scheduler';
import {
  createNoiseBuffer,
  NOISE_SECONDS,
  noiseSeed,
  playVoice,
} from '../src/audio/voices';
import {
  AudioEngine,
  MAX_VOICES,
  PASSBY_THROTTLE_SEC,
  type AudioEngineWindow,
} from '../src/audio/engine';

const BASE = Date.UTC(2025, 0, 1, 0, 0, 0);
let seq = 0;

function trip(over: Partial<Trip> = {}): Trip {
  seq++;
  return {
    t0: BASE + seq * 60_000,
    t1: BASE + seq * 60_000 + 600_000,
    lat0: 3,
    lng0: 101,
    lat1: 3.1,
    lng1: 101.1,
    km: 5,
    fare: 10,
    currency: 'MYR',
    provider: 'uber',
    product: 'UberX',
    city: 'KL',
    status: 'completed',
    cancelled: false,
    hour: 0,
    weekday: 0,
    month: 1,
    minutes: 10,
    speedKmh: 30,
    bearing: 90,
    fareRank: 0.5,
    ...over,
  };
}

function byKind(events: readonly AudioEvent[], kind: Voice): AudioEvent[] {
  return events.filter((e) => e.kind === kind);
}

function sortedAt(events: readonly AudioEvent[]): number[] {
  return events.map((e) => e.at).sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ */
/* Fake Web Audio (minimal, faithful enough for graph + lifecycle)     */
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
  timeData: Float32Array | null = null;
  freqData: Float32Array | null = null;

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
    if (this.timeData) {
      array.set(this.timeData.subarray(0, Math.min(array.length, this.timeData.length)));
    }
  }

  getFloatFrequencyData(array: Float32Array): void {
    array.fill(-Infinity);
    if (this.freqData) {
      array.set(this.freqData.subarray(0, Math.min(array.length, this.freqData.length)));
    }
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
  failResume = false;
  createBufferCalls = 0;

  buffers: FakeAudioBuffer[] = [];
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
    this.createBufferCalls++;
    const buffer = new FakeAudioBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }

  resume(): Promise<void> {
    this.resumeCalls++;
    if (this.failResume) return Promise.reject(new Error('resume blocked'));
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
    emit(type: string): void {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    listenerCount(type: string): number {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function fakeWin(): { win: AudioEngineWindow; doc: ReturnType<typeof makeFakeDoc> } {
  const doc = makeFakeDoc();
  const win = {
    AudioContext: FakeAudioContext,
    document: doc,
  } as unknown as AudioEngineWindow;
  return { win, doc };
}

function voiceCtx(): {
  fake: FakeAudioContext;
  ctx: AudioContext;
  dest: AudioNode;
} {
  const fake = new FakeAudioContext();
  return {
    fake,
    ctx: fake as unknown as AudioContext,
    dest: fake.destination as unknown as AudioNode,
  };
}

beforeEach(() => {
  FakeAudioContext.instances = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ */
/* Pure schedule (D.1)                                                 */
/* ------------------------------------------------------------------ */

describe('M6 schedule — buildReplayEvents', () => {
  it('returns [] for empty trips on every preset', () => {
    for (const preset of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as PresetId[]) {
      expect(buildReplayEvents([], preset, BASE, 1)).toEqual([]);
    }
  });

  it('includes trips with t0 <= cutoff, sorted by t0, with span from ALL trips', () => {
    const t0 = BASE;
    const all = [
      trip({ t0, t1: t0 + 600_000, fareRank: 0.2 }),
      trip({ t0: t0 + 10_000, t1: t0 + 10_000 + 600_000, fareRank: 0.2 }),
      trip({ t0: t0 + 20_000, t1: t0 + 20_000 + 600_000, fareRank: 0.2 }),
    ];
    const cutoff = t0 + 10_000;
    const events = buildReplayEvents(all, 'roads', cutoff, 7);
    const chimes = byKind(events, 'chime');

    expect(chimes).toHaveLength(2);
    expect(chimes[0]!.at).toBeCloseTo(0, 9);
    expect(chimes[1]!.at).toBeCloseTo(10, 9); // 10 s / 20 s span * 20 s

    // Input order does not matter; sorted included + stable output.
    const shuffled = [all[2]!, all[0]!, all[1]!];
    expect(buildReplayEvents(shuffled, 'roads', cutoff, 7)).toEqual(events);
  });

  it('samples at most 160 included trips evenly (first and last included)', () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      trip({
        t0: BASE + i * 60_000,
        t1: BASE + i * 60_000 + 600_000,
        fareRank: 0,
      }),
    );
    const cutoff = BASE + 499 * 60_000;
    const events = buildReplayEvents(many, 'roads', cutoff, 1);
    const chimes = byKind(events, 'chime');

    expect(chimes).toHaveLength(MAX_SAMPLED_TRIPS);
    expect(MAX_SAMPLED_TRIPS).toBe(160);
    expect(chimes[0]!.at).toBeCloseTo(0, 9);
    expect(chimes[chimes.length - 1]!.at).toBeCloseTo(REPLAY_SECONDS, 9);
    expect(new Set(chimes.map((e) => e.at.toFixed(6))).size).toBe(160);

    // Exactly 160 trips are not sampled down.
    const exactly = many.slice(0, 160);
    const ev160 = buildReplayEvents(exactly, 'roads', exactly[159]!.t0, 1);
    expect(byKind(ev160, 'chime')).toHaveLength(160);
  });

  it('is deterministic for the same data + seed and sorted by at', () => {
    const trips = Array.from({ length: 25 }, (_, i) =>
      trip({
        t0: BASE + i * 43_000,
        t1: BASE + i * 43_000 + 90_000 + i * 12_000,
        fareRank: (i % 11) / 10,
        bearing: (i * 37) % 360,
        speedKmh: 5 + i * 4,
      }),
    );
    const cutoff = BASE + 24 * 43_000;
    const a = buildReplayEvents(trips, 'receipt', cutoff, 42);
    const b = buildReplayEvents(trips, 'receipt', cutoff, 42);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);

    for (let i = 1; i < a.length; i++) {
      expect(a[i]!.at).toBeGreaterThanOrEqual(a[i - 1]!.at);
    }
    expect(sortedAt(a)).toEqual(a.map((e) => e.at));
  });

  it('single trip produces chime, engine, indicators, meter and arrival with D.1 maths', () => {
    const t0 = BASE;
    const one = trip({
      t0,
      t1: t0 + 600_000,
      km: 5,
      fare: 10,
      fareRank: 0.5,
      speedKmh: 30,
      bearing: 90,
    });
    const events = buildReplayEvents([one], 'roads', t0, 1);
    const chime = byKind(events, 'chime');
    const engine = byKind(events, 'engine');
    const indicator = byKind(events, 'indicator');
    const meter = byKind(events, 'meter');
    const arrival = byKind(events, 'arrival');

    expect(chime).toHaveLength(1);
    expect(engine).toHaveLength(1);
    expect(indicator).toHaveLength(2);
    expect(meter).toHaveLength(3); // k = 1 + round(3 * 0.5) = 3
    expect(arrival).toHaveLength(1);
    expect(events).toHaveLength(8);

    expect(chime[0]!.at).toBeCloseTo(0, 9);
    expect(chime[0]!.gain).toBe(0.22);
    expect(chime[0]!.pan).toBeCloseTo(0.7, 9); // sin(90°) * 0.7

    const pitch = 70 + 150 * ((30 - 5) / 95);
    expect(engine[0]!.at).toBeCloseTo(0.01, 9);
    expect(engine[0]!.gain).toBe(0.12);
    expect(engine[0]!.dur).toBe(0.8); // clamped
    expect(engine[0]!.pitch).toBeCloseTo(pitch, 9);
    expect(engine[0]!.pan).toBeCloseTo(0.7, 9);

    expect(indicator.map((e) => e.at)).toEqual([0.44, 0.56].map((v) => expect.closeTo(v, 9)));
    for (const e of indicator) {
      expect(e.gain).toBe(0.05);
      expect(e.pan).toBeCloseTo(0.7, 9);
    }
    expect(meter.map((e) => e.at)).toEqual([0.2, 0.4, 0.6].map((v) => expect.closeTo(v, 9)));
    for (const e of meter) expect(e.gain).toBe(0.05);

    expect(arrival[0]!.at).toBeCloseTo(0.8, 9);
    expect(arrival[0]!.gain).toBe(0.18);
    expect(arrival[0]!.pitch).toBeCloseTo(pitch * 1.5, 9);

    expect(events.map((e) => e.at)).toEqual(
      [0, 0.01, 0.2, 0.4, 0.44, 0.56, 0.6, 0.8].map((v) => expect.closeTo(v, 9)),
    );
  });

  it('keeps the two indicator ticks before arrival on a very short trip', () => {
    const short = trip({ t0: BASE, t1: BASE + 100, fareRank: 0.2 });
    const evs = buildReplayEvents([short], 'roads', BASE, 1);
    const ticks = byKind(evs, 'indicator');
    const arrival = byKind(evs, 'arrival');
    expect(ticks).toHaveLength(2);
    expect(arrival).toHaveLength(1);
    expect(ticks[0].at).toBeLessThan(ticks[1].at);
    expect(ticks[1].at).toBeLessThan(arrival[0].at);
    expect(arrival[0].at).toBeGreaterThan(ticks[0].at);
  });

  it('receipt replaces indicator with printer at the same times', () => {
    const one = trip({ t0: BASE, t1: BASE + 600_000, fareRank: 0.5 });
    const roads = buildReplayEvents([one], 'roads', BASE, 1);
    const receipt = buildReplayEvents([one], 'receipt', BASE, 1);

    expect(byKind(roads, 'printer')).toHaveLength(0);
    expect(byKind(receipt, 'indicator')).toHaveLength(0);
    const printers = byKind(receipt, 'printer');
    expect(printers).toHaveLength(2);
    expect(printers.map((e) => e.at)).toEqual([0.44, 0.56].map((v) => expect.closeTo(v, 9)));
    for (const p of printers) {
      expect(p.gain).toBe(0.06);
      expect(p.pan).toBeCloseTo(0.7, 9);
    }
    expect(byKind(roads, 'chime')).toHaveLength(1);
    expect(byKind(receipt, 'chime')).toHaveLength(1);
  });

  it('clock adds one 20 s hum (pitch 96) and odo adds a hum pitched by total km', () => {
    const a = trip({ t0: BASE, km: 1200, fareRank: 0.1 });
    const b = trip({ t0: BASE + 10_000, km: 800, fareRank: 0.1 });
    const clock = buildReplayEvents([a, b], 'clock', BASE + 10_000, 1);
    const clockHums = byKind(clock, 'hum');
    expect(clockHums).toHaveLength(1);
    expect(clockHums[0]).toEqual({ at: 0, kind: 'hum', gain: 0.06, pan: 0, pitch: 96, dur: 20 });
    expect(byKind(clock, 'chime')).toHaveLength(2);

    const odo = buildReplayEvents([a, b], 'odo', BASE + 10_000, 1);
    const odoHums = byKind(odo, 'hum');
    expect(odoHums).toHaveLength(1);
    expect(odoHums[0]!.at).toBe(0);
    expect(odoHums[0]!.gain).toBe(0.05);
    expect(odoHums[0]!.dur).toBe(20);
    expect(odoHums[0]!.pan).toBe(0);
    expect(odoHums[0]!.pitch).toBeCloseTo(180, 9); // 60 + 120 * clamp(2000/2000)

    // totalKm comes from ALL trips, even the one excluded by cutoff.
    const partial = buildReplayEvents([a, b], 'odo', BASE, 1);
    expect(byKind(partial, 'hum')[0]!.pitch).toBeCloseTo(180, 9);

    const low = buildReplayEvents([trip({ t0: BASE, km: null })], 'odo', BASE, 1);
    expect(byKind(low, 'hum')[0]!.pitch).toBeCloseTo(60, 9);
    const high = buildReplayEvents([trip({ t0: BASE, km: 5000 })], 'odo', BASE, 1);
    expect(byKind(high, 'hum')[0]!.pitch).toBeCloseTo(180, 9);

    for (const preset of ['roads', 'city', 'compass', 'receipt'] as PresetId[]) {
      const ev = buildReplayEvents([a, b], preset, BASE + 10_000, 1);
      expect(byKind(ev, 'hum')).toHaveLength(0);
    }
  });

  it('compass overrides engine pitch with 55 + 2.2 * |bearing - 180| when bearing exists', () => {
    const south = trip({ t0: BASE, t1: BASE + 60_000, speedKmh: 40, bearing: 180, fareRank: 0.2 });
    const evSouth = buildReplayEvents([south], 'compass', BASE, 1);
    expect(byKind(evSouth, 'engine')[0]!.pitch).toBeCloseTo(55, 9);
    expect(byKind(evSouth, 'arrival')[0]!.pitch).toBeCloseTo(82.5, 9);

    const east = trip({ t0: BASE, t1: BASE + 60_000, speedKmh: 40, bearing: 90, fareRank: 0.2 });
    const evEast = buildReplayEvents([east], 'compass', BASE, 1);
    expect(byKind(evEast, 'engine')[0]!.pitch).toBeCloseTo(55 + 2.2 * 90, 9);
    expect(byKind(evEast, 'arrival')[0]!.pitch).toBeCloseTo((55 + 2.2 * 90) * 1.5, 9);

    const noBearing = trip({
      t0: BASE,
      t1: BASE + 60_000,
      speedKmh: null,
      bearing: null,
      fareRank: 0.2,
    });
    const evNull = buildReplayEvents([noBearing], 'compass', BASE, 1);
    expect(byKind(evNull, 'engine')[0]!.pitch).toBeCloseTo(70 + 150 * (15 / 95), 9);
    expect(byKind(evNull, 'chime')[0]!.pan).toBe(0);
  });

  it('handles a trip with all optional fields missing without NaN', () => {
    const bare = trip({
      t0: BASE,
      t1: null,
      km: null,
      fare: null,
      fareRank: null,
      speedKmh: null,
      bearing: null,
      lat0: null,
      lng0: null,
      lat1: null,
      lng1: null,
    });
    const events = buildReplayEvents([bare], 'roads', BASE, 1);
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) {
      for (const value of [e.at, e.gain, e.pan, e.pitch, e.dur]) {
        if (value !== undefined) expect(Number.isFinite(value)).toBe(true);
      }
    }
    expect(byKind(events, 'chime')[0]!.pan).toBe(0);
    expect(byKind(events, 'engine')[0]!.pitch).toBeCloseTo(70 + 150 * (15 / 95), 9);
    expect(byKind(events, 'engine')[0]!.dur).toBe(0.08);
    expect(byKind(events, 'arrival')[0]!.pan).toBe(0);
    expect(byKind(events, 'meter')).toHaveLength(1); // fareRank null -> k = 1
    expect(byKind(events, 'meter')[0]!.at).toBeCloseTo(0.04, 9); // d * 1 / 2
  });

  it('keeps gains/pan/pitch/dur in range for every preset and varied trips', () => {
    const trips = Array.from({ length: 14 }, (_, i) =>
      trip({
        t0: BASE + i * 120_000,
        t1: i % 5 === 0 ? null : BASE + i * 120_000 + 60_000 * (i % 4),
        km: i % 3 === 0 ? null : 2 + i * 1.7,
        fare: i % 4 === 0 ? null : 5 + i,
        fareRank: i % 4 === 0 ? null : (i % 9) / 8,
        speedKmh: i % 6 === 0 ? null : 5 + i * 9,
        bearing: i % 7 === 0 ? null : (i * 58) % 360,
      }),
    );
    const cutoff = BASE + 13 * 120_000;

    for (const preset of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as PresetId[]) {
      const events = buildReplayEvents(trips, preset, cutoff, 99);
      expect(byKind(events, 'chime')).toHaveLength(trips.length);
      expect(byKind(events, 'engine')).toHaveLength(trips.length);
      expect(byKind(events, 'arrival')).toHaveLength(trips.length);

      for (const e of events) {
        expect(Number.isFinite(e.at)).toBe(true);
        expect(e.at).toBeGreaterThanOrEqual(0);
        expect(e.at).toBeLessThanOrEqual(REPLAY_SECONDS + 0.8 + 1e-9);
        expect(Number.isFinite(e.gain)).toBe(true);
        expect(e.gain).toBeGreaterThan(0);
        expect(e.gain).toBeLessThanOrEqual(0.25);
        expect(Number.isFinite(e.pan)).toBe(true);
        expect(Math.abs(e.pan)).toBeLessThanOrEqual(0.7 + 1e-12);
        if (e.pitch !== undefined) {
          expect(Number.isFinite(e.pitch)).toBe(true);
          expect(e.pitch).toBeGreaterThan(0);
        }
        if (e.dur !== undefined) {
          expect(Number.isFinite(e.dur)).toBe(true);
          expect(e.dur).toBeGreaterThan(0);
          expect(e.dur).toBeLessThanOrEqual(REPLAY_SECONDS + 1e-9);
        }
      }
      for (let i = 1; i < events.length; i++) {
        expect(events[i]!.at).toBeGreaterThanOrEqual(events[i - 1]!.at);
      }
    }
  });
});

/* ------------------------------------------------------------------ */
/* Scheduler (pure helpers)                                            */
/* ------------------------------------------------------------------ */

describe('M6 scheduler — dueEvents / lookahead', () => {
  const ev = (at: number, kind: Voice = 'meter'): AudioEvent => ({
    at,
    kind,
    gain: 0.05,
    pan: 0,
  });

  it('dueEvents uses a half-open window [fromSec, toSec) and does not mutate input', () => {
    const events = [ev(0), ev(0.25), ev(0.5), ev(1), ev(2)];
    const copy = events.map((e) => ({ ...e }));

    expect(dueEvents(events, 0.25, 1).map((e) => e.at)).toEqual([0.25, 0.5]);
    expect(dueEvents(events, 0, 0.25).map((e) => e.at)).toEqual([0]);
    expect(dueEvents(events, 1, 2).map((e) => e.at)).toEqual([1]);
    expect(dueEvents(events, 3, 4)).toEqual([]);
    expect(dueEvents(events, 1, 1)).toEqual([]);
    expect(dueEvents(events, 2, 1)).toEqual([]);
    expect(events).toEqual(copy);

    // Each event appears at most once in a queried window.
    const once = dueEvents(events, -10, 10);
    expect(once).toHaveLength(events.length);
    expect(new Set(once).size).toBe(once.length);
  });

  it('collectLookahead consumes each sorted event exactly once across ticks', () => {
    const events = [ev(0), ev(0.1), ev(0.2), ev(0.3), ev(0.4)];
    const first = collectLookahead(events, 0, 0.25);
    expect(first.start).toBe(0);
    expect(first.end).toBe(3);
    expect(first.events.map((e) => e.at)).toEqual([0, 0.1, 0.2]);

    const second = collectLookahead(events, first.end, 0.5);
    expect(second.start).toBe(3);
    expect(second.end).toBe(5);
    expect(second.events.map((e) => e.at)).toEqual([0.3, 0.4]);

    const third = collectLookahead(events, second.end, 10);
    expect(third.events).toEqual([]);
    expect(third.end).toBe(5);
    expect([...first.events, ...second.events]).toEqual(events);

    expect(SCHEDULER_INTERVAL_MS).toBe(100);
    expect(LOOKAHEAD_SECONDS).toBe(0.25);
  });

  it('sortEvents is deterministic and tie-stable', () => {
    const events = [ev(1), ev(0.5, 'chime'), ev(0.5, 'engine'), ev(0)];
    const sorted = sortEvents(events);
    expect(sorted.map((e) => [e.at, e.kind])).toEqual([
      [0, 'meter'],
      [0.5, 'chime'],
      [0.5, 'engine'],
      [1, 'meter'],
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Voices (D.2)                                                        */
/* ------------------------------------------------------------------ */

describe('M6 voices — noise + recipes', () => {
  it('createNoiseBuffer is a deterministic 1 s mono white-noise buffer from seed', () => {
    const { ctx } = voiceCtx();
    const b1 = createNoiseBuffer(ctx, 7);
    const b2 = createNoiseBuffer(ctx, 7);
    const b3 = createNoiseBuffer(ctx, 8);
    const d1 = b1.getChannelData(0);

    expect(NOISE_SECONDS).toBe(1);
    expect(d1.length).toBe(48000);
    expect(b1.numberOfChannels).toBe(1);
    expect(b1.sampleRate).toBe(48000);
    expect(Array.from(d1.slice(0, 64))).toEqual(Array.from(b2.getChannelData(0).slice(0, 64)));
    expect(Array.from(d1.slice(0, 64))).not.toEqual(Array.from(b3.getChannelData(0).slice(0, 64)));
    expect(d1.every((v) => Number.isFinite(v) && v >= -1 && v < 1)).toBe(true);
    // Not silent.
    expect(d1.some((v) => Math.abs(v) > 0.01)).toBe(true);
  });

  it('noiseSeed produces uint32 values', () => {
    expect(noiseSeed(7)).toBe(7);
    expect(noiseSeed(7.9)).toBe(7);
    expect(noiseSeed(-1)).toBe(0xffffffff);
    expect(noiseSeed(Number.NaN)).toBe(0);
  });

  it('playVoice builds every D.2 voice and schedules start/stop', () => {
    const cases: Array<{ voice: Voice; ev: AudioEvent; dur: number }> = [
      { voice: 'chime', ev: { at: 0, kind: 'chime', gain: 0.22, pan: 0.3 }, dur: 0.36 },
      { voice: 'arrival', ev: { at: 0, kind: 'arrival', gain: 0.18, pan: 0.3, pitch: 150 }, dur: 0.45 },
      { voice: 'engine', ev: { at: 0, kind: 'engine', gain: 0.12, pan: 0.3, pitch: 100, dur: 0.4 }, dur: 0.4 },
      { voice: 'indicator', ev: { at: 0, kind: 'indicator', gain: 0.05, pan: 0.3 }, dur: 0.06 },
      { voice: 'meter', ev: { at: 0, kind: 'meter', gain: 0.05, pan: 0.3 }, dur: 0.012 },
      { voice: 'whoosh', ev: { at: 0, kind: 'whoosh', gain: 0.14, pan: 0.3 }, dur: 0.18 },
      { voice: 'printer', ev: { at: 0, kind: 'printer', gain: 0.05, pan: 0.3 }, dur: 0.06 },
      { voice: 'hum', ev: { at: 0, kind: 'hum', gain: 0.06, pan: 0.3, pitch: 96, dur: 3 }, dur: 3 },
    ];

    for (const c of cases) {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      const handle = playVoice(ctx, dest, c.voice, c.ev, noise);

      expect(handle.duration).toBeCloseTo(c.dur, 6);
      expect(handle.panner).not.toBeNull();
      expect(handle.panner!.pan.value).toBeCloseTo(0.3, 9);
      expect(handle.sources.length).toBeGreaterThan(0);
      expect((handle.gain as unknown as FakeGain).connections).toContain(handle.panner);
      expect(fake.panners[0]!.connections).toContain(dest);
      const sources = handle.sources as unknown as Array<{ started: number[]; stopped: number[] }>;
      for (const src of sources) {
        expect(src.started.length).toBeGreaterThan(0);
        expect(src.stopped.length).toBeGreaterThan(0);
      }
    }
  });

  it('clamps pan and follows the D.2 oscillator/filter recipes', () => {
    // chime: 880 + 1320 sine dyad
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      playVoice(ctx, dest, 'chime', { at: 0, kind: 'chime', gain: 0.22, pan: 5 }, noise);
      expect(fake.oscillators.map((o) => o.type)).toEqual(['sine', 'sine']);
      expect(fake.oscillators.map((o) => o.frequency.value)).toEqual([880, 1320]);
      expect(fake.panners[0]!.pan.value).toBe(1);
    }
    // arrival: 660 + 990 sine dyad at pitch 150; 1320/1980 when scaled x2
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      playVoice(ctx, dest, 'arrival', { at: 0, kind: 'arrival', gain: 0.18, pan: -5, pitch: 300 }, noise);
      expect(fake.oscillators.map((o) => o.type)).toEqual(['sine', 'sine']);
      expect(fake.oscillators.map((o) => o.frequency.value)).toEqual([1320, 1980]);
      expect(fake.panners[0]!.pan.value).toBe(-1);
    }
    // engine: saw + square detune +7 → lowpass pitch*6 Q 1 → gain envelope
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      const handle = playVoice(
        ctx,
        dest,
        'engine',
        { at: 0, kind: 'engine', gain: 0.12, pan: 0, pitch: 120, dur: 0.5 },
        noise,
      );
      expect(fake.oscillators.map((o) => o.type)).toEqual(['sawtooth', 'square']);
      expect(fake.oscillators.map((o) => o.frequency.value)).toEqual([120, 120]);
      expect(fake.oscillators[1]!.detune.value).toBe(7);
      expect(fake.biquads).toHaveLength(1);
      expect(fake.biquads[0]!.type).toBe('lowpass');
      expect(fake.biquads[0]!.frequency.value).toBe(720);
      expect(fake.biquads[0]!.Q.value).toBe(1);
      expect(fake.biquads[0]!.connections).toContain(handle.gain);
      expect(handle.duration).toBe(0.5);
    }
    // indicator: two square 1000 Hz ticks with noise bursts
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      playVoice(ctx, dest, 'indicator', { at: 0, kind: 'indicator', gain: 0.05, pan: 0 }, noise);
      expect(fake.oscillators.map((o) => o.type)).toEqual(['square', 'square']);
      expect(fake.oscillators.map((o) => o.frequency.value)).toEqual([1000, 1000]);
      expect(fake.bufferSources).toHaveLength(2);
    }
    // meter: one 2400 Hz square click
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      playVoice(ctx, dest, 'meter', { at: 0, kind: 'meter', gain: 0.05, pan: 0 }, noise);
      expect(fake.oscillators).toHaveLength(1);
      expect(fake.oscillators[0]!.type).toBe('square');
      expect(fake.oscillators[0]!.frequency.value).toBe(2400);
    }
    // whoosh: band-passed noise sweeping 700 → 1800 Hz
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      playVoice(ctx, dest, 'whoosh', { at: 0, kind: 'whoosh', gain: 0.14, pan: 0 }, noise);
      expect(fake.bufferSources).toHaveLength(1);
      expect(fake.biquads).toHaveLength(1);
      expect(fake.biquads[0]!.type).toBe('bandpass');
      expect(fake.biquads[0]!.frequency.calls[0]).toMatchObject({
        method: 'setValueAtTime',
        value: 700,
      });
      expect(fake.biquads[0]!.frequency.calls[1]).toMatchObject({
        method: 'exponentialRampToValueAtTime',
        value: 1800,
      });
    }
    // printer: 1200 Hz band-pass noise + fast tremolo
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      playVoice(ctx, dest, 'printer', { at: 0, kind: 'printer', gain: 0.05, pan: 0 }, noise);
      expect(fake.bufferSources).toHaveLength(1);
      expect(fake.biquads[0]!.type).toBe('bandpass');
      expect(fake.biquads[0]!.frequency.value).toBe(1200);
      expect(fake.oscillators.some((o) => o.frequency.value === 70)).toBe(true);
    }
    // hum: 2 sine (pitch, pitch*1.5) through low-pass + 0.2 Hz gain LFO
    {
      const { fake, ctx, dest } = voiceCtx();
      const noise = createNoiseBuffer(ctx, 1);
      const handle = playVoice(
        ctx,
        dest,
        'hum',
        { at: 0, kind: 'hum', gain: 0.06, pan: 0, pitch: 96, dur: 20 },
        noise,
      );
      expect(fake.oscillators.map((o) => o.type)).toEqual(['sine', 'sine', 'sine']);
      expect(fake.oscillators.map((o) => o.frequency.value)).toEqual([96, 144, 0.2]);
      expect(fake.biquads[0]!.type).toBe('lowpass');
      expect(fake.biquads[0]!.frequency.value).toBe(576);
      expect(handle.sources).toHaveLength(3);
    }
  });

  it('playVoice tolerates missing noise and supports a custom start time', () => {
    for (const voice of ['indicator', 'whoosh', 'printer'] as const) {
      const { ctx, dest } = voiceCtx();
      expect(() =>
        playVoice(ctx, dest, voice, { at: 0, kind: voice, gain: 0.05, pan: 0 }, null),
      ).not.toThrow();
    }
    const { fake, ctx, dest } = voiceCtx();
    const handle = playVoice(
      ctx,
      dest,
      'chime',
      { at: 0, kind: 'chime', gain: 0.22, pan: 0 },
      null,
      12.5,
    );
    expect(handle.startTime).toBe(12.5);
    expect(fake.oscillators[0]!.started[0]).toBe(12.5);
    expect(fake.oscillators[0]!.stopped[0]).toBeCloseTo(12.86, 9);
  });

  it('handle.stop ramps gain to 0 over .05 s and stops sources at when + .1 s', () => {
    const { fake, ctx, dest } = voiceCtx();
    const handle = playVoice(
      ctx,
      dest,
      'chime',
      { at: 0, kind: 'chime', gain: 0.22, pan: 0 },
      null,
      2,
    );
    handle.stop(2.5);
    const gain = handle.gain as unknown as FakeGain;
    const ramps = gain.gain.calls.filter((c) => c.method === 'linearRampToValueAtTime');
    const ramp = ramps[ramps.length - 1];
    expect(ramp?.value).toBe(0);
    expect(ramp?.time).toBeCloseTo(2.55, 9);
    expect(fake.oscillators[0]!.stopped).toContain(2.6);
  });
});

/* ------------------------------------------------------------------ */
/* AudioEngine (D.3)                                                   */
/* ------------------------------------------------------------------ */

describe('M6 engine — lifecycle, scheduling, reactive levels', () => {
  it('returns false when Web Audio is missing, construction throws, or resume rejects', async () => {
    const noApi = new AudioEngine(1, { document: makeFakeDoc() } as unknown as AudioEngineWindow);
    expect(await noApi.enable()).toBe(false);
    expect(noApi.enabled).toBe(false);
    expect(noApi.contextState).toBe('closed');
    expect(await noApi.start()).toBe(false);

    class Boom {
      constructor() {
        throw new Error('no audio');
      }
    }
    const throwing = new AudioEngine(1, { AudioContext: Boom } as unknown as AudioEngineWindow);
    expect(await throwing.enable()).toBe(false);
    expect(throwing.enabled).toBe(false);

    class RejectCtx extends FakeAudioContext {
      override resume(): Promise<void> {
        this.resumeCalls++;
        return Promise.reject(new Error('blocked'));
      }
    }
    FakeAudioContext.instances = [];
    const rejectWin = {
      AudioContext: RejectCtx,
      document: makeFakeDoc(),
    } as unknown as AudioEngineWindow;
    const rejected = new AudioEngine(1, rejectWin);
    expect(await rejected.enable()).toBe(false);
    expect(rejected.enabled).toBe(false);
    expect(rejected.contextState).toBe('closed');
    const ctx = FakeAudioContext.instances.find((c) => c instanceof RejectCtx)!;
    expect(ctx.closeCalls).toBe(1);

    noApi.dispose();
    throwing.dispose();
    rejected.dispose();
  });

  it('enable builds AudioContext synchronously then awaits resume; graph matches D.3', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(123, win);
    expect(engine.enabled).toBe(false);
    expect(engine.contextState).toBe('closed');
    expect(engine.readReactive()).toEqual({ level: 0, bass: 0, high: 0 });

    const promise = engine.enable();
    // Context exists before the promise has resolved.
    expect(FakeAudioContext.instances).toHaveLength(1);
    const ctx = FakeAudioContext.instances[0]!;
    expect(ctx.resumeCalls).toBe(1);
    expect(engine.enabled).toBe(true);
    expect(engine.contextState).toBe('running');
    expect(await promise).toBe(true);

    const master = ctx.gains[0]!;
    const compressor = ctx.compressors[0]!;
    const analyser = ctx.analysers[0]!;
    expect(master.gain.value).toBe(0.8);
    expect(compressor.threshold.value).toBe(-14);
    expect(compressor.knee.value).toBe(12);
    expect(compressor.ratio.value).toBe(4);
    expect(compressor.attack.value).toBe(0.003);
    expect(compressor.release.value).toBe(0.25);
    expect(analyser.fftSize).toBe(256);
    expect(analyser.smoothingTimeConstant).toBe(0.7);
    expect(master.connections).toContain(compressor);
    expect(compressor.connections).toContain(analyser);
    expect(analyser.connections).toContain(ctx.destination);
    expect(ctx.createBufferCalls).toBe(1); // shared noise buffer built once

    engine.setPreset('receipt');
    expect(engine.preset).toBe('receipt');

    // enable again on the live context resumes it without a second context.
    expect(await engine.enable()).toBe(true);
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(ctx.resumeCalls).toBe(2);

    engine.dispose();
  });

  it('disable ramps master, suspends after 200 ms, is idempotent, and closes old context on next enable', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(1, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;
    const master = ctx.gains[0]!;

    ctx.currentTime = 2;
    engine.disable();
    expect(engine.enabled).toBe(false);
    expect(engine.contextState).toBe('closed');
    expect(
      master.gain.calls.some(
        (c) =>
          c.method === 'setTargetAtTime' &&
          c.value === 0 &&
          c.time === 2 &&
          c.constant === 0.05,
      ),
    ).toBe(true);
    expect(ctx.suspendCalls).toBe(0);

    engine.disable(); // safe twice
    vi.advanceTimersByTime(199);
    expect(ctx.suspendCalls).toBe(0);
    vi.advanceTimersByTime(1);
    expect(ctx.suspendCalls).toBe(1);
    engine.disable();
    expect(ctx.suspendCalls).toBe(1);

    // Next enable closes the retired context and creates a fresh one.
    const p2 = engine.enable();
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(ctx.closeCalls).toBe(1);
    expect(await p2).toBe(true);
    expect(engine.contextState).toBe('running');

    const ctx2 = FakeAudioContext.instances[1]!;
    engine.dispose();
    expect(ctx2.closeCalls).toBe(1);
    expect(engine.enabled).toBe(false);
    expect(engine.contextState).toBe('closed');
    engine.dispose();
    expect(ctx2.closeCalls).toBe(1);
  });

  it('setSeed rebuilds the shared noise buffer only when the seed changes', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(7, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;
    expect(ctx.createBufferCalls).toBe(1);
    const first = ctx.buffers[0]!;

    engine.setSeed(7);
    expect(ctx.createBufferCalls).toBe(1);
    engine.setSeed(8);
    expect(ctx.createBufferCalls).toBe(2);
    const second = ctx.buffers[1]!;
    expect(Array.from(second.getChannelData(0).slice(0, 32))).not.toEqual(
      Array.from(first.getChannelData(0).slice(0, 32)),
    );
    engine.setSeed(8);
    expect(ctx.createBufferCalls).toBe(2);

    engine.dispose();
  });

  it('visibilitychange suspends when hidden, resumes when visible, and dispose removes the listener', async () => {
    const { win, doc } = fakeWin();
    const engine = new AudioEngine(1, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;
    expect(doc.listenerCount('visibilitychange')).toBe(1);
    expect(ctx.resumeCalls).toBe(1);

    doc.hidden = true;
    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange');
    expect(ctx.suspendCalls).toBe(1);
    expect(engine.enabled).toBe(true);
    expect(engine.contextState).toBe('suspended');

    doc.hidden = false;
    doc.visibilityState = 'visible';
    doc.emit('visibilitychange');
    expect(ctx.resumeCalls).toBe(2);
    expect(engine.contextState).toBe('running');

    engine.dispose();
    expect(doc.listenerCount('visibilitychange')).toBe(0);
  });

  it('startReplay schedules with a 250 ms look-ahead, never duplicates, honors fromMs and stop', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(1, win);
    const events: AudioEvent[] = [
      { at: 0.05, kind: 'chime', gain: 0.22, pan: 0 },
      { at: 0.5, kind: 'meter', gain: 0.05, pan: 0 },
      { at: 2.0, kind: 'arrival', gain: 0.18, pan: 0 },
    ];

    // Before enable: a safe no-op, no context is constructed.
    engine.startReplay(events);
    expect(FakeAudioContext.instances).toHaveLength(0);

    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;
    ctx.currentTime = 10;
    engine.startReplay(events, 20000, 0);

    // Immediate tick schedules chime (0.05) only: 2 sine oscillators at 10.05.
    expect(ctx.oscillators).toHaveLength(2);
    expect(ctx.oscillators.every((o) => o.type === 'sine')).toBe(true);
    expect(ctx.oscillators[0]!.started[0]).toBeCloseTo(10.05, 9);
    expect(engine.activeVoiceCount).toBe(1);

    // Repeated ticks with a frozen clock must not replay the chime.
    vi.advanceTimersByTime(100);
    vi.advanceTimersByTime(100);
    expect(ctx.oscillators).toHaveLength(2);

    // Advance .3 s: horizon .55 schedules the meter at .5 (when = 10.5).
    ctx.currentTime = 10.3;
    vi.advanceTimersByTime(100);
    expect(ctx.oscillators).toHaveLength(3);
    expect(ctx.oscillators[2]!.frequency.value).toBe(2400);
    expect(ctx.oscillators[2]!.started[0]).toBeCloseTo(10.5, 6);

    engine.stop();
    expect(engine.activeVoiceCount).toBe(0);
    const countAfterStop = ctx.oscillators.length;
    // Stopped voices: sources scheduled to stop at stopTime + .1.
    expect(ctx.oscillators[0]!.stopped.some((t) => Math.abs(t - 10.4) < 1e-9)).toBe(true);

    // Interval was cleared: no arrival is scheduled afterwards.
    ctx.currentTime = 12.2;
    vi.advanceTimersByTime(500);
    expect(ctx.oscillators).toHaveLength(countAfterStop);

    // fromMs = 480 skips the chime (.05); window [.48, .73) schedules meter (.5).
    ctx.currentTime = 20;
    engine.startReplay(events, 20000, 480);
    expect(ctx.oscillators).toHaveLength(countAfterStop + 1);
    expect(ctx.oscillators[ctx.oscillators.length - 1]!.frequency.value).toBe(2400);
    expect(ctx.oscillators[ctx.oscillators.length - 1]!.started[0]).toBeCloseTo(20.02, 6);

    engine.dispose();
  });

  it('extendable replay: appendReplay adds future events without stopping the stream', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(1, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;
    ctx.currentTime = 10;
    engine.startReplay([{ at: 0.05, kind: 'chime', gain: 0.22, pan: 0 }], 16000, 0);
    expect(engine.getReplayRemainingSec()).toBeCloseTo(16, 5);
    ctx.currentTime = 26;
    expect(engine.getReplayRemainingSec()).toBeCloseTo(0, 5);
    const before = ctx.oscillators.length;
    engine.appendReplay([{ at: 16.05, kind: 'arrival', gain: 0.18, pan: 0 }], 32);
    expect(engine.getReplayRemainingSec()).toBeCloseTo(16, 5);
    expect(ctx.oscillators.length).toBeGreaterThan(before); // appended event scheduled on the same running timer
    engine.dispose();
  });

  it('crossfades to a new replay instead of cutting old voices to silence', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(1, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;
    ctx.currentTime = 10;
    engine.startReplay([{ at: 0.05, kind: 'chime', gain: 0.22, pan: 0 }], 16000, 0);
    expect(engine.activeVoiceCount).toBe(1);
    const oldOsc = ctx.oscillators[0]!;
    const stopsBefore = oldOsc.stopped.slice();

    ctx.currentTime = 10.1;
    engine.startReplay([{ at: 0.05, kind: 'meter', gain: 0.05, pan: 0 }], 16000, 0, { crossfadeSec: 2.5 });
    // Old voice kept sounding but got a long fade (10.1 + 2.5 + .05), not an instant stop.
    expect(oldOsc.stopped.some((t) => Math.abs(t - 12.65) < 1e-6)).toBe(true);
    expect(oldOsc.stopped.length).toBeGreaterThanOrEqual(stopsBefore.length);
    // New replay is already scheduling on its own timeline.
    expect(engine.activeVoiceCount).toBe(1);
    expect(ctx.oscillators.length).toBeGreaterThanOrEqual(2);
    engine.dispose();
  });

  it('caps active voices at 28, drops meter under pressure, and lets chime evict low priority', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(1, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;

    const meters: AudioEvent[] = Array.from({ length: 30 }, () => ({
      at: 0,
      kind: 'meter',
      gain: 0.05,
      pan: 0,
    }));
    engine.startReplay(meters);
    expect(engine.activeVoiceCount).toBe(MAX_VOICES);
    expect(MAX_VOICES).toBe(28);
    expect(ctx.oscillators).toHaveLength(28);
    engine.stop();

    const before = ctx.oscillators.length;
    const withCore: AudioEvent[] = [
      ...Array.from({ length: 30 }, () => ({ at: 0, kind: 'meter' as const, gain: 0.05, pan: 0 })),
      { at: 0.1, kind: 'chime', gain: 0.22, pan: 0 },
    ];
    engine.startReplay(withCore);
    expect(engine.activeVoiceCount).toBe(MAX_VOICES);
    // 28 meters played, 2 dropped; chime still played (evicting one meter).
    expect(ctx.oscillators).toHaveLength(before + 28 + 2);
    expect(ctx.oscillators.some((o) => o.frequency.value === 880)).toBe(true);

    engine.dispose();
  });

  it('passBy plays whooshes throttled to 80 ms with stereo pan', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(1, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;

    ctx.currentTime = 5;
    engine.passBy(-1);
    expect(engine.activeVoiceCount).toBe(1);
    expect(ctx.bufferSources).toHaveLength(1);
    expect(ctx.panners[ctx.panners.length - 1]!.pan.value).toBe(-1);

    engine.passBy(1);
    expect(ctx.bufferSources).toHaveLength(1);

    ctx.currentTime = 5.079;
    engine.passBy(0.5);
    expect(ctx.bufferSources).toHaveLength(1);

    ctx.currentTime = 5.08;
    engine.passBy(0.5);
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.panners[ctx.panners.length - 1]!.pan.value).toBe(0.5);
    expect(PASSBY_THROTTLE_SEC).toBe(0.08);

    engine.dispose();
  });

  it('readReactive smooths/clamps analyser data and decays to zero when stopped or disabled', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(1, win);
    expect(engine.readReactive()).toEqual({ level: 0, bass: 0, high: 0 });

    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;
    const analyser = ctx.analysers[0]!;

    analyser.timeData = new Float32Array(256).fill(0.5);
    const freq = new Float32Array(128).fill(-120);
    freq[0] = -3;
    freq[1] = -3; // low band
    for (let i = 10; i < 128; i++) freq[i] = -6; // high band
    analyser.freqData = freq;

    // Still silent before any voice has played.
    expect(engine.readReactive()).toEqual({ level: 0, bass: 0, high: 0 });

    engine.startReplay([{ at: 0, kind: 'chime', gain: 0.22, pan: 0 }]);
    let levels = engine.readReactive();
    for (let i = 0; i < 30; i++) levels = engine.readReactive();
    expect(levels.level).toBeGreaterThan(0.9);
    expect(levels.bass).toBeGreaterThan(0.9);
    expect(levels.high).toBeGreaterThan(0.85);
    expect(levels.level).toBeLessThanOrEqual(1);
    expect(levels.bass).toBeLessThanOrEqual(1);
    expect(levels.high).toBeLessThanOrEqual(1);

    // Loud input is clamped to 1.
    analyser.timeData = new Float32Array(256).fill(2);
    for (let i = 0; i < 20; i++) levels = engine.readReactive();
    expect(levels.level).toBeLessThanOrEqual(1);

    // stop() -> silenced: decay towards zero.
    engine.stop();
    const afterStop = engine.readReactive();
    expect(afterStop.level).toBeLessThan(levels.level);
    expect(engine.readReactive().level).toBeLessThanOrEqual(afterStop.level);
    let decayed = engine.readReactive();
    for (let i = 0; i < 90; i++) decayed = engine.readReactive();
    expect(decayed).toEqual({ level: 0, bass: 0, high: 0 });

    // Disabled also decays/returns zeros without throwing.
    engine.disable();
    expect(engine.readReactive()).toEqual({ level: 0, bass: 0, high: 0 });

    // Visibility suspend: live levels decay instead of reading the analyser.
    engine.dispose();
    const second = new AudioEngine(1, win);
    await second.enable();
    const ctx2 = FakeAudioContext.instances[FakeAudioContext.instances.length - 1]!;
    const analyser2 = ctx2.analysers[0]!;
    analyser2.timeData = new Float32Array(256).fill(0.5);
    const freq2 = new Float32Array(128).fill(-120);
    freq2[0] = -3;
    freq2[1] = -3;
    for (let i = 10; i < 128; i++) freq2[i] = -6;
    analyser2.freqData = freq2;
    second.passBy(0);
    let live = second.readReactive();
    for (let i = 0; i < 20; i++) live = second.readReactive();
    expect(live.level).toBeGreaterThan(0);
    ctx2.state = 'suspended';
    const suspended = second.readReactive();
    expect(suspended.level).toBeLessThan(live.level);
    second.dispose();
  });

  it('startReplay resets prior voices/interval and dispose clears everything', async () => {
    const { win, doc } = fakeWin();
    const engine = new AudioEngine(1, win);
    await engine.enable();
    const ctx = FakeAudioContext.instances[0]!;

    engine.startReplay([{ at: 5, kind: 'chime', gain: 0.22, pan: 0 }]);
    expect(engine.activeVoiceCount).toBe(0);
    engine.startReplay([{ at: 0, kind: 'chime', gain: 0.22, pan: 0 }]);
    expect(engine.activeVoiceCount).toBe(1);
    engine.startReplay([{ at: 0, kind: 'meter', gain: 0.05, pan: 0 }]);
    expect(engine.activeVoiceCount).toBe(1);
    expect(ctx.oscillators.some((o) => o.frequency.value === 2400)).toBe(true);

    engine.dispose();
    expect(engine.enabled).toBe(false);
    expect(engine.contextState).toBe('closed');
    expect(engine.readReactive()).toEqual({ level: 0, bass: 0, high: 0 });
    expect(ctx.closeCalls).toBe(1);
    expect(doc.listenerCount('visibilitychange')).toBe(0);

    // After dispose, scheduling/passBy are safe no-ops.
    expect(() => engine.startReplay([{ at: 0, kind: 'chime', gain: 0.22, pan: 0 }])).not.toThrow();
    expect(() => engine.passBy(0)).not.toThrow();
    expect(() => engine.stop()).not.toThrow();
  });

  it('enable rejects a resume that settles without reaching running (no silent SOUND ON)', async () => {
    const { win } = fakeWin();
    const orig = FakeAudioContext.prototype.resume;
    FakeAudioContext.prototype.resume = function resolveSuspended(): Promise<void> {
      return Promise.resolve();
    };
    try {
      const engine = new AudioEngine(9, win);
      expect(await engine.enable()).toBe(false);
      expect(engine.enabled).toBe(false);
      expect(engine.contextState).toBe('closed');
      engine.dispose();
    } finally {
      FakeAudioContext.prototype.resume = orig;
    }
  });

  it('startReplay clamps sustained events to the replay window, including mid-replay fromMs', async () => {
    const { win } = fakeWin();
    const engine = new AudioEngine(9, win);
    await engine.enable();
    const hum = { at: 0, kind: 'hum' as const, gain: 0.06, pan: 0, pitch: 96, dur: 20 };
    engine.startReplay([hum], 5000, 0);
    const evs = (engine as unknown as { replayEvents: { at: number; dur?: number }[] }).replayEvents;
    expect(evs).toHaveLength(1);
    expect(evs[0]!.dur).toBeCloseTo(5, 9);
    engine.startReplay([hum], 20000, 2000);
    const evs2 = (engine as unknown as { replayEvents: { at: number; dur?: number }[] }).replayEvents;
    expect(evs2[0]!.at).toBeCloseTo(2, 9);
    expect(evs2[0]!.dur).toBeCloseTo(18, 9);
    engine.stop();
    expect((engine as unknown as { replayEvents: unknown[] }).replayEvents).toEqual([]);
    expect(engine.readReactive()).toEqual({ level: 0, bass: 0, high: 0 });
    engine.disable();
    engine.dispose();
  });
});
