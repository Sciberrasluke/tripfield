import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTilt, tiltAxes, tiltOffset, type TiltState, type TiltVector } from '../src/render/tilt';

class Emitter {
  listeners = new Map<string, Set<(ev: any) => void>>();
  addEventListener(type: string, fn: (ev: any) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, fn: (ev: any) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  emit(type: string, ev: any = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(ev);
  }
  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

interface Env {
  win: Emitter & { isSecureContext: boolean; DeviceOrientationEvent?: any; orientation?: number };
  screen: { orientation: { angle: number } };
  doc: Emitter & { hidden: boolean; visibilityState: string };
}

function makeEnv(requestPermission?: () => Promise<string> | string, secure = true): Env {
  const win = new Emitter() as Env['win'];
  win.isSecureContext = secure;
  if (requestPermission) {
    win.DeviceOrientationEvent = class DOE { static requestPermission = requestPermission; };
  } else {
    win.DeviceOrientationEvent = class DOE {};
  }
  const screen = { orientation: { angle: 0 } };
  const doc = new Emitter() as Env['doc'];
  doc.hidden = false;
  doc.visibilityState = 'visible';
  return { win, screen, doc };
}

const orient = (env: Env, beta: number | null, gamma: number | null): void => env.win.emit('deviceorientation', { beta, gamma });

function near(v: TiltVector, x: number, y: number): void {
  expect(v.x).toBeCloseTo(x, 2);
  expect(v.y).toBeCloseTo(y, 2);
}

describe('M2 tilt maths', () => {
  it('neutral flat device maps to (0,0); +15 gamma is near full right; +15 beta near full down', () => {
    const neutral = tiltAxes(0, 0, 0);
    expect(tiltOffset(0, 0, 0, neutral)).toEqual({ x: 0, y: 0 });
    const right = tiltOffset(0, 15, 0, neutral);
    expect(right.x).toBeGreaterThan(0.99);
    expect(Math.abs(right.y)).toBeLessThan(0.01);
    const down = tiltOffset(15, 0, 0, neutral);
    expect(down.y).toBeGreaterThan(0.99);
    expect(Math.abs(down.x)).toBeLessThan(0.01);
  });

  it('90 degree screen angle maps beta tilt right; 270 maps it left', () => {
    const n90 = tiltAxes(0, 0, 90);
    const right = tiltOffset(15, 0, 90, n90);
    expect(right.x).toBeGreaterThan(0.99);
    expect(Math.abs(right.y)).toBeLessThan(0.01);
    const n270 = tiltAxes(0, 0, 270);
    const left = tiltOffset(15, 0, 270, n270);
    expect(left.x).toBeLessThan(-0.99);
    expect(Math.abs(left.y)).toBeLessThan(0.01);
    const n180 = tiltAxes(0, 0, 180);
    const opposite = tiltOffset(15, 0, 180, n180);
    expect(opposite.y).toBeLessThan(-0.99);
  });

  it('has a dead zone, clamps at 1, and is symmetric', () => {
    const neutral = tiltAxes(0, 0, 0);
    expect(tiltOffset(0, 1, 0, neutral).x).toBe(0);
    expect(tiltOffset(0, -1, 0, neutral).x).toBe(0);
    expect(tiltOffset(0, 30, 0, neutral).x).toBe(1);
    expect(tiltOffset(0, -30, 0, neutral).x).toBe(-1);
    expect(tiltOffset(30, 0, 0, neutral).y).toBe(1);
    expect(tiltOffset(-30, 0, 0, neutral).y).toBe(-1);
  });
});

describe('M2 tilt session lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts off with zero offset and no listener', () => {
    const env = makeEnv();
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    expect(tilt.getState()).toBe('off');
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    expect(env.win.count('deviceorientation')).toBe(0);
    tilt.dispose();
  });

  it('is unavailable without a secure context or DeviceOrientationEvent', async () => {
    const insecure = makeEnv(undefined, false);
    const a = createTilt({ win: insecure.win, screen: insecure.screen, doc: insecure.doc });
    await a.enableFromClick();
    expect(a.getState()).toBe('unavailable');
    const noApi = makeEnv();
    delete noApi.win.DeviceOrientationEvent;
    const b = createTilt({ win: noApi.win, screen: noApi.screen, doc: noApi.doc });
    await b.enableFromClick();
    expect(b.getState()).toBe('unavailable');
    expect(noApi.win.count('deviceorientation')).toBe(0);
  });

  it('asks permission synchronously in the click, then calibrates and turns on', async () => {
    let resolvePerm!: (v: string) => void;
    const requestPermission = vi.fn(() => new Promise<string>((r) => { resolvePerm = r; }));
    const env = makeEnv(requestPermission);
    const states: TiltState[] = [];
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc, onState: (s) => states.push(s) });
    const pending = tilt.enableFromClick();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(requestPermission).toHaveBeenCalledWith();
    expect(tilt.getState()).toBe('asking');
    expect(env.win.count('deviceorientation')).toBe(0);
    resolvePerm('granted');
    await pending;
    expect(tilt.getState()).toBe('calibrating');
    expect(env.win.count('deviceorientation')).toBe(1);
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    orient(env, 0, 15);
    near(tilt.getOffset(), 0.995, 0);
    expect(states).toEqual(['asking', 'calibrating', 'on']);
    expect(env.win.count('deviceorientation')).toBe(1);
    tilt.dispose();
  });

  it('denied → denied; rejection or sync throw → unavailable; never attaches', async () => {
    const denied = makeEnv(() => Promise.resolve('denied'));
    const a = createTilt({ win: denied.win, screen: denied.screen, doc: denied.doc });
    await a.enableFromClick();
    expect(a.getState()).toBe('denied');
    expect(denied.win.count('deviceorientation')).toBe(0);

    const rejected = makeEnv(() => Promise.reject(new Error('nope')));
    const b = createTilt({ win: rejected.win, screen: rejected.screen, doc: rejected.doc });
    await b.enableFromClick();
    expect(b.getState()).toBe('unavailable');

    const thrown = makeEnv(() => { throw new Error('no prompt'); });
    const c = createTilt({ win: thrown.win, screen: thrown.screen, doc: thrown.doc });
    await c.enableFromClick();
    expect(c.getState()).toBe('unavailable');
  });

  it('without requestPermission attaches a relative deviceorientation listener after opt-in', async () => {
    const env = makeEnv();
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    await tilt.enableFromClick();
    expect(tilt.getState()).toBe('calibrating');
    expect(env.win.count('deviceorientation')).toBe(1);
    orient(env, null, 0);
    orient(env, Number.NaN, 0);
    orient(env, 0, null);
    expect(tilt.getState()).toBe('calibrating');
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    tilt.dispose();
    expect(env.win.count('deviceorientation')).toBe(0);
  });

  it('times out after 2 s without data, clears everything and allows a retry', async () => {
    vi.useFakeTimers();
    const env = makeEnv();
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    await tilt.enableFromClick();
    expect(tilt.getState()).toBe('calibrating');
    vi.advanceTimersByTime(1999);
    expect(tilt.getState()).toBe('calibrating');
    vi.advanceTimersByTime(1);
    expect(tilt.getState()).toBe('unavailable');
    expect(env.win.count('deviceorientation')).toBe(0);
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });

    // manual retry is allowed and can succeed
    const retry = tilt.enableFromClick();
    await retry;
    expect(tilt.getState()).toBe('calibrating');
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    tilt.dispose();
  });

  it('recenters on request, discarding the old target first', async () => {
    const env = makeEnv();
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    await tilt.enableFromClick();
    orient(env, 0, 0);
    orient(env, 0, 15);
    expect(tilt.getOffset().x).toBeGreaterThan(0.9);
    tilt.recenter();
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    orient(env, 0, 15);
    expect(Math.abs(tilt.getOffset().x)).toBeLessThan(0.01);
    orient(env, 0, 0);
    expect(tilt.getOffset().x).toBeLessThan(-0.9);
    tilt.dispose();
  });

  it('re-zeroes on screen orientation change and on resume without re-prompting', async () => {
    const requestPermission = vi.fn(() => Promise.resolve('granted'));
    const env = makeEnv(requestPermission);
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    await tilt.enableFromClick();
    orient(env, 0, 0);
    orient(env, 0, 15);
    expect(tilt.getOffset().x).toBeGreaterThan(0.9);
    env.screen.orientation.angle = 90;
    orient(env, 0, 0);
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    orient(env, 15, 0);
    expect(tilt.getOffset().x).toBeGreaterThan(0.9);
    expect(Math.abs(tilt.getOffset().y)).toBeLessThan(0.05);

    tilt.pause();
    expect(env.win.count('deviceorientation')).toBe(0);
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    orient(env, 15, 0);
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    tilt.resume();
    expect(tilt.getState()).toBe('calibrating');
    expect(env.win.count('deviceorientation')).toBe(1);
    orient(env, 15, 0);
    expect(tilt.getState()).toBe('on');
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    tilt.dispose();
  });

  it('falls back to window.orientation when screen.orientation is absent', async () => {
    const env = makeEnv();
    (env.win as any).orientation = 90;
    const tilt = createTilt({ win: env.win, screen: {}, doc: env.doc });
    await tilt.enableFromClick();
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    orient(env, 15, 0);
    expect(tilt.getOffset().x).toBeGreaterThan(0.9);
    expect(Math.abs(tilt.getOffset().y)).toBeLessThan(0.05);
    tilt.dispose();
  });

  it('clears the timeout once the first reading arrives, and a second enable while on is a no-op', async () => {
    vi.useFakeTimers();
    const requestPermission = vi.fn(() => Promise.resolve('granted'));
    const env = makeEnv(requestPermission);
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    await tilt.enableFromClick();
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    vi.advanceTimersByTime(5000);
    expect(tilt.getState()).toBe('on');
    expect(env.win.count('deviceorientation')).toBe(1);
    await tilt.enableFromClick();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(env.win.count('deviceorientation')).toBe(1);
    tilt.dispose();
  });

  it('recenter while calibrating keeps the session usable', async () => {
    const env = makeEnv();
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    await tilt.enableFromClick();
    tilt.recenter();
    expect(tilt.getState()).toBe('calibrating');
    expect(env.win.count('deviceorientation')).toBe(1);
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    tilt.dispose();
  });

  it('pause/resume hibernate on visibility change only for an enabled session', async () => {
    const env = makeEnv();
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    // never enabled: visibility changes do nothing
    env.doc.hidden = true;
    env.doc.visibilityState = 'hidden';
    env.doc.emit('visibilitychange');
    env.doc.hidden = false;
    env.doc.visibilityState = 'visible';
    env.doc.emit('visibilitychange');
    expect(env.win.count('deviceorientation')).toBe(0);
    expect(tilt.getState()).toBe('off');

    await tilt.enableFromClick();
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    env.doc.hidden = true;
    env.doc.visibilityState = 'hidden';
    env.doc.emit('visibilitychange');
    expect(env.win.count('deviceorientation')).toBe(0);
    expect(tilt.getOffset()).toEqual({ x: 0, y: 0 });
    env.doc.hidden = false;
    env.doc.visibilityState = 'visible';
    env.doc.emit('visibilitychange');
    expect(tilt.getState()).toBe('calibrating');
    expect(env.win.count('deviceorientation')).toBe(1);
    orient(env, 0, 0);
    expect(tilt.getState()).toBe('on');
    env.doc.emit('pagehide');
    expect(env.win.count('deviceorientation')).toBe(0);
    tilt.dispose();
  });

  it('disable turns off, clears state and invalidates a pending permission promise', async () => {
    let resolvePerm!: (v: string) => void;
    const requestPermission = vi.fn(() => new Promise<string>((r) => { resolvePerm = r; }));
    const env = makeEnv(requestPermission);
    const tilt = createTilt({ win: env.win, screen: env.screen, doc: env.doc });
    const pending = tilt.enableFromClick();
    expect(tilt.getState()).toBe('asking');
    tilt.disable();
    expect(tilt.getState()).toBe('off');
    resolvePerm('granted');
    await pending;
    expect(tilt.getState()).toBe('off');
    expect(env.win.count('deviceorientation')).toBe(0);

    const second = tilt.enableFromClick(); // can opt in again; second permission call resolves manually
    expect(requestPermission).toHaveBeenCalledTimes(2);
    expect(tilt.getState()).toBe('asking');
    resolvePerm('granted');
    await second;
    expect(tilt.getState()).toBe('calibrating');
    tilt.dispose();
    expect(tilt.getState()).toBe('off');
    await tilt.enableFromClick();
    expect(tilt.getState()).toBe('off');
  });
});
