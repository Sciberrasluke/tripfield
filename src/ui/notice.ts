import type { Trip } from '../data/types';
import { summarise } from '../data/summary';
import { COPY } from './copy';

/**
 * Build the human notice for an uploaded export. Returns null when the data is
 * complete enough that nothing needs explaining. Pure; unit-tested.
 */
export function datasetNotice(trips: readonly Trip[], rejectedRows = 0, assumedMiles = false, distanceEstimated = false, scope = 'this export'): string | null {
  const s = summarise(trips, rejectedRows);
  const parts: string[] = [];
  if (s.rejectedRows > 0) parts.push(COPY.notices.skippedRows(s.rejectedRows));
  if (s.trips > 0 && s.cancelled === s.trips) parts.push(COPY.notices.allCancelled(s.trips));
  if (s.trips > 0 && s.trips < 3) parts.push(COPY.notices.fewTrips(s.trips, scope));
  if (s.trips > 0 && s.anyPickup === 0) parts.push(COPY.notices.noPickup);
  else if (s.trips > 0 && s.spatial === 0) parts.push(COPY.notices.noRoutes);
  if (s.trips > 0 && s.km === 0) parts.push(COPY.notices.noDistance);
  else if (s.trips > 0 && s.kmPositive === 0) parts.push(COPY.notices.zeroDistance);
  if (s.trips > 0 && s.fare === 0) parts.push(COPY.notices.noFare(scope));
  if (s.trips > 0 && s.dropoff === 0) parts.push(COPY.notices.noDropoff(scope));
  const partial: string[] = [];
  if (s.dropoff > 0 && s.dropoff < s.trips) partial.push(COPY.notices.withoutDropoff(s.trips - s.dropoff));
  if (s.km > 0 && s.km < s.trips) partial.push(COPY.notices.withoutDistance(s.trips - s.km));
  if (s.spatial > 0 && s.spatial < s.trips) partial.push(COPY.notices.withoutRoute(s.trips - s.spatial));
  if (s.fare > 0 && s.fare < s.trips) partial.push(COPY.notices.withoutFare(s.trips - s.fare));
  if (partial.length > 0) parts.push(COPY.notices.partial(s.trips, partial));
  if (s.services.length > 1) {
    if (s.services.length <= 4) {
      parts.push(COPY.notices.services(s.services.length, s.services.join(', ')));
    } else {
      // Long tail (>4): keep the notice compact; the readout still names each ride's service.
      parts.push(COPY.notices.manyServices(s.services.length));
    }
  }
  if (s.currencies > 1) parts.push(COPY.notices.multiCurrency(s.currencies));
  if (assumedMiles) parts.push(COPY.notices.assumedMiles);
  if (distanceEstimated) parts.push(COPY.notices.estimatedDistance);
  return parts.length > 0 ? `${parts.join(' · ')}.` : null;
}

export interface NoticeView {
  el: HTMLElement;
  /** Show a notice; when countdownSec is given the notice shows a countdown and clears itself. */
  show(text: string | null, countdownSec?: number): void;
  hide(): void;
  text(): string;
}

/** Dismissible notice just under the status strip; lives inside #piece, never in exports. */
export function createNotice(parent: HTMLElement, onDismiss?: (auto: boolean) => void): NoticeView {
  const el = document.createElement('aside');
  el.id = 'notice';
  el.hidden = true;
  el.innerHTML = `<p id="notice-text" role="status" aria-live="polite"></p><span id="notice-timer" aria-hidden="true"></span><button id="notice-close" type="button" aria-label="${COPY.notices.dismiss}">×</button>`;
  parent.append(el);
  const textEl = el.querySelector<HTMLElement>('#notice-text')!;
  const timerEl = el.querySelector<HTMLElement>('#notice-timer')!;
  const close = el.querySelector<HTMLButtonElement>('#notice-close')!;
  let current = '';
  let tickId: ReturnType<typeof setInterval> | null = null;
  const stopTimer = (): void => {
    if (tickId !== null) { clearInterval(tickId); tickId = null; }
    timerEl.hidden = true;
    timerEl.textContent = '';
  };
  const clearSelf = (auto: boolean): void => {
    stopTimer();
    el.hidden = true;
    textEl.textContent = '';
    current = '';
    onDismiss?.(auto);
  };
  close.addEventListener('click', () => clearSelf(false));
  return {
    el,
    show(text, countdownSec) {
      const next = text ?? '';
      // Re-showing the same notice must not restart its countdown (HUD toggle, LED refresh, etc.).
      if (next && next === current && !el.hidden) return;
      stopTimer();
      current = next;
      if (!current) { el.hidden = true; textEl.textContent = ''; return; }
      // Unhide before writing so live-region announcements see newly added content.
      el.hidden = false;
      textEl.textContent = current;
      const sec = Number.isFinite(countdownSec) ? Math.max(0, countdownSec as number) : 0;
      if (sec > 0) {
        const deadline = Date.now() + sec * 1000;
        const paint = (): void => {
          const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
          timerEl.textContent = `${left}s`;
          if (left <= 0) clearSelf(true);
        };
        timerEl.hidden = false;
        paint();
        tickId = setInterval(() => {
          if (Date.now() >= deadline) { clearSelf(true); return; }
          paint();
        }, 200);
      }
    },
    hide() {
      stopTimer();
      el.hidden = true;
    },
    text: () => current,
  };
}
