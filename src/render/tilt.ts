import { clamp } from '../util/clamp';

export type TiltState = 'off' | 'asking' | 'calibrating' | 'on' | 'denied' | 'unavailable';
export interface TiltVector { x: number; y: number }
export type Axes = [number, number, number];

export interface TiltWindowLike {
  isSecureContext?: boolean;
  DeviceOrientationEvent?: unknown;
  addEventListener?: (type: string, fn: (ev: any) => void) => void;
  removeEventListener?: (type: string, fn: (ev: any) => void) => void;
  orientation?: number;
}
export interface TiltScreenLike { orientation?: { angle?: number } }
export interface TiltDocLike {
  hidden?: boolean;
  visibilityState?: string;
  addEventListener?: (type: string, fn: (ev: any) => void) => void;
  removeEventListener?: (type: string, fn: (ev: any) => void) => void;
}
export interface TiltOptions {
  win?: TiltWindowLike;
  screen?: TiltScreenLike;
  doc?: TiltDocLike;
  onState?: (state: TiltState) => void;
  timeoutMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}
export interface TiltSession {
  enableFromClick(): Promise<void>;
  recenter(): void;
  pause(): void;
  resume(): void;
  disable(): void;
  dispose(): void;
  getState(): TiltState;
  getOffset(): TiltVector;
}

const DEG = Math.PI / 180;

export function tiltAxes(beta: number, gamma: number, angleDeg: number): Axes {
  const b = beta * DEG;
  const g = gamma * DEG;
  const a = angleDeg * DEG;
  const X = Math.sin(g) * Math.cos(b);
  const Y = Math.sin(b);
  const Z = Math.cos(g) * Math.cos(b);
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  return [X * ca + Y * sa, Y * ca - X * sa, Z];
}

function normalizeTilt(v: number): number {
  const n = Math.sign(v) * clamp((Math.abs(v) - 0.025) / 0.235, 0, 1);
  return n === 0 ? 0 : n;
}

export function tiltFromAxes(axes: Axes, neutral: Axes): TiltVector {
  const dx = axes[0] - neutral[0];
  const dy = (axes[1] - neutral[1]) * neutral[2] - (axes[2] - neutral[2]) * neutral[1];
  return { x: normalizeTilt(dx), y: normalizeTilt(dy) };
}

export function tiltOffset(beta: number, gamma: number, angleDeg: number, neutral: Axes): TiltVector {
  return tiltFromAxes(tiltAxes(beta, gamma, angleDeg), neutral);
}

/**
 * Field-response optional tilt session. No listener, prompt or sensor read happens until
 * enableFromClick() is called from a user gesture. Everything stays in memory.
 */
export function createTilt(opts: TiltOptions = {}): TiltSession {
  const g = globalThis as any;
  const win: TiltWindowLike | undefined = opts.win ?? (typeof window !== 'undefined' ? (window as unknown as TiltWindowLike) : g);
  const screenLike: TiltScreenLike | undefined = opts.screen ?? (g.screen as TiltScreenLike | undefined);
  const doc: TiltDocLike | undefined = opts.doc ?? (g.document as TiltDocLike | undefined);
  const timeoutMs = opts.timeoutMs ?? 2000;
  const armTimer = opts.setTimer ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
  const disarmTimer = opts.clearTimer ?? ((id: unknown): void => clearTimeout(id as ReturnType<typeof setTimeout>));

  let state: TiltState = 'off';
  let offset: TiltVector = { x: 0, y: 0 };
  let neutral: Axes | null = null;
  let calibratedAngle: number | null = null;
  let lastReading: { beta: number; gamma: number } | null = null;
  let attached = false;
  let timer: unknown = null;
  let generation = 0;
  let wasEnabled = false;
  let paused = false;
  let disposed = false;

  const setState = (next: TiltState): void => {
    if (state === next) return;
    state = next;
    opts.onState?.(state);
  };

  const setOffset = (x: number, y: number): void => {
    offset = { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };
  };

  const clearTimer = (): void => {
    if (timer !== null) {
      disarmTimer(timer);
      timer = null;
    }
  };

  const readAngle = (): number => {
    const a = screenLike?.orientation?.angle;
    if (typeof a === 'number' && Number.isFinite(a)) return a;
    const legacy = win?.orientation;
    if (typeof legacy === 'number' && Number.isFinite(legacy)) return legacy;
    return 0;
  };

  const onOrientation = (ev: any): void => {
    if (disposed || paused) return;
    const beta = ev?.beta;
    const gamma = ev?.gamma;
    if (typeof beta !== 'number' || typeof gamma !== 'number' || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    const angle = readAngle();
    const axes = tiltAxes(beta, gamma, angle);
    lastReading = { beta, gamma };
    if (neutral === null || calibratedAngle === null) {
      neutral = axes;
      calibratedAngle = angle;
      clearTimer();
      setOffset(0, 0);
      setState('on');
      return;
    }
    if (angle !== calibratedAngle) {
      // Screen rotated: re-zero at the new angle and discard the old target first.
      neutral = axes;
      calibratedAngle = angle;
      setOffset(0, 0);
      return;
    }
    const v = tiltFromAxes(axes, neutral);
    setOffset(v.x, v.y);
  };

  const attachListener = (): boolean => {
    if (attached) return true;
    if (!win || typeof win.addEventListener !== 'function') return false;
    win.addEventListener('deviceorientation', onOrientation);
    attached = true;
    return true;
  };

  const detachListener = (): void => {
    if (attached && win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('deviceorientation', onOrientation);
    }
    attached = false;
    clearTimer();
  };

  const startTimeout = (): void => {
    clearTimer();
    timer = armTimer(() => {
      timer = null;
      if (disposed || state !== 'calibrating' || !attached) return;
      detachListener();
      neutral = null;
      calibratedAngle = null;
      lastReading = null;
      wasEnabled = false;
      paused = false;
      setOffset(0, 0);
      setState('unavailable');
    }, timeoutMs);
  };

  const fail = (kind: 'denied' | 'unavailable'): void => {
    detachListener();
    neutral = null;
    calibratedAngle = null;
    lastReading = null;
    wasEnabled = false;
    paused = false;
    setOffset(0, 0);
    setState(kind);
  };

  const enableFromClick = async (): Promise<void> => {
    if (disposed) return;
    if (state === 'on' || state === 'calibrating' || state === 'asking') return;
    const myGen = ++generation;
    if (!win || win.isSecureContext !== true || typeof win.DeviceOrientationEvent !== 'function') {
      fail('unavailable');
      return;
    }
    const DOE = win.DeviceOrientationEvent as { requestPermission?: () => Promise<string> | string };
    if (typeof DOE.requestPermission === 'function') {
      setState('asking');
      let result: string;
      try {
        result = await DOE.requestPermission();
      } catch {
        if (myGen === generation && !disposed) fail('unavailable');
        return;
      }
      if (myGen !== generation || disposed) return;
      if (result !== 'granted') {
        fail('denied');
        return;
      }
    }
    if (myGen !== generation || disposed) return;
    if (!attachListener()) {
      fail('unavailable');
      return;
    }
    wasEnabled = true;
    paused = false;
    neutral = null;
    calibratedAngle = null;
    lastReading = null;
    setOffset(0, 0);
    setState('calibrating');
    startTimeout();
    if (doc?.hidden === true || doc?.visibilityState === 'hidden') pause();
  };

  const recenter = (): void => {
    if (disposed) return;
    setOffset(0, 0);
    if (state !== 'on' && state !== 'calibrating') return;
    if (lastReading && attached) {
      const angle = readAngle();
      neutral = tiltAxes(lastReading.beta, lastReading.gamma, angle);
      calibratedAngle = angle;
      if (state === 'calibrating') {
        clearTimer();
        setState('on');
      }
    } else {
      neutral = null;
    }
  };

  const pause = (): void => {
    if (disposed || paused || !attached) return;
    wasEnabled = wasEnabled || state === 'on' || state === 'calibrating';
    detachListener();
    neutral = null;
    calibratedAngle = null;
    lastReading = null;
    setOffset(0, 0);
    paused = true;
  };

  const resume = (): void => {
    if (disposed || !paused) return;
    paused = false;
    if (!wasEnabled) return;
    if (!attachListener()) {
      wasEnabled = false;
      fail('unavailable');
      return;
    }
    neutral = null;
    calibratedAngle = null;
    lastReading = null;
    setOffset(0, 0);
    setState('calibrating');
    startTimeout();
  };

  const disable = (): void => {
    generation++;
    wasEnabled = false;
    paused = false;
    detachListener();
    neutral = null;
    calibratedAngle = null;
    lastReading = null;
    setOffset(0, 0);
    if (!disposed) setState('off');
  };

  const onVisibility = (): void => {
    if (disposed) return;
    const hidden = doc?.hidden === true || doc?.visibilityState === 'hidden';
    if (hidden) pause();
    else resume();
  };
  const onPageHide = (): void => {
    if (!disposed) pause();
  };

  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', onVisibility);
    doc.addEventListener('pagehide', onPageHide);
  }

  const dispose = (): void => {
    if (disposed) return;
    generation++;
    wasEnabled = false;
    paused = false;
    detachListener();
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', onVisibility);
      doc.removeEventListener('pagehide', onPageHide);
    }
    disposed = true;
    neutral = null;
    calibratedAngle = null;
    lastReading = null;
    setOffset(0, 0);
    setState('off');
  };

  return {
    enableFromClick,
    recenter,
    pause,
    resume,
    disable,
    dispose,
    getState: () => state,
    getOffset: () => ({ x: offset.x, y: offset.y }),
  };
}
