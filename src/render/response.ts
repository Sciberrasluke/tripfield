/** Field-response passive maths (M2.9). Pure; no DOM, no state. */

export interface Shift { x: number; y: number }
export interface LightCenter { u: number; v: number }

const clean = (v: number): number => (v === 0 ? 0 : v);

/** Screen-space parallax target in CSS px: (nx, ny) * 12 * depth. */
export function shiftTarget(nx: number, ny: number, depth: number): Shift {
  return { x: clean(nx * 12 * depth), y: clean(ny * 12 * depth) };
}

/**
 * Exponential smoothing of the passive offset only:
 * current += (target - current) * (1 - exp(-min(dtMs, 50) / 110)); snap within 0.001.
 */
export function smoothShift(current: Shift, target: Shift, dtMs: number): Shift {
  const dt = Math.min(Math.max(dtMs, 0), 50);
  const k = 1 - Math.exp(-dt / 110);
  let x = current.x + (target.x - current.x) * k;
  let y = current.y + (target.y - current.y) * k;
  if (Math.abs(target.x - x) <= 0.001) x = target.x;
  if (Math.abs(target.y - y) <= 0.001) y = target.y;
  return { x: clean(x), y: clean(y) };
}

export function shiftSettled(current: Shift, target: Shift, eps = 0.001): boolean {
  return Math.abs(target.x - current.x) <= eps && Math.abs(target.y - current.y) <= eps;
}

/** Fixed views: brightness light centred at UV (.5 + .36 nx, .5 + .36 ny), top-left origin. */
export function lightCenter(nx: number, ny: number): LightCenter {
  return { u: 0.5 + 0.36 * nx, v: 0.5 + 0.36 * ny };
}

/** Max +12% ink at the light centre, linear falloff to zero at radius .22, scaled by input strength. */
export function lightIntensity(u: number, v: number, nx: number, ny: number): number {
  const c = lightCenter(nx, ny);
  const d = Math.hypot(u - c.u, v - c.v);
  const fall = Math.max(0, Math.min(1, 1 - d / 0.22));
  const strength = Math.min(1, Math.hypot(nx, ny));
  return 0.12 * fall * strength;
}

