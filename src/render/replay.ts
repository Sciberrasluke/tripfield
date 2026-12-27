/** M4.9 deterministic time sweeps: first light (3.5 s ease) and replay (20 s linear). */
export type Ease = (t: number) => number;

export const linear: Ease = (t) => t;

export const easeInOutCubic: Ease = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export interface SweepOptions {
  tMin: number;
  tMax: number;
  ms: number;
  ease?: Ease;
  onUpdate: (value: number) => void;
  /** Injectable clock hooks for tests; default to requestAnimationFrame/cancelAnimationFrame. */
  raf?: (cb: (ts: number) => void) => number;
  caf?: (id: number) => void;
}

/** Run a sweep and return a cancel function. Cancelling stops all future updates. */
export function runSweep(opts: SweepOptions): () => void {
  const { tMin, tMax, ms, ease = linear, onUpdate } = opts;
  if (!(ms > 0)) {
    onUpdate(tMax);
    return () => {};
  }
  const raf = opts.raf ?? ((cb: (ts: number) => void) => requestAnimationFrame(cb));
  const caf = opts.caf ?? ((id: number) => cancelAnimationFrame(id));
  let cancelled = false;
  let start: number | null = null;
  let id = 0;
  const step = (ts: number): void => {
    if (cancelled) return;
    if (start === null) start = ts;
    const t = Math.min(1, Math.max(0, (ts - start) / ms));
    onUpdate(tMin + (tMax - tMin) * ease(t));
    if (t < 1) {
      id = raf(step);
    } else {
      id = 0;
    }
  };
  id = raf(step);
  return () => {
    cancelled = true;
    if (id) { caf(id); id = 0; }
  };
}
