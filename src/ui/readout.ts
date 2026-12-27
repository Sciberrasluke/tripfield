import type { Readout } from '../render/types';
import { COPY } from './copy';

export interface ReadoutPoint { x: number; y: number }
export interface ReadoutBounds { w: number; h: number; top: number; bottom: number }
export interface ReadoutObstacle { left: number; right: number; top: number; bottom: number }
export interface ReadoutPlacement { x: number; y: number; hidden: boolean }

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Place the readout plate inside the HUD band. Anchored near its hit when possible, flipped to
 * the other side when it would leave the band, kept clear of the edge arrows, and hidden rather
 * than drawn over the rail when the band is shorter than the card.
 */
export function placeReadout(
  anchor: ReadoutPoint | null,
  bounds: ReadoutBounds,
  size: { w: number; h: number },
  obstacles: readonly ReadoutObstacle[] = [],
  margin = 12,
): ReadoutPlacement {
  const cw = size.w;
  const ch = size.h;
  const bandTop = bounds.top;
  const bandBottom = Math.max(bounds.top, bounds.bottom);
  if (!(cw > 0 && ch > 0)) return { x: margin, y: bandTop, hidden: false };
  const maxX = Math.max(margin, bounds.w - cw - margin);
  const maxY = Math.max(bandTop, bandBottom - ch);
  let x = margin;
  let y = bandTop;
  if (anchor) {
    x = anchor.x + 16;
    if (x + cw > bounds.w - margin) x = anchor.x - cw - 16;
    y = anchor.y + 14;
    if (y + ch > bandBottom) y = anchor.y - ch - 14;
  } else {
    x = bounds.w - cw - margin;
    y = bandBottom - ch - margin;
  }
  x = clamp(x, margin, maxX);
  y = clamp(y, bandTop, maxY);
  if (bandBottom - bandTop < ch) return { x, y, hidden: true };

  const hits = obstacles.filter((o) => o.bottom > y && o.top < y + ch && o.right > 0 && o.left < bounds.w);
  if (hits.length) {
    const gap = 8;
    const mid = bounds.w / 2;
    let leftWall = margin;
    let rightWall = bounds.w - margin;
    for (const o of hits) {
      if ((o.left + o.right) / 2 < mid) leftWall = Math.max(leftWall, o.right + gap);
      else rightWall = Math.min(rightWall, o.left - gap);
    }
    if (leftWall + cw <= rightWall) {
      // Fits between the arrows: slide into the central gap.
      x = clamp(x, leftWall, rightWall - cw);
    } else {
      // Too wide for the gap: sit above or below the arrow band instead of underneath it.
      const top = Math.min(...hits.map((o) => o.top));
      const bottom = Math.max(...hits.map((o) => o.bottom));
      const above = Math.floor(top - gap - ch);
      const below = Math.ceil(bottom + gap);
      if (above >= bandTop) y = above;
      else if (below + ch <= bandBottom) y = below;
      else return { x, y, hidden: true };
    }
  }
  return { x, y, hidden: false };
}

const artNavObstacles = (): ReadoutObstacle[] => {
  if (typeof document === 'undefined') return [];
  const nav = document.querySelector<HTMLElement>('#art-nav');
  if (!nav || nav.hidden) return [];
  const out: ReadoutObstacle[] = [];
  for (const btn of nav.querySelectorAll<HTMLElement>('.art-arrow')) {
    const r = btn.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  return out;
};
export interface ReadoutView {
  el: HTMLElement;
  showTrip(ro: Readout, anchor: ReadoutPoint | null, bounds: ReadoutBounds, note?: string | null): void;
  showText(text: string, anchor: ReadoutPoint | null, bounds: ReadoutBounds): void;
  hide(): void;
}
/** 4.8: semantic-zoom / pinned readout plate. Four mono rows + UTC tag; fare in acid. */
export function createReadout(parent: HTMLElement): ReadoutView {
  const el = document.createElement('aside');
  el.id = 'readout';
  el.className = 'readout';
  el.hidden = true;
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = `<div class="readout-inner">
    <div class="readout-grip" data-ro-grip>
      <div class="ro-row ro-date"><span id="ro-date"></span></div>
      <div class="ro-row ro-time"><span id="ro-time"></span><span class="ro-utc">${COPY.utc}</span></div>
      <div class="ro-rule" aria-hidden="true"></div>
      <div class="ro-row ro-kmmin"><span id="ro-km"></span><span class="ro-slash" aria-hidden="true">·</span><span id="ro-min"></span></div>
      <div class="ro-row ro-fareprod"><span id="ro-fare" class="ro-fare"></span><span id="ro-product" class="ro-product"></span></div>
      <p class="ro-note" id="ro-note" hidden></p>
    </div>
  </div>`;
  parent.append(el);
  const grip = el.querySelector<HTMLElement>('[data-ro-grip]')!;
  const fDate = el.querySelector<HTMLElement>('#ro-date')!;
  const fTime = el.querySelector<HTMLElement>('#ro-time')!;
  const fKm = el.querySelector<HTMLElement>('#ro-km')!;
  const fMin = el.querySelector<HTMLElement>('#ro-min')!;
  const fFare = el.querySelector<HTMLElement>('#ro-fare')!;
  const fProd = el.querySelector<HTMLElement>('#ro-product')!;
  const fNote = el.querySelector<HTMLElement>('#ro-note')!;

  let shown = false;
  let lastKey = '';
  let cw = 0;
  let ch = 0;
  let lastTransform = '';

  const place = (anchor: ReadoutPoint | null, bounds: ReadoutBounds): void => {
    if (!shown) return;
    if (cw === 0 || ch === 0) { cw = el.offsetWidth; ch = el.offsetHeight; }
    const p = placeReadout(anchor, bounds, { w: cw, h: ch }, artNavObstacles());
    el.style.visibility = p.hidden ? 'hidden' : '';
    const next = `translate3d(${Math.round(p.x)}px, ${Math.round(p.y)}px, 0)`;
    if (next !== lastTransform) { el.style.transform = next; lastTransform = next; }
  };

  const reveal = (key: string, anchor: ReadoutPoint | null, bounds: ReadoutBounds): void => {
    const keyChanged = key !== lastKey;
    if (!shown) {
      shown = true;
      el.hidden = false;
      // Start slightly low/dim, then settle (opacity only + position set before paint).
      el.classList.remove('is-on');
      void el.offsetWidth;
      el.classList.add('is-on');
      cw = 0; ch = 0;
    }
    if (keyChanged || cw === 0 || ch === 0) {
      // Content changes can change the plate's size; measure only when it actually changed.
      cw = el.offsetWidth; ch = el.offsetHeight;
    }
    lastKey = key;
    place(anchor, bounds);
  };

  return {
    el,
    showTrip(ro, anchor, bounds, note) {
      const key = `trip|${ro.date}|${ro.time}|${ro.km}|${ro.minutes}|${ro.fare}|${ro.product}|${note ?? ''}`;
      if (key !== lastKey) {
        grip.querySelector<HTMLElement>('.ro-date')!.hidden = false;
        grip.querySelector<HTMLElement>('.ro-time')!.hidden = false;
        grip.querySelector<HTMLElement>('.ro-rule')!.hidden = false;
        grip.querySelector<HTMLElement>('.ro-kmmin')!.hidden = false;
        grip.querySelector<HTMLElement>('.ro-fareprod')!.hidden = false;
        const txt = grip.querySelector<HTMLElement>('.ro-text');
        if (txt) txt.hidden = true;
        fDate.textContent = ro.date;
        fTime.textContent = ro.time;
        fKm.textContent = ro.km;
        fMin.textContent = ro.minutes;
        fFare.textContent = ro.fare;
        fProd.textContent = ro.product;
        if (note) { fNote.textContent = note; fNote.hidden = false; } else { fNote.textContent = ''; fNote.hidden = true; }
        el.dataset.kind = 'trip';
        el.setAttribute('aria-label', `${ro.date} ${ro.time}, ${ro.km}, ${ro.minutes}, ${ro.fare}, ${ro.product}${note ? ', ' + note : ''}`);
      }
      reveal(key, anchor, bounds);
    },
    showText(text, anchor, bounds) {
      const key = `text|${text}`;
      if (key !== lastKey) {
        if (!grip.querySelector('.ro-text')) {
          const p = document.createElement('p');
          p.className = 'ro-text';
          p.id = 'ro-text';
          grip.append(p);
        }
        fDate.textContent = '';
        grip.querySelector<HTMLElement>('.ro-date')!.hidden = true;
        grip.querySelector<HTMLElement>('.ro-time')!.hidden = true;
        grip.querySelector<HTMLElement>('.ro-rule')!.hidden = true;
        grip.querySelector<HTMLElement>('.ro-kmmin')!.hidden = true;
        grip.querySelector<HTMLElement>('.ro-fareprod')!.hidden = true;
        const p = grip.querySelector<HTMLElement>('.ro-text')!;
        p.hidden = false;
        p.textContent = text;
        fNote.hidden = true;
        el.dataset.kind = 'text';
        el.setAttribute('aria-label', text);
      }
      reveal(key, anchor, bounds);
    },
    hide() {
      if (!shown) return;
      shown = false;
      el.classList.remove('is-on');
      el.hidden = true;
      lastKey = '';
      lastTransform = '';
      cw = 0; ch = 0;
      el.style.transform = '';
      el.style.visibility = '';
    },
  };
}
