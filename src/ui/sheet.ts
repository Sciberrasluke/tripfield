/**
 * One-bottom-sheet system for onboarding/more/about/share. Renders copy templates from copy.ts,
 * restores scroll + focused control on refresh (LED/tilt/reduced changes), owns history-safe close.
 * Share link is computed lazily on render and recomputed at Copy click (getShare). All three
 * agent/UI state comes from handlers in actions.ts; no data parsing here.
 */
import type { AppState, SheetName } from '../app/store';
import type { TiltState } from '../render/tilt';
import { COPY, CHIP_NAMES } from './copy';
import { storyInsight } from '../data/insights';
import { TIMEFRAME_IDS, isTimeframeId, type TimeframeId } from '../data/timeframe';
import { onboardingHtml, setOnboardingTab } from './onboarding';
import { STORY_DURATIONS, type StoryDuration } from '../render/storyConfig';
import { IMAGE_RATIOS, isImageRatio, type ImageRatio } from '../render/imageConfig';

export interface SheetContext { state: AppState; reduced: boolean; tiltState: TiltState; tiltInsecure?: boolean; videoOk: boolean; hdrOk?: boolean; hdrComplete?: boolean; storyHdr?: boolean; storySec: StoryDuration; imageRatio: ImageRatio; fallbackNotice?: string }

export interface SheetHandlers {
  getContext(): SheetContext;
  onRequestClose(): void;
  onBack(): void;
  onTiltEnable(): void;
  onTiltDisable(): void;
  onTiltRecenter(): void;
  onLedToggle(): void;
  onAbout(): void;
  onShare(): void;
  onSaveImage(): void;
  onSaveVideo(): void;
  onStoryRange?(hdr: boolean): void;
  onStoryDuration?(sec: StoryDuration): void;
  onImageRatio?(ratio: ImageRatio): void;
  onTimeframe(id: TimeframeId): void;
}

export interface SheetView {
  dialog: HTMLDialogElement;
  open(name: SheetName): void;
  refresh(): void;
  setVideoStatus(text: string): void;
  setVideoBusy(on: boolean): void;
  setSharePreparing(on: boolean): void;
  setShareStatus(text: string): void;
  close(): void;
  isOpen(): boolean;
  name(): SheetName | null;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Trip-derived text (city, product, currency) must never reach innerHTML unescaped. */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ESC[ch] ?? ch);
}

function head(title: string): string {
  return `<div class="sheet-grip" data-grip aria-hidden="true"><span></span></div>
    <div class="sheet-head"><h2 id="sheet-title" tabindex="-1">${title}</h2><button type="button" class="sheet-x" data-sheet-close aria-label="${COPY.sheet.close}">×</button></div>`;
}

/** UTC month stamp for the timeframe summary: YYYY.MM. */
function utcMonth(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}.${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Live summary line: active rides against the full export, plus the active UTC month span. */
export function timeframeSummary(state: AppState): string {
  const active = state.trips ?? [];
  const total = Math.max(state.allTrips?.length ?? 0, active.length);
  if (active.length === 0 || total === 0) return COPY.timeframe.empty;
  let lo = Infinity;
  let hi = -Infinity;
  for (const trip of active) {
    if (!Number.isFinite(trip.t0)) continue;
    if (trip.t0 < lo) lo = trip.t0;
    if (trip.t0 > hi) hi = trip.t0;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return COPY.timeframe.empty;
  return COPY.timeframe.summary(active.length, total, utcMonth(lo), utcMonth(hi));
}

/** Active view label plus the story insight for the active trips; empty when there are no trips. */
export function timeframeInsight(state: AppState): string {
  const trips = state.trips ?? [];
  if (trips.length === 0) return '';
  const view = CHIP_NAMES[state.presetId] ?? '';
  const text = storyInsight(state.presetId, trips);
  if (!text) return view;
  return view ? COPY.timeframe.insight(view, text) : text;
}

function timeframeHtml(ctx: SheetContext): string {
  const current: TimeframeId = isTimeframeId(ctx.state.timeframe) ? ctx.state.timeframe : 'all';
  const summary = timeframeSummary(ctx.state);
  const insight = timeframeInsight(ctx.state);
  const fallback = (ctx.fallbackNotice ?? '').trim();
  const segments = TIMEFRAME_IDS.map((id) => {
    const on = id === current;
    return `<button type="button" class="sheet-dur${on ? ' is-on' : ''}" id="timeframe-${id}" role="radio" aria-checked="${on ? 'true' : 'false'}" tabindex="${on ? '0' : '-1'}" data-timeframe="${id}" aria-label="${COPY.timeframe.options[id]}">${COPY.timeframe.compact[id]}</button>`;
  }).join('');
  const describedBy = ['timeframe-note', 'timeframe-summary', insight ? 'timeframe-insight' : '', fallback ? 'timeframe-fallback' : ''].filter(Boolean).join(' ');
  return `<section class="sheet-section">
      <div class="sheet-tf-row">
        <span class="sheet-dur-label" id="timeframe-label">${COPY.timeframe.label}</span>
        <div class="sheet-dur-group sheet-tf-group" role="radiogroup" aria-labelledby="timeframe-label" aria-describedby="${describedBy}">${segments}</div>
      </div>
      <p class="sheet-note" id="timeframe-note">${COPY.timeframe.note}</p>
      <p class="sheet-status mono sheet-tf-summary" id="timeframe-summary" role="status" aria-live="polite">${escapeHtml(summary)}</p>
      <p class="sheet-note mono sheet-tf-insight" id="timeframe-insight"${insight ? '' : ' hidden'}>${escapeHtml(insight)}</p>
      ${fallback ? `<p class="sheet-note sheet-tf-fallback" id="timeframe-fallback" role="status">${escapeHtml(fallback)}</p>` : ''}
    </section>`;
}

export function moreHtml(ctx: SheetContext): string {
  const t = ctx.tiltState;
  const on = t === 'on' || t === 'calibrating';
  let tilt = '';
  if (ctx.reduced) {
    tilt = `<p class="sheet-note" id="tilt-status">${COPY.hints.tiltReduced}</p>
      <button type="button" class="sheet-row is-disabled" id="tilt-toggle" disabled aria-describedby="tilt-status"><span>${COPY.sheet.tilt}</span><span class="sheet-val">${COPY.more.off}</span></button>`;
  } else if (on) {
    const label = t === 'calibrating' ? COPY.more.statusCalibrating : COPY.more.statusOn;
    tilt = `<p class="sheet-note">${COPY.hints.tilt}</p>
      <p class="sheet-status mono" id="tilt-status" role="status" aria-live="polite" aria-label="${COPY.more.statusLabel}">${label}</p>
      <div class="sheet-row-group">
        <button type="button" class="sheet-row" id="tilt-recenter"><span>${COPY.sheet.recenter}</span><span class="sheet-val" aria-hidden="true">◎</span></button>
        <button type="button" class="sheet-row" id="tilt-off"><span>${COPY.sheet.tiltOff}</span><span class="sheet-val" aria-hidden="true">○</span></button>
      </div>`;
  } else if (t === 'denied' || t === 'unavailable') {
    // Insecure HTTP origins (common when testing from a phone on the LAN) cannot access motion
    // sensors in Safari at all; say that plainly instead of claiming the device lacks tilt.
    const insecure = t === 'unavailable' && ctx.tiltInsecure === true;
    // On a fine-pointer desktop tilt can never succeed; keep the row visible but inert instead of
    // offering a control that only bounces ASKING -> unavailable and drops focus to Close.
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const dead = t === 'unavailable' && !insecure && !coarse;
    const lock = insecure || dead;
    const message = insecure ? COPY.hints.tiltInsecure
      : t === 'denied' ? COPY.hints.tiltDenied : COPY.hints.tiltUnavailable;
    tilt = `<p class="sheet-note ${t === 'denied' ? 'alert' : ''}" id="tilt-status" role="status" tabindex="-1">${message}</p>
      <button type="button" class="sheet-row${lock ? ' is-disabled' : ''}" id="tilt-toggle"${lock ? ' disabled' : ''} aria-describedby="tilt-status"><span>${COPY.sheet.tilt}</span><span class="sheet-val">${COPY.more.off}</span></button>`;
  } else if (t === 'asking') {
    tilt = `<p class="sheet-note">${COPY.hints.tilt}</p>
      <p class="sheet-status mono" id="tilt-status" role="status" aria-live="polite" aria-label="${COPY.more.statusLabel}">${COPY.more.statusAsking}</p>
      <button type="button" class="sheet-row is-disabled" id="tilt-toggle" disabled aria-describedby="tilt-status"><span>${COPY.sheet.tilt}</span><span class="sheet-val">${COPY.more.askingVal}</span></button>`;
  } else {
    tilt = `<p class="sheet-note">${COPY.hints.tilt}</p>
      <button type="button" class="sheet-row" id="tilt-toggle"><span>${COPY.sheet.tilt}</span><span class="sheet-val">${COPY.more.off}</span></button>`;
  }
  const led = ctx.state.led;
  return `${head(COPY.more.title)}
    ${timeframeHtml(ctx)}
    <section class="sheet-section" aria-label="${COPY.sheet.shareExport}">
      <div class="sheet-dur-row">
        <span class="sheet-dur-label" id="image-ratio-label">${COPY.sheet.imageRatio}</span>
        <div class="sheet-dur-group" role="radiogroup" aria-labelledby="image-ratio-label">
          ${IMAGE_RATIOS.map((r) => `<button type="button" class="sheet-dur${r === ctx.imageRatio ? ' is-on' : ''}" role="radio" aria-checked="${r === ctx.imageRatio}" tabindex="${r === ctx.imageRatio ? '0' : '-1'}" data-image-ratio="${r}">${r}</button>`).join('')}
        </div>
      </div>
      <button type="button" class="sheet-row" id="save-image"><span>${COPY.sheet.saveImage}</span><span class="sheet-val" aria-hidden="true">↓</span></button>
      <div class="sheet-dur-row">
        <span class="sheet-dur-label" id="video-length-label">${COPY.sheet.videoLength}</span>
        <div class="sheet-dur-group" role="radiogroup" aria-labelledby="video-length-label">
          ${STORY_DURATIONS.map((n) => `<button type="button" class="sheet-dur${n === ctx.storySec ? ' is-on' : ''}" role="radio" aria-checked="${n === ctx.storySec}" tabindex="${n === ctx.storySec ? '0' : '-1'}" data-story-sec="${n}">${n}s</button>`).join('')}
        </div>
      </div>
      <button type="button" class="sheet-row${ctx.videoOk ? '' : ' is-disabled'}" id="share-app"${ctx.videoOk ? '' : ' disabled aria-describedby="video-status"'}><span>${COPY.sheet.share}</span><span class="sheet-val" aria-hidden="true">${COPY.sheet.shareMeta}</span></button>
      <p class="sheet-note" id="share-status" role="status" aria-live="polite" hidden></p>
      <div class="sheet-dur-row">
        <span class="sheet-dur-label" id="story-range-label">${COPY.sheet.dynamicRange}</span>
        <div class="sheet-dur-group" role="radiogroup" aria-labelledby="story-range-label">
          <button type="button" class="sheet-dur${ctx.hdrOk && ctx.storyHdr ? '' : ' is-on'}" role="radio" aria-checked="${ctx.hdrOk && ctx.storyHdr ? 'false' : 'true'}" tabindex="${ctx.hdrOk && ctx.storyHdr ? '-1' : '0'}" data-story-range="sdr">${COPY.sheet.rangeSdr}</button>
          <button type="button" class="sheet-dur${ctx.hdrOk && ctx.storyHdr ? ' is-on' : ''}" role="radio" aria-checked="${ctx.hdrOk && ctx.storyHdr ? 'true' : 'false'}" tabindex="${ctx.hdrOk && ctx.storyHdr ? '0' : '-1'}" data-story-range="hdr10"${ctx.hdrOk ? '' : ' disabled aria-disabled="true"'} title="${ctx.hdrOk ? '' : COPY.sheet.hdrUnavailable}">${COPY.sheet.rangeHdr}</button>
        </div>
      </div>
      ${ctx.videoOk && ctx.hdrComplete && !ctx.hdrOk ? `<p class="sheet-note mono" id="hdr-note">${COPY.sheet.hdrUnavailable}</p>` : ''}
      <button type="button" class="sheet-row${ctx.videoOk ? '' : ' is-disabled'}" id="save-video"${ctx.videoOk ? '' : ' disabled aria-describedby="video-status"'}><span>${COPY.sheet.saveVideo}</span><span class="sheet-val" aria-hidden="true">${COPY.sheet.videoMeta(ctx.storySec)}</span></button>
      <p class="sheet-note mono" id="video-status" role="status" aria-live="polite"${ctx.videoOk ? ' hidden' : ''}>${ctx.videoOk ? '' : COPY.sheet.videoUnsupported}</p>
    </section>
    <section class="sheet-section" aria-label="${COPY.sheet.tilt}">${tilt}</section>
    <section class="sheet-section">
      <button type="button" class="sheet-row" id="led-toggle" aria-pressed="${led ? 'true' : 'false'}">
        <span>${COPY.sheet.led}</span><span class="sheet-val">${led ? COPY.more.on : COPY.more.off}</span>
      </button>
    </section>
    <section class="sheet-section">
      <button type="button" class="sheet-row" id="about-open"><span>${COPY.sheet.about}</span><span class="sheet-val" aria-hidden="true">→</span></button>
    </section>
    <section class="sheet-section" aria-label="${COPY.links.elsewhere}">
      <div class="sheet-links">
        <a class="sheet-link" id="instagram-link" href="${COPY.links.instagram.url}" target="_blank" rel="noopener noreferrer"><span class="sheet-link-label">${COPY.links.instagram.label} <span aria-hidden="true">${COPY.links.open}</span></span><span class="sheet-link-meta">${COPY.links.instagram.meta}</span></a>
        <a class="sheet-link" id="github-link" href="${COPY.links.github.url}" target="_blank" rel="noopener noreferrer"><span class="sheet-link-label">${COPY.links.github.label} <span aria-hidden="true">${COPY.links.open}</span></span><span class="sheet-link-meta">${COPY.links.github.meta}</span></a>
      </div>
    </section>
    <p class="sheet-foot">${COPY.more.localOnly}</p>`;
}

function aboutHtml(): string {
  const ps = COPY.about.paragraphs.map((p) => `<p>${p}</p>`).join('');
  return `${head(COPY.about.title)}
    <div class="sheet-body">${ps}</div>
    <div class="sheet-actions"><button type="button" class="btn" id="sheet-back" data-sheet-back>${COPY.sheet.back}</button></div>`;
}

function htmlFor(name: SheetName, ctx: SheetContext): string {
  switch (name) {
    case 'onboarding': return onboardingHtml();
    case 'more': return moreHtml(ctx);
    case 'about': return aboutHtml();
  }
}

/** 4.7: one-bottom-sheet system for onboarding, More, About and (M5) Share. */
export function createSheet(app: HTMLElement, h: SheetHandlers): SheetView {
  const dialog = document.createElement('dialog');
  dialog.id = 'sheet';
  dialog.setAttribute('aria-labelledby', 'sheet-title');
  dialog.innerHTML = `<div class="sheet-plate" data-plate></div><div id="sheet-announcer" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>`;
  app.append(dialog);
  const plate = dialog.querySelector<HTMLElement>('[data-plate]')!;
  let current: SheetName | null = null;
  let backdropDown = false;
  const syncScrollCue = (): void => {
    const scrollable = plate.scrollHeight > plate.clientHeight + 1;
    const atEnd = plate.scrollTop + plate.clientHeight >= plate.scrollHeight - 2;
    plate.classList.toggle('is-scrollable', scrollable && !atEnd);
  };
  plate.addEventListener('scroll', syncScrollCue, { passive: true });

  let lastVideoStatus = '';
  let lastAnnounced = '';
  let videoBusy = false;
  let videoOkNow = true;
  let hdrOkNow = false;
  const paintVideoStatus = (): void => {
    const el = plate.querySelector('#video-status');
    if (el) {
      // Keep the unsupported-capability reason visible when no live progress status is set.
      const text = lastVideoStatus || (videoOkNow ? '' : COPY.sheet.videoUnsupported);
      el.textContent = text;
      if (text) el.removeAttribute('hidden'); else el.setAttribute('hidden', '');
    }
    for (const row of plate.querySelectorAll<HTMLButtonElement>('#save-video')) {
      row.classList.toggle('is-busy', videoBusy);
      row.setAttribute('aria-busy', videoBusy ? 'true' : 'false');
      if (videoBusy || !videoOkNow) row.setAttribute('disabled', '');
      else row.removeAttribute('disabled');
    }
    // Only video controls are gated on video capability; still-image ratios stay usable.
    for (const btn of plate.querySelectorAll<HTMLButtonElement>('.sheet-dur[data-story-sec], .sheet-dur[data-story-range]')) {
      const isHdr = btn.dataset.storyRange === 'hdr10';
      if (videoBusy || !videoOkNow || (isHdr && !hdrOkNow)) btn.setAttribute('disabled', '');
      else btn.removeAttribute('disabled');
    }
    const shareRow = plate.querySelector<HTMLButtonElement>('#share-app');
    if (shareRow) {
      if (videoBusy || !videoOkNow) shareRow.setAttribute('disabled', '');
      else shareRow.removeAttribute('disabled');
    }
    for (const btn of plate.querySelectorAll<HTMLButtonElement>('[data-timeframe]')) {
      if (videoBusy) btn.setAttribute('disabled', '');
      else btn.removeAttribute('disabled');
    }
  };

  const render = (name: SheetName, keepScroll: boolean): void => {
    const ctx = h.getContext();
    videoOkNow = ctx.videoOk;
    hdrOkNow = ctx.hdrOk === true;
    // Re-rendering replaces the plate DOM (LED / tilt / reduced-motion refresh): keep the sheet's
    // scroll position and restore keyboard focus to the same control instead of dropping to body.
    const prevScroll = keepScroll ? plate.scrollTop : 0;
    const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const hadFocus = !!active && plate.contains(active);
    const focusId = hadFocus && active.id ? active.id : '';
    plate.innerHTML = htmlFor(name, ctx);
    plate.style.transform = '';
    plate.style.transition = '';
    plate.scrollTop = prevScroll;
    paintVideoStatus();
    syncScrollCue();
    const announcer = dialog.querySelector<HTMLElement>('#sheet-announcer');
    if (announcer) {
      const summary = name === 'more' ? plate.querySelector('#timeframe-summary')?.textContent ?? '' : '';
      const insight = name === 'more' ? plate.querySelector('#timeframe-insight')?.textContent ?? '' : '';
      const fallback = name === 'more' ? plate.querySelector('#timeframe-fallback')?.textContent ?? '' : '';
      const announce = [summary, insight, fallback].filter(Boolean).join('. ');
      if (announce && announce !== lastAnnounced) {
        lastAnnounced = announce;
        announcer.textContent = announce;
      } else if (!announce) {
        lastAnnounced = '';
        announcer.textContent = '';
      }
    }
    if (hadFocus) {
      const again = focusId ? plate.querySelector<HTMLElement>(`[id="${focusId}"]`) : null;
      if (again && !(again as HTMLButtonElement).disabled) again.focus({ preventScroll: true });
      else {
        const status = focusId === 'tilt-toggle' ? plate.querySelector<HTMLElement>('#tilt-status[tabindex]') : null;
        (status ?? plate.querySelector<HTMLElement>('[data-sheet-close]'))?.focus({ preventScroll: true });
      }
    }
  };

  // Remember where the press started: pointer capture on the grip retargets the follow-up
  // click to the dialog, which must not be mistaken for a backdrop click.
  dialog.addEventListener('pointerdown', (e) => {
    backdropDown = e.target === dialog;
  }, true);

  dialog.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target === dialog) {
      if (backdropDown) { backdropDown = false; h.onRequestClose(); }
      return;
    }
    if (!target) return;
    if (target.closest('[data-sheet-close]')) { h.onRequestClose(); return; }
    if (target.closest('[data-sheet-back]')) { h.onBack(); return; }
    const exportTab = target.closest<HTMLButtonElement>('[data-export-tab]');
    if (exportTab) {
      setOnboardingTab(plate, exportTab.dataset.exportTab === 'bolt' ? 'bolt' : 'uber');
      return;
    }
    if (target.closest('#tilt-toggle')) { h.onTiltEnable(); return; }
    if (target.closest('#tilt-off')) { h.onTiltDisable(); return; }
    if (target.closest('#tilt-recenter')) { h.onTiltRecenter(); return; }
    if (target.closest('#led-toggle')) { h.onLedToggle(); return; }
    if (target.closest('#about-open')) { openers.about = 'about-open'; h.onAbout(); return; }
    if (target.closest('#share-app')) { h.onShare(); return; }
    if (target.closest('#save-image')) { h.onSaveImage(); return; }
    const timeframeBtn = target.closest<HTMLButtonElement>('[data-timeframe]');
    if (timeframeBtn) {
      if (timeframeBtn.disabled) return;
      const id = timeframeBtn.dataset.timeframe;
      if (!isTimeframeId(id)) return;
      // The controller refreshes the sheet from state after dispatching (or rejects while an
      // export is busy), so the controls never paint a selection the store did not accept.
      h.onTimeframe(id);
      return;
    }
    const ratioBtn = target.closest<HTMLButtonElement>('[data-image-ratio]');
    if (ratioBtn) {
      const ratio = ratioBtn.dataset.imageRatio;
      if (!isImageRatio(ratio)) return;
      h.onImageRatio?.(ratio);
      for (const btn of plate.querySelectorAll<HTMLButtonElement>('[data-image-ratio]')) {
        const on = btn.dataset.imageRatio === ratio;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
        btn.tabIndex = on ? 0 : -1;
      }
      return;
    }
    const durBtn = target.closest<HTMLButtonElement>('[data-story-sec]');
    if (durBtn) {
      if (videoBusy) return;
      const sec = Number(durBtn.dataset.storySec);
      if (sec !== 10 && sec !== 15 && sec !== 20) return;
      h.onStoryDuration?.(sec);
      for (const btn of plate.querySelectorAll<HTMLButtonElement>('[data-story-sec]')) {
        const on = Number(btn.dataset.storySec) === sec;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
        btn.tabIndex = on ? 0 : -1;
      }
      const meta = plate.querySelector<HTMLElement>('#save-video .sheet-val');
      if (meta) meta.textContent = COPY.sheet.videoMeta(sec);
      return;
    }
    const rangeBtn = target.closest<HTMLButtonElement>('[data-story-range]');
    if (rangeBtn) {
      if (videoBusy || rangeBtn.disabled) return;
      const hdr = rangeBtn.dataset.storyRange === 'hdr10';
      h.onStoryRange?.(hdr);
      for (const btn of plate.querySelectorAll<HTMLButtonElement>('[data-story-range]')) {
        const on = (btn.dataset.storyRange === 'hdr10') === hdr;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
        btn.tabIndex = on ? 0 : -1;
      }
      return;
    }
    if (target.closest('#save-video')) { h.onSaveVideo(); return; }
  });

  // WAI-ARIA radio pattern: only the selected option is tabbable and arrows/Home/End move+select.
  dialog.addEventListener('keydown', (e) => {
    const tab = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-export-tab]');
    if (tab && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
      const tabs = Array.from(plate.querySelectorAll<HTMLButtonElement>('[data-export-tab]'));
      let next = tabs.indexOf(tab);
      if (e.key === 'ArrowRight') next = (next + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (next - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else next = tabs.length - 1;
      e.preventDefault();
      const target = tabs[next];
      if (target) { setOnboardingTab(plate, target.dataset.exportTab === 'bolt' ? 'bolt' : 'uber'); target.focus(); }
      return;
    }
    const radio = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[role="radio"]');
    if (!radio) return;
    const group = radio.closest('[role="radiogroup"]');
    if (!group) return;
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const items = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]')).filter((b) => !b.disabled);
    const idx = items.indexOf(radio);
    if (idx < 0) return;
    let next = idx;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else next = items.length - 1;
    e.preventDefault();
    const target = items[next];
    if (!target) return;
    target.focus();
    target.click();
  });

  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    h.onRequestClose();
  });

  // Drag-to-dismiss from the grip; transform only, spring back with --snap.
  let dragId = -1;
  let startY = 0;
  let dy = 0;
  let dragging = false;
  dialog.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target || !target.closest('[data-grip]') || e.button !== 0) return;
    dragId = e.pointerId;
    startY = e.clientY;
    dy = 0;
    dragging = true;
    plate.style.transition = 'none';
    try { dialog.setPointerCapture(e.pointerId); } catch { /* best effort */ }
    e.preventDefault();
  });
  dialog.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== dragId) return;
    dy = Math.max(0, e.clientY - startY);
    plate.style.transform = `translate3d(0, ${dy}px, 0)`;
  });
  const endDrag = (e: PointerEvent, allowDismiss: boolean): void => {
    if (!dragging || e.pointerId !== dragId) return;
    dragging = false;
    dragId = -1;
    try { dialog.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    if (allowDismiss && dy > 90) {
      // Keep the plate where it was dragged while history.back() closes the dialog.
      h.onRequestClose();
    } else {
      plate.style.transition = 'transform 260ms cubic-bezier(.2,.9,.3,1.12)';
      plate.style.transform = '';
      window.setTimeout(() => { if (!dragging) plate.style.transition = ''; }, 280);
    }
  };
  dialog.addEventListener('pointerup', (e) => endDrag(e, true));
  dialog.addEventListener('pointercancel', (e) => endDrag(e, false));

  const openers: Partial<Record<SheetName, string>> = {};
  const plateActiveId = (): string => {
    const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const id = active && plate.contains(active) && active.id ? active.id : '';
    return /^[A-Za-z][\w-]*$/.test(id) ? id : '';
  };
  const focusInitial = (backToId: string): void => {
    // Returning from About to More lands on the control that opened About; otherwise focus the
    // sheet title (tabindex=-1) so screen readers hear the heading and the plate never scrolls.
    const back = backToId ? plate.querySelector<HTMLElement>(`[id="${backToId}"]`) : null;
    const target = back && !(back as HTMLButtonElement).disabled
      ? back
      : plate.querySelector<HTMLElement>('#sheet-title');
    target?.focus({ preventScroll: true });
  };

  const view: SheetView = {
    dialog,
    open(name) {
      const wasOpen = dialog.open;
      const prevName = current;
      const activeId = wasOpen ? plateActiveId() : '';
      // Remember which control opened a sheet so Back can return focus to it.
      if (wasOpen && prevName && prevName !== name && activeId) openers[name] = activeId;
      const backToId = wasOpen && prevName && prevName !== name ? openers[prevName] ?? '' : '';
      current = name;
      // Reopening (or moving More -> About) starts at the top; refresh() keeps scroll.
      render(name, false);
      if (!wasOpen) {
        dialog.showModal();
        app.classList.add('has-sheet');
      }
      // The reset above is a no-op while the dialog is display:none, so apply it after showModal
      // and before the scroll cue is measured.
      plate.scrollTop = 0;
      syncScrollCue();
      focusInitial(backToId);
    },
    refresh() {
      if (current && dialog.open) render(current, true);
    },
    setVideoStatus(text: string) {
      lastVideoStatus = text;
      paintVideoStatus();
    },
    setVideoBusy(on: boolean) {
      videoBusy = on;
      paintVideoStatus();
    },
    setSharePreparing(on: boolean) {
      const row = plate.querySelector<HTMLButtonElement>('#share-app');
      if (!row) return;
      if (on) { row.setAttribute('disabled', ''); row.setAttribute('aria-busy', 'true'); }
      else { row.removeAttribute('disabled'); row.removeAttribute('aria-busy'); }
      const val = row.querySelector<HTMLElement>('.sheet-val');
      if (val) val.textContent = on ? COPY.sheet.sharePreparing : COPY.sheet.shareMeta;
    },
    setShareStatus(text: string) {
      const el = plate.querySelector<HTMLElement>('#share-status');
      if (!el) return;
      el.textContent = text;
      if (text) el.removeAttribute('hidden'); else el.setAttribute('hidden', '');
    },
    close() {
      current = null;
      lastVideoStatus = '';
      lastAnnounced = '';
      const announcer = dialog.querySelector<HTMLElement>('#sheet-announcer');
      if (announcer) announcer.textContent = '';
      for (const key of Object.keys(openers) as SheetName[]) delete openers[key];
      dragging = false;
      plate.style.transition = '';
      plate.style.transform = '';
      plate.classList.remove('is-scrollable');
      app.classList.remove('has-sheet');
      if (dialog.open) dialog.close();
    },
    isOpen: () => dialog.open,
    name: () => current,
  };
  return view;
}
