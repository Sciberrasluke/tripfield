/**
 * Piece controls. The footer rail (legend, two mode chips — Art and FIELD LOG — live line, hide-interface and
 * More) stays hidden by default so the artwork owns the screen. A small top-right dock holds
 * the two always-available controls: Sound and the interface/menu toggle. The sound toggle and
 * the rail both live here; actions.ts owns state, navigation and rendering.
 */
import type { AppState } from '../app/store';
import type { Availability } from '../data/summary';
import { PRESETS } from '../render/presetCatalog';
import type { PresetId } from '../render/types';
import { COPY } from './copy';

export interface RailHandlers {
  onPreset(id: PresetId): void;
  onSound(): void;
  onMore(): void;
  /** Toggle the full interface open or closed (dock button). */
  onUiToggle(): void;
  /** Enter or exit real browser fullscreen (rail fullscreen button). */
  onFullscreen(): void;
  /** Called whenever the rail's reserved space changes (show, resize, legend wrap). */
  onLayout?(): void;
}

export interface RailOpts {
  /** Live movement label, e.g. "MVT 02 · REVERSE · ORBIT"; null under reduced motion. */
  live: string | null;
  available: Availability;
  reduced: boolean;
  /** Current art-type legend (falls back to the preset's own legend). */
  legend?: string | null;
}

export interface RailView {
  root: HTMLElement;
  dock: HTMLElement;
  legend: HTMLElement;
  show(): void;
  hide(): void;
  setUiOpen(on: boolean): void;
  setFullscreen(on: boolean): void;
  showHint(text: string): void;
  update(s: AppState, opts: RailOpts): void;
}

/** Footer rail + floating dock: legend, two mode chips (Art / FIELD LOG), live line, hide UI, sound, interface toggle. */
export function createRail(app: HTMLElement, h: RailHandlers): RailView {
  const root = document.createElement('footer');
  root.id = 'rail';
  root.hidden = true;
  root.setAttribute('aria-label', COPY.aria.controls);
  const chipsHtml = COPY.chips.map((c) =>
    `<button type="button" class="chip" data-preset="${c.id}" aria-pressed="false">${c.label}</button>`).join('');
  root.innerHTML = `<p id="legend" class="legend rail-reveal"></p>
    <div id="chips" class="chips rail-reveal" role="group" aria-label="${COPY.aria.views}">${chipsHtml}</div>
    <div class="rail-controls rail-reveal">
      <p id="cycle" class="cycle" aria-hidden="true"><i class="cycle-dot"></i><span id="cycle-label">${COPY.controls.liveStill}</span></p>
      <button id="fullscreen" type="button" class="icon-btn fullscreen-btn" aria-label="${COPY.controls.fullscreenEnter}" aria-pressed="false"><span class="frame-ico" aria-hidden="true"></span></button>
      <button id="more" type="button" class="icon-btn more-btn" aria-label="${COPY.controls.moreAria}" aria-haspopup="dialog">···</button>
    </div>
    <p id="hint" class="hint" hidden></p>`;
  app.append(root);

  const dock = document.createElement('div');
  dock.id = 'art-dock';
  dock.hidden = true;
  dock.innerHTML = `<p id="sound-hint" class="sound-hint" hidden>${COPY.hints.headphones}</p>
    <p id="sound-note" class="dock-note" hidden>${COPY.audio.reduced}</p>
    <button id="sound" type="button" class="dock-btn sound-btn" aria-pressed="false" aria-label="${COPY.controls.soundAria}">
      <span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>
      <span id="sound-label" class="sound-label">${COPY.controls.soundOff}</span>
    </button>
    <button id="ui-toggle" type="button" class="dock-btn" aria-label="${COPY.controls.uiShow}" aria-pressed="false" aria-controls="rail strip"><span class="ui-ico" aria-hidden="true"></span></button>`;
  app.append(dock);

  const legend = root.querySelector<HTMLElement>('#legend')!;
  const chips = [...root.querySelectorAll<HTMLButtonElement>('.chip')];
  const cycle = root.querySelector<HTMLElement>('#cycle')!;
  const cycleLabel = root.querySelector<HTMLElement>('#cycle-label')!;
  const sound = dock.querySelector<HTMLButtonElement>('#sound')!;
  const soundLabel = dock.querySelector<HTMLElement>('#sound-label')!;
  const soundNote = dock.querySelector<HTMLElement>('#sound-note')!;
  const uiToggle = dock.querySelector<HTMLButtonElement>('#ui-toggle')!;
  const fullscreenBtn = root.querySelector<HTMLButtonElement>('#fullscreen')!;
  const more = root.querySelector<HTMLButtonElement>('#more')!;
  const hint = dock.querySelector<HTMLElement>('#sound-hint')!;
  const gestureHint = root.querySelector<HTMLElement>('#hint')!;

  let hintShown = false;
  let gestureHintTimer = 0;
  let gestureHintHide = 0;
  let sig = '';
  let uiOpen = false;
  const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const setRailSpace = (): void => {
    if (root.hidden) return;
    const r = root.getBoundingClientRect();
    const space = Math.max(0, window.innerHeight - r.top);
    app.style.setProperty('--rail-space', `${Math.round(space)}px`);
    h.onLayout?.();
  };
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => { setRailSpace(); });
    ro.observe(root);
    ro.observe(legend);
  }
  window.addEventListener('resize', () => { setRailSpace(); });

  for (const chip of chips) {
    chip.addEventListener('click', () => {
      const id = chip.dataset.preset as PresetId;
      if (!chip.disabled) h.onPreset(id);
    });
  }
  sound.addEventListener('click', () => {
    h.onSound();
    if (!hintShown) {
      hintShown = true;
      hint.hidden = false;
      requestAnimationFrame(() => hint.classList.add('is-on'));
      gestureHintTimer = 0;
      window.setTimeout(() => {
        hint.classList.remove('is-on');
        window.setTimeout(() => { hint.hidden = true; }, 200);
      }, 4200);
    }
  });
  more.addEventListener('click', () => h.onMore());
  fullscreenBtn.addEventListener('click', () => h.onFullscreen());
  uiToggle.addEventListener('click', () => h.onUiToggle());

  const syncUiButton = (): void => {
    uiToggle.setAttribute('aria-pressed', uiOpen ? 'true' : 'false');
    uiToggle.setAttribute('aria-label', uiOpen ? COPY.controls.uiHide : COPY.controls.uiShow);
  };
  syncUiButton();

  return {
    root, dock, legend,
    show() {
      if (root.hidden) {
        root.hidden = false;
        setRailSpace();
        requestAnimationFrame(() => { setRailSpace(); root.classList.add('is-up'); });
      }
      dock.hidden = false;
    },
    hide() {
      root.hidden = true;
      root.classList.remove('is-up');
      dock.hidden = true;
    },
    setUiOpen(on: boolean) {
      uiOpen = on;
      if (!on && root.contains(document.activeElement)) {
        // Do not let a focused control become inert and drop focus to <body>.
        uiToggle.focus({ preventScroll: true });
      }
      root.inert = !on;
      if (on) root.removeAttribute('aria-hidden');
      else root.setAttribute('aria-hidden', 'true');
      syncUiButton();
    },
    setFullscreen(on: boolean) {
      fullscreenBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      fullscreenBtn.setAttribute('aria-label', on ? COPY.controls.fullscreenExit : COPY.controls.fullscreenEnter);
    },
    showHint(text) {
      if (!text) return;
      if (gestureHintTimer) { window.clearTimeout(gestureHintTimer); gestureHintTimer = 0; }
      if (gestureHintHide) { window.clearTimeout(gestureHintHide); gestureHintHide = 0; }
      gestureHint.textContent = text;
      gestureHint.hidden = false;
      gestureHint.classList.remove('is-on');
      requestAnimationFrame(() => gestureHint.classList.add('is-on'));
      gestureHintTimer = window.setTimeout(() => {
        gestureHintTimer = 0;
        gestureHint.classList.remove('is-on');
        gestureHintHide = window.setTimeout(() => { gestureHintHide = 0; gestureHint.hidden = true; }, 200);
      }, 5200);
    },
    update(s, opts) {
      const availSig = (['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as const).map((id) => (opts.available[id] ? 1 : 0)).join('');
      const live = opts.reduced ? COPY.controls.liveStill : (opts.live ?? COPY.controls.liveStill);
      const legendText = opts.legend || PRESETS[s.presetId].legend;
      const nextSig = `${s.presetId}|${legendText}|${live}|${s.sound ? 1 : 0}|${opts.reduced ? 1 : 0}|${availSig}`;
      if (nextSig === sig) return;
      const presetChanged = !sig.startsWith(`${s.presetId}|`);
      const prevSig = sig;
      sig = nextSig;
      const legendChanged = legendText !== legend.dataset.text;

      if (legendChanged) {
        legend.dataset.text = legendText;
        // Keep each middot attached to the phrase it follows so wraps never start a line with '·'.
        legend.textContent = legendText.replace(/ · /g, '\u00A0· ');
        if (prevSig !== '' && typeof legend.animate === 'function' && !reduced()) {
          legend.animate([{ opacity: 0.25, transform: 'translate3d(0, 3px, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
            { duration: 260, easing: 'cubic-bezier(.16,1,.3,1)' });
        }
      }
      if (presetChanged) {
        for (const chip of chips) {
          const active = chip.dataset.preset === 'receipt' ? s.presetId === 'receipt' : s.presetId !== 'receipt';
          chip.classList.toggle('is-active', active);
          chip.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
      }
      for (const chip of chips) {
        const id = chip.dataset.preset as PresetId;
        const artAvail = opts.available.roads || opts.available.city || opts.available.compass || opts.available.clock || opts.available.odo;
        const off = id === 'roads' ? !artAvail : !opts.available[id];
        if (chip.disabled !== off) chip.disabled = off;
        if (off) {
          chip.title = COPY.unavailable[id];
          chip.setAttribute('aria-label', `${chip.textContent.replace(/\s+/g, ' ').trim()}: ${COPY.unavailable[id]}`);
        } else {
          chip.removeAttribute('title');
          chip.removeAttribute('aria-label');
        }
      }

      cycle.classList.toggle('is-live', !opts.reduced);
      if (cycleLabel.textContent !== live) cycleLabel.textContent = live;

      // Reduced motion keeps the artwork still, so sound (which drives the veil/scan/art) is
      // unavailable and must not present an enabled control that silently does nothing.
      if (sound.disabled !== opts.reduced) sound.disabled = opts.reduced;
      // A disabled button's title is unreachable, so show the reduced-motion reason beside the dock.
      if (soundNote.hidden !== !opts.reduced) soundNote.hidden = !opts.reduced;
      const soundOn = s.sound && !opts.reduced;
      if (opts.reduced) {
        sound.title = COPY.audio.reduced;
        sound.setAttribute('aria-label', COPY.audio.reduced);
      } else {
        sound.removeAttribute('title');
        sound.setAttribute('aria-label', COPY.controls.soundAria);
      }
      sound.classList.toggle('is-on', soundOn);
      sound.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
      soundLabel.textContent = soundOn ? COPY.controls.soundOn : COPY.controls.soundOff;
    },
  };
}
