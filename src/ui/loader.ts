/**
 * Shared loading indicator for the intro and for uploads: a thin mono ring in the middle of the
 * viewport with a small percentage number and tiny label. Controlled by intro.ts and boot.ts.
 */
export interface BootLoader {
  el: HTMLElement;
  show(label: string, pct?: number): void;
  set(pct: number, label?: string): void;
  hide(): void;
}

const R = 34;
const C = 2 * Math.PI * R;

export function createBootLoader(root: HTMLElement): BootLoader {
  const el = document.createElement('div');
  el.id = 'boot-loader';
  el.hidden = true;
  // The visible ring/percentage is painted every frame, so it is decorative for assistive tech.
  // A separate sr-only status announces the label and only coarse 25% steps to avoid chatter.
  el.innerHTML = `<div class="bl-ring" aria-hidden="true">
      <svg viewBox="0 0 80 80">
        <circle class="bl-track" cx="40" cy="40" r="${R}"></circle>
        <circle class="bl-arc" cx="40" cy="40" r="${R}" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"></circle>
      </svg>
      <span class="bl-pct" id="bl-pct" aria-hidden="true">000</span>
    </div>
    <p class="bl-label" id="bl-label"></p>
    <p class="sr-only" id="bl-status" role="status" aria-live="polite"></p>`;
  root.append(el);
  const arc = el.querySelector<SVGCircleElement>('.bl-arc')!;
  const pctEl = el.querySelector<HTMLElement>('#bl-pct')!;
  const labelEl = el.querySelector<HTMLElement>('#bl-label')!;
  const statusEl = el.querySelector<HTMLElement>('#bl-status')!;
  let cur = -1;
  let lastStatus = '';
  const announce = (label: string, pct: number): void => {
    const bucket = Math.min(100, Math.floor(pct / 25) * 25);
    const text = `${label}${bucket > 0 ? ` ${bucket}%` : ''}`.trim();
    if (!text || text === lastStatus) return;
    lastStatus = text;
    statusEl.textContent = text;
  };
  const set = (pct: number, label?: string): void => {
    const p = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
    const r = Math.round(p);
    if (r !== cur) {
      cur = r;
      pctEl.textContent = String(r).padStart(3, '0');
      arc.style.strokeDashoffset = (C * (1 - p / 100)).toFixed(2);
    }
    if (label !== undefined && labelEl.textContent !== label) labelEl.textContent = label;
    announce(labelEl.textContent, p);
  };
  return {
    el,
    show(label, pct = 0) {
      cur = -1;
      lastStatus = '';
      el.hidden = false;
      el.classList.remove('is-out');
      // Force a frame so the fade-in transitions from hidden state.
      void el.offsetWidth;
      el.classList.add('is-on');
      set(pct, label);
    },
    set,
    hide() {
      el.classList.remove('is-on');
      el.classList.add('is-out');
      window.setTimeout(() => {
        if (!el.classList.contains('is-on')) el.hidden = true;
      }, 320);
    },
  };
}
