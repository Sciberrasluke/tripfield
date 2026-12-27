import { clampCam, type CamState } from './camera';

export { clampCam };

export interface RectLike { left: number; top: number; width: number; height: number }
export interface TapSample { t: number; x: number; y: number }

/** Spatial-view drag: 0.3 deg per CSS px horizontally, polar inverted so drag down tilts up. */
export function applyDrag(cam: CamState, dx: number, dy: number): CamState {
  return clampCam({ az: cam.az + 0.3 * dx, pol: cam.pol - 0.3 * dy, dist: cam.dist });
}

/** Double tap/click within 300 ms and 30 CSS px. */
export function isDoubleTap(prev: TapSample | null, next: TapSample): boolean {
  if (prev === null) return false;
  const dt = next.t - prev.t;
  if (dt < 0 || dt > 300) return false;
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  return dx * dx + dy * dy <= 900;
}

/** Client coords -> normalised [-1, 1] per axis, right/down positive. */
export function toNormalized(clientX: number, clientY: number, rect: RectLike): { nx: number; ny: number } {
  return {
    nx: rect.width > 0 ? ((clientX - rect.left) / rect.width) * 2 - 1 : 0,
    ny: rect.height > 0 ? ((clientY - rect.top) / rect.height) * 2 - 1 : 0,
  };
}

export interface ControlsCallbacks {
  getCamera(): CamState;
  setCamera(cam: CamState, reason: 'drag' | 'pinch' | 'wheel' | 'key' | 'inertia'): void;
  isSpatial(): boolean;
  isReducedMotion?: () => boolean;
  onHover?(p: { nx: number; ny: number; x: number; y: number } | null): void;
  onDown?(p: { x: number; y: number; touch: boolean }): void;
  onMove?(p: { x: number; y: number; touch: boolean }): void;
  onTap?(p: { x: number; y: number; touch: boolean }): void;
  onDoubleTap?(p: { x: number; y: number }): void;
  onScan?(dx: number, dy: number, p: { x: number; y: number; touch: boolean }): void;
  onArrow?(dir: -1 | 1): void;
  onEnter?(): void;
  onHome?(): void;
  /** Pointer cancelled or controls cleared: drop transient previews. */
  onCancel?(): void;
  /** All active pointers ended (tap, drag or cancel). */
  onRelease?(): void;
}

export interface Controls {
  /** Drop active pointers, inertia and the last tap (sheet open, hidden tab, preset change). */
  clear(): void;
}

interface PointerRec {
  id: number;
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  startX: number;
  startY: number;
  startT: number;
  lastT: number;
  type: string;
  moved: boolean;
  tapValid: boolean;
  vAz: number;
}

const TAP_SLOP = 6;
const TAP_MS = 300;
const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Field-response input contract (M2.8): pointer orbit, pinch, wheel, keyboard, double-tap. */
export function attachControls(canvas: HTMLCanvasElement, cb: ControlsCallbacks): Controls {
  const pointers = new Map<number, PointerRec>();
  let order: number[] = [];
  let pinchDist = 0;
  let lastTap: TapSample | null = null;
  let inertiaV = 0;
  let inertiaRaf = 0;
  let inertiaLast = 0;

  const local = (e: PointerEvent): { x: number; y: number; nx: number; ny: number; rect: DOMRect } => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    return { x, y, nx: rect.width > 0 ? (x / rect.width) * 2 - 1 : 0, ny: rect.height > 0 ? (y / rect.height) * 2 - 1 : 0, rect };
  };

  const stopInertia = (): void => {
    inertiaV = 0;
    if (inertiaRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(inertiaRaf);
    inertiaRaf = 0;
  };

  const startInertia = (vAz: number): void => {
    if (Math.abs(vAz) < 0.5 || cb.isReducedMotion?.() || typeof requestAnimationFrame !== 'function') return;
    stopInertia();
    inertiaV = vAz;
    inertiaLast = nowMs();
    const step = (t: number): void => {
      const dt = Math.min(50, Math.max(0, t - inertiaLast));
      inertiaLast = t;
      inertiaV *= Math.exp(-dt / 160);
      if (dt <= 0 || Math.abs(inertiaV) < 0.5 || cb.isReducedMotion?.()) {
        inertiaV = 0;
        inertiaRaf = 0;
        return;
      }
      const cam = cb.getCamera();
      cb.setCamera(clampCam({ az: cam.az + (inertiaV * dt) / 1000, pol: cam.pol, dist: cam.dist }), 'inertia');
      inertiaRaf = requestAnimationFrame(step);
    };
    inertiaRaf = requestAnimationFrame(step);
  };

  const pinchSeparation = (): number => {
    if (order.length < 2) return 0;
    const a = pointers.get(order[0]);
    const b = pointers.get(order[1]);
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    stopInertia();
    const p = local(e);
    const rec: PointerRec = {
      id: e.pointerId, x: p.x, y: p.y, lastX: p.x, lastY: p.y, startX: p.x, startY: p.y,
      startT: nowMs(), lastT: nowMs(), type: e.pointerType || 'mouse',
      moved: false, tapValid: true, vAz: 0,
    };
    pointers.set(e.pointerId, rec);
    order = [...pointers.keys()];
    try { canvas.setPointerCapture(e.pointerId); } catch { /* capture is best-effort */ }
    if (order.length === 1) {
      cb.onDown?.({ x: p.x, y: p.y, touch: rec.type !== 'mouse' });
    } else {
      for (const r of pointers.values()) { r.tapValid = false; r.moved = true; }
      pinchDist = pinchSeparation();
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    const rec = pointers.get(e.pointerId);
    if (!rec) {
      if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && e.buttons === 0) {
        const p = local(e);
        cb.onHover?.({ nx: p.nx, ny: p.ny, x: p.x, y: p.y });
      }
      return;
    }
    const p = local(e);
    const t = nowMs();
    rec.x = p.x;
    rec.y = p.y;

    if (pointers.size >= 2) {
      const sep = pinchSeparation();
      if (pinchDist > 0 && sep > 0) {
        const cam = cb.getCamera();
        cb.setCamera(clampCam({ az: cam.az, pol: cam.pol, dist: cam.dist * (pinchDist / sep) }), 'pinch');
      }
      pinchDist = sep;
      rec.lastX = p.x; rec.lastY = p.y; rec.lastT = t;
      return;
    }

    const touch = rec.type !== 'mouse';
    if (!rec.moved) {
      const sx = p.x - rec.startX;
      const sy = p.y - rec.startY;
      if (Math.hypot(sx, sy) <= TAP_SLOP) {
        cb.onMove?.({ x: p.x, y: p.y, touch });
        rec.lastX = p.x; rec.lastY = p.y; rec.lastT = t;
        return;
      }
      rec.moved = true;
      rec.tapValid = false;
      lastTap = null;
      cb.onMove?.({ x: p.x, y: p.y, touch });
      if (cb.isSpatial()) {
        const cam = cb.getCamera();
        cb.setCamera(applyDrag(cam, sx, sy), 'drag');
        const dt = Math.max(1, t - rec.startT);
        rec.vAz = (sx * 0.3 * 1000) / dt;
      } else {
        cb.onScan?.(sx, sy, { x: p.x, y: p.y, touch });
      }
      rec.lastX = p.x; rec.lastY = p.y; rec.lastT = t;
      return;
    }

    const dx = p.x - rec.lastX;
    const dy = p.y - rec.lastY;
    const dt = Math.max(1, t - rec.lastT);
    cb.onMove?.({ x: p.x, y: p.y, touch });
    if (cb.isSpatial()) {
      if (dx !== 0 || dy !== 0) {
        const cam = cb.getCamera();
        cb.setCamera(applyDrag(cam, dx, dy), 'drag');
        rec.vAz = (dx * 0.3 * 1000) / dt;
      }
    } else if (dx !== 0 || dy !== 0) {
      cb.onScan?.(dx, dy, { x: p.x, y: p.y, touch });
    }
    rec.lastX = p.x; rec.lastY = p.y; rec.lastT = t;
  };

  const endPointer = (e: PointerEvent, allowTap: boolean): void => {
    const rec = pointers.get(e.pointerId);
    if (!rec) return;
    const wasSingle = pointers.size === 1;
    const t = nowMs();
    if (allowTap && wasSingle && rec.tapValid && !rec.moved) {
      const moved = Math.hypot(rec.x - rec.startX, rec.y - rec.startY);
      if (t - rec.startT <= TAP_MS && moved <= TAP_SLOP) {
        const sample: TapSample = { t, x: rec.x, y: rec.y };
        const touch = rec.type !== 'mouse';
        if (isDoubleTap(lastTap, sample)) {
          lastTap = null;
          cb.onDoubleTap?.({ x: rec.x, y: rec.y });
        } else {
          lastTap = sample;
          cb.onTap?.({ x: rec.x, y: rec.y, touch });
        }
      }
    }
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    const wasDragged = rec.moved;
    const vAz = rec.vAz;
    pointers.delete(e.pointerId);
    order = [...pointers.keys()];
    if (pointers.size === 1) {
      const rem = pointers.get(order[0]);
      if (rem) {
        rem.startX = rem.x; rem.startY = rem.y;
        rem.lastX = rem.x; rem.lastY = rem.y;
        rem.startT = t; rem.lastT = t;
        rem.moved = true; rem.tapValid = false; rem.vAz = 0;
      }
      pinchDist = 0;
    } else if (pointers.size === 0) {
      pinchDist = 0;
      if (allowTap && wasDragged && wasSingle && cb.isSpatial()) startInertia(vAz);
      cb.onRelease?.();
    }
  };

  const onPointerUp = (e: PointerEvent): void => endPointer(e, true);
  const onPointerCancel = (e: PointerEvent): void => {
    endPointer(e, false);
    // Only end transient previews once every finger is gone; a pinch losing one pointer keeps the gesture.
    if (pointers.size === 0) cb.onCancel?.();
  };
  const onLostCapture = (e: PointerEvent): void => endPointer(e, false);

  const onPointerLeave = (e: PointerEvent): void => {
    if (pointers.size === 0 && (e.pointerType === 'mouse' || e.pointerType === 'pen')) cb.onHover?.(null);
  };

  const onWheel = (e: WheelEvent): void => {
    if (e.ctrlKey || e.metaKey) return; // leave browser zoom alone
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight || 800 : 1;
    const delta = e.deltaY * unit;
    if (!Number.isFinite(delta) || delta === 0) return;
    const cam = cb.getCamera();
    cb.setCamera(clampCam({ az: cam.az, pol: cam.pol, dist: cam.dist * Math.exp(delta * 0.0012) }), 'wheel');
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const cam = cb.getCamera();
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      cb.setCamera(clampCam({ az: cam.az, pol: cam.pol, dist: cam.dist / 1.2 }), 'key');
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      cb.setCamera(clampCam({ az: cam.az, pol: cam.pol, dist: cam.dist * 1.2 }), 'key');
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      cb.onArrow?.(-1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      cb.onArrow?.(1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      cb.onEnter?.();
    } else if (e.key === 'Home') {
      e.preventDefault();
      cb.onHome?.();
    }
  };

  const clear = (): void => {
    stopInertia();
    for (const id of pointers.keys()) {
      try { canvas.releasePointerCapture(id); } catch { /* ignore */ }
    }
    pointers.clear();
    order = [];
    pinchDist = 0;
    lastTap = null;
    cb.onHover?.(null);
    cb.onCancel?.();
  };

  const onDocVisibility = (): void => {
    if (typeof document !== 'undefined' && document.hidden) clear();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('lostpointercapture', onLostCapture);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('keydown', onKeyDown);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onDocVisibility);

  return {
    clear,
  };
}
