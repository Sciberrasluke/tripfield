export const RECEIPT_W = 1024;
export const RECEIPT_H = 2048;
export const RECEIPT_PAD = 64;
export const RECEIPT_LINE_H = 44;
const INK = '#ECEAE4';
const ACID = '#C8FF1E';
const VOID = '#050506';

/**
 * B.4.1 receipt card: 1024x2048 canvas, 64 px padding, 500 28px JetBrains Mono, 44 px lines,
 * first line acid. An optional existing canvas of the right size is redrawn in place. 28 px keeps
 * the 52-column aligned rows inside the 1024 px card without clipping.
 */
export function drawReceiptCard(lines: string[], target?: HTMLCanvasElement, colors?: { ink?: string; accent?: string; void?: string }): HTMLCanvasElement {
  const ink = colors?.ink ?? INK;
  const accent = colors?.accent ?? ACID;
  const voidBg = colors?.void ?? VOID;
  const reuse = !!target && target.width === RECEIPT_W && target.height === RECEIPT_H;
  const canvas = reuse && target ? target : document.createElement('canvas');
  if (!reuse) {
    canvas.width = RECEIPT_W;
    canvas.height = RECEIPT_H;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = voidBg;
  ctx.fillRect(0, 0, RECEIPT_W, RECEIPT_H);
  ctx.font = '500 28px "JetBrains Mono"';
  ctx.textBaseline = 'top';
  for (let i = 0; i < lines.length; i++) {
    const y = RECEIPT_PAD + i * RECEIPT_LINE_H;
    if (y + RECEIPT_LINE_H > RECEIPT_H) break;
    ctx.fillStyle = i === 0 ? accent : ink;
    ctx.fillText(lines[i], RECEIPT_PAD, y);
  }
  // Small botanical colophon in the top-right corner: a four-petal seed mark.
  const fx = RECEIPT_W - RECEIPT_PAD - 14;
  const fy = RECEIPT_PAD + 15;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 2;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.ellipse(fx + Math.cos(a) * 10, fy + Math.sin(a) * 10, 9, 4.5, a, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(fx, fy, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.globalAlpha = 1;
  return canvas;
}
