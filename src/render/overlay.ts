import type { ScreenPoint } from './camera';
import { lightCenter } from './response';

export interface ActiveMark { a: ScreenPoint; b?: ScreenPoint; row?: boolean; head?: ScreenPoint | null }
export interface PassiveLight { nx: number; ny: number; strength: number }

export const ACID = '#C8FF1E';
export const INK = '#ECEAE4';

/**
 * Draw the single transient highlight on the 2D overlay canvas (CSS pixel space).
 * Clears first, so highlights never accumulate. Nothing here touches the WebGL canvas.
 */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  mark: ActiveMark | null,
  light?: PassiveLight | null,
): void {
  ctx.clearRect(0, 0, w, h);
  if (light && light.strength > 0) {
    const c = lightCenter(light.nx, light.ny);
    const cx = c.u * w;
    const cy = c.v * h;
    const rx = 0.22 * w;
    const ry = 0.22 * h;
    const alpha = 0.12 * Math.min(1, light.strength);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(236,234,228,${alpha})`);
    g.addColorStop(1, 'rgba(236,234,228,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (!mark) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ACID;
  ctx.fillStyle = ACID;
  if (mark.b) {
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(mark.a.x, mark.a.y);
    ctx.lineTo(mark.b.x, mark.b.y);
    ctx.stroke();
    if (!mark.row) {
      for (const p of [mark.a, mark.b]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(mark.a.x, mark.a.y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(mark.a.x, mark.a.y, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  if (mark.head) {
    ctx.beginPath();
    ctx.arc(mark.head.x, mark.head.y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(mark.head.x, mark.head.y, 7, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
