/**
 * B.5/M7.2a adaptive quality ladder (pure). SCALES [2,1.5,1,0.75,0.6]; 30-frame windows: >22 ms
 * step down, frames near the display's refresh period accumulate good frames; good streak doubles
 * per down-step (cap 300) to damp oscillation; startup normalised to the largest rung <= min(DPR,2)
 * (floor 0.6); resetWindow on preset/trip/reduced/visibility. Wired to engine.setPixelRatio in
 * actions.ts. See ADR 0005.
 */
export const SCALES = [2, 1.5, 1, 0.75, 0.6] as const;

/**
 * B.5: quality ladder. Slow frames (> 22 ms) step down one rung; fast frames (< 14 ms)
 * step up one rung only after 60 consecutive good frames. Pure.
 */
export function stepScale(current: number, avgMs: number, goodStreak = 0, upMs = 14): number {
  let idx = SCALES.findIndex((s) => s <= current);
  if (idx === -1) idx = SCALES.length - 1;
  if (avgMs > 22) idx = Math.min(idx + 1, SCALES.length - 1);
  else if (avgMs < upMs && goodStreak >= 60) idx = Math.max(idx - 1, 0);
  return SCALES[idx];
}


export interface QualityController {
  /** Feed one rendered frame's delta in ms (only call on frames that actually rendered). */
  frame(dtMs: number): void;
  /** Drop the current measurement window (e.g. on preset change) without changing the rung. */
  resetWindow(): void;
  /** Current render scale (the last value passed to apply, or initial). */
  current(): number;
}

/**
 * M7.2a: wire the B.5 ladder to real frames. Averages 30-frame windows: >22 ms steps
 * down one rung immediately; <14 ms adds 30 good frames, and a good streak steps up one rung
 * (the required streak doubles after each down-step, up to 300, to damp oscillation). The
 * start scale is normalised to the ladder (largest rung <= device scale; raw < 0.6 uses the
 * ladder floor 0.6) and step-ups are capped there so a 1x phone is never supersampled.
 */
export function createQualityController(opts: {
  initial: number;
  apply: (scale: number) => void;
}): QualityController {
  const raw = Math.min(2, Number.isFinite(opts.initial) && opts.initial > 0 ? opts.initial : 1);
  // Normalize a non-ladder device scale (e.g. 125% Windows = 1.25) down to the largest rung
  // <= it. Otherwise the first slow window maps 1.25 -> 1 -> 0.75 and skips 1 entirely.
  const startIdx = SCALES.findIndex((s) => s <= raw);
  const maxScale: number = startIdx === -1 ? SCALES[SCALES.length - 1] : SCALES[startIdx];
  let cur: number = maxScale;
  if (cur !== raw) {
    try { opts.apply(cur); } catch { /* apply must not prevent construction */ }
  }
  let sum = 0;
  let count = 0;
  let good = 0;
  // Hysteresis: after stepping down, require twice as many good frames before stepping back up
  // (doubling on repeated down-steps, capped at 300) so a borderline device cannot oscillate
  // between two rungs every few seconds. A successful step-up decays the requirement by a quarter (floor 60).
  let goodNeeded = 60;
  // Display refresh estimate: rAF deltas cluster at the vsync period. Cap at 16.67 ms so a device
  // delivering 30 fps on a 60 Hz panel is never mistaken for a 30 Hz display. On a 60 Hz panel the
  // old fixed 14 ms fast threshold could never be reached, so the ladder never stepped back up.
  let periodMs = 1000 / 60;
  const commit = (next: number): void => {
    if (next === cur) return;
    cur = next;
    opts.apply(next);
  };
  return {
    frame(dtMs: number): void {
      if (!Number.isFinite(dtMs) || dtMs <= 0) return;
      if (dtMs >= 4) periodMs = Math.min(periodMs, dtMs);
      const upMs = Math.max(14, periodMs * 1.15);
      sum += dtMs;
      count += 1;
      if (count < 30) return;
      const avg = sum / count;
      sum = 0;
      count = 0;
      if (avg > 22) {
        good = 0;
        const before = cur;
        commit(stepScale(cur, avg, 0));
        // Each further down-step doubles the good-frame requirement (cap 300) so a borderline
        // device cannot flip rungs every few seconds; resetWindow() starts a fresh session.
        if (cur !== before) goodNeeded = Math.min(300, goodNeeded * 2);
      } else if (avg < upMs) {
        good += 30;
        if (good >= goodNeeded) {
          const next = stepScale(cur, avg, good, upMs);
          good = 0;
          const capped = Math.min(next, maxScale);
          if (capped !== cur) {
            commit(capped);
            goodNeeded = Math.max(60, Math.floor(goodNeeded * 0.75)); // recover gradually: decay penalty, floor 60
          }
        }
      } else {
        good = 0;
      }
    },
    resetWindow(): void { sum = 0; count = 0; good = 0; goodNeeded = 60; },
    current: () => cur,
  };
}
