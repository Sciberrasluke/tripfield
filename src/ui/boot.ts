import type { ErrorKind } from '../app/store';
import { COPY } from './copy';
import { createBootField, type BootField } from './bootField';
import { createBootLoader, type BootLoader } from './loader';
import { createIntro, type IntroView } from './intro';

export interface BootHandlers {
  onChoose(): void;
  onRandom?: () => void;
  onHowto?: () => void;
  onFile(file: File): void;
}

export interface BootView {
  root: HTMLElement;
  input: HTMLInputElement;
  strip: HTMLElement;
  stripLeft: HTMLElement;
  date: HTMLElement;
  stripRight: HTMLElement;
  setError(kind: ErrorKind | null): void;
  setBusy(on: boolean): void;
  /** Change the activity label shown by the loading ring (export parsing vs sample generation). */
  setBusyLabel(label: string): void;
  /** Animate the upload loading ring to 100% before committing the piece. */
  finishUpload(): Promise<void>;
  setDisabled(on: boolean): void;
  setStripState(kind: 'boot' | 'piece', left: string, dateMs: number, rangeMinMs?: number, rangeMaxMs?: number): void;
  /** Run the page-load intro film; skipped under reduced motion / ?intro=off. */
  startIntro(): void;
  /** Abort the intro instantly and reveal the landing content (e.g. early file pick). */
  cancelIntro(): void;
  isIntroActive(): boolean;
  hide(): void;
  show(): void;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');
function utcDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}.${pad2(d.getUTCMonth() + 1)}.${pad2(d.getUTCDate())}`;
}

function introDisabledByUrl(): boolean {
  try {
    const q = new URLSearchParams(window.location.search);
    return q.get('intro') === 'off' || q.get('intro') === '0';
  } catch { return false; }
}

/** 4.4: persistent status strip + #boot overlay (digital noise field, intro film, landing copy, loader). */
export function createBoot(app: HTMLElement, h: BootHandlers): BootView {
  const strip = document.createElement('header');
  strip.id = 'strip';
  strip.setAttribute('aria-label', COPY.aria.status);
  strip.innerHTML = `<span id="stripLeft" class="strip-slot strip-left"><span id="stripPrefix" class="strip-prefix"></span><span id="stripView"></span></span>
    <span id="stripRange" class="strip-slot strip-mid"></span>
    <span id="stripDate" class="strip-slot strip-right"><span id="date" class="date-odo" aria-live="off"></span></span>`;

  const root = document.createElement('main');
  root.id = 'boot';
  root.setAttribute('aria-label', COPY.app.name);
  const legalHtml = COPY.boot.legal.map((line) => `<p>${line}</p>`).join('')
    + `<p class="boot-links"><a href="/privacy">Privacy and legal</a><a href="${COPY.links.instagram.url}" target="_blank" rel="noopener noreferrer">${COPY.links.instagram.label}</a><a href="${COPY.links.github.url}" target="_blank" rel="noopener noreferrer">${COPY.links.github.label}</a></p>`;
  root.innerHTML = `<canvas id="boot-field" aria-hidden="true"></canvas>
    <div class="boot-inner">
      <div class="boot-final">
        <h1 class="sr-only">${COPY.app.name}</h1>
        <div class="boot-actions">
          <p id="error" class="boot-error" role="status" aria-live="polite" tabindex="-1" hidden></p>
          <input id="file-input" type="file" accept=".zip,.csv,.txt,application/zip,text/csv" hidden aria-label="${COPY.boot.cta}">
          <button id="go" type="button" class="cta"><span id="go-label">${COPY.boot.cta}</span><span class="cta-arrow" aria-hidden="true">→</span></button>
          <p class="boot-note boot-format">${COPY.boot.formatNote}</p>
          <button id="random" type="button">${COPY.boot.random}</button>
          <button id="howto" type="button">${COPY.boot.howto}</button>
        </div>
      </div>
      <footer class="boot-legal" aria-label="${COPY.boot.brand} legal, privacy and links">${legalHtml}</footer>
    </div>`;

  app.append(strip, root);
  const fieldCanvas = root.querySelector<HTMLCanvasElement>('#boot-field')!;
  const inner = root.querySelector<HTMLElement>('.boot-inner')!;
  const stripLeft = strip.querySelector<HTMLElement>('#stripLeft')!;
  const stripPrefix = strip.querySelector<HTMLElement>('#stripPrefix')!;
  const stripView = strip.querySelector<HTMLElement>('#stripView')!;
  const dateEl = strip.querySelector<HTMLElement>('#date')!;
  const stripRight = strip.querySelector<HTMLElement>('#stripDate')!;
  const stripRange = strip.querySelector<HTMLElement>('#stripRange')!;
  const errorEl = root.querySelector<HTMLElement>('#error')!;
  const input = root.querySelector<HTMLInputElement>('#file-input')!;
  const go = root.querySelector<HTMLButtonElement>('#go')!;
  const goLabel = root.querySelector<HTMLElement>('#go-label')!;
  const randomBtn = root.querySelector<HTMLButtonElement>('#random')!;
  const howto = root.querySelector<HTMLButtonElement>('#howto')!;
  if (!h.onHowto) howto.hidden = true;
  if (!h.onRandom) randomBtn.hidden = true;

  const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const field: BootField = createBootField(fieldCanvas, reduced());
  const loader: BootLoader = createBootLoader(root);
  let intro: IntroView | null = null;
  let introDone = false;
  let introRunning = false;

  const revealFinal = (): void => {
    introDone = true;
    introRunning = false;
    root.classList.remove('is-intro', 'is-intro-pending');
    app.classList.remove('has-intro');
    root.classList.add('is-final');
    inner.inert = false;
    inner.removeAttribute('aria-hidden');
  };
  const makeIntro = (): IntroView => {
    if (intro) return intro;
    intro = createIntro(root, {
      loader,
      onDone: revealFinal,
    });
    return intro;
  };

  let hideTimer = 0;
  let lastDate = '';
  let dateStarted = false;
  const canAnimate = (): boolean => dateStarted && !reduced();

  const setDate = (text: string): void => {
    if (text === lastDate) return;
    const prev = lastDate;
    lastDate = text;
    if (!canAnimate() || prev.length !== text.length) {
      dateEl.textContent = text;
      return;
    }
    if (dateEl.childElementCount !== text.length) {
      dateEl.textContent = '';
      for (const ch of text) {
        const sp = document.createElement('span');
        sp.className = 'odo-ch';
        sp.textContent = ch;
        dateEl.append(sp);
      }
      return;
    }
    const spans = [...dateEl.children] as HTMLElement[];
    const changed: HTMLElement[] = [];
    for (let i = 0; i < spans.length; i++) {
      if (spans[i].textContent === text[i]) continue;
      const sp = spans[i];
      sp.textContent = text[i];
      sp.classList.remove('odo-roll');
      changed.push(sp);
    }
    if (!changed.length) return;
    // One layout read restarts the roll for every changed digit, instead of one per character.
    void dateEl.offsetWidth;
    changed.forEach((sp, k) => {
      sp.style.setProperty('--roll-delay', `${k * 22}ms`);
      sp.classList.add('odo-roll');
    });
  };

  const setStripState = (kind: 'boot' | 'piece', left: string, dateMs: number, rangeMinMs?: number, rangeMaxMs?: number): void => {
    // Keep the TRIPFIELD // prefix separate so narrow screens can drop it and still centre the range.
    let prefix = '';
    let view = left;
    if (kind === 'piece') {
      const cut = left.indexOf(' // ');
      if (cut >= 0) { prefix = left.slice(0, cut + 3) + ' '; view = left.slice(cut + 4); }
    }
    if (stripPrefix.textContent !== prefix) stripPrefix.textContent = prefix;
    if (stripView.textContent !== view) stripView.textContent = view;
    if (kind === 'piece') {
      dateStarted = true;
      setDate(utcDate(dateMs));
      let range = '';
      if (typeof rangeMinMs === 'number' && typeof rangeMaxMs === 'number'
        && Number.isFinite(rangeMinMs) && Number.isFinite(rangeMaxMs) && rangeMaxMs >= rangeMinMs) {
        const a = utcDate(rangeMinMs), b = utcDate(rangeMaxMs);
        range = a === b ? a : `${a} – ${b}`;
      }
      if (stripRange.textContent !== range) stripRange.textContent = range;
    } else {
      dateStarted = false;
      setDate('');
      if (stripRange.textContent !== COPY.boot.waiting) stripRange.textContent = COPY.boot.waiting;
    }
    if (strip.dataset.state !== kind) strip.dataset.state = kind;
  };

  // ---- upload loading ring ----
  let busy = false;
  let busyStart = 0;
  let busyPct = 0;
  let busyRaf = 0;
  let busyLabelText: string = COPY.boot.readingExport;
  let finishWait: (() => void) | null = null;
  let finishAt = 0;
  let finishFrom = 0;
  const setPct = (pct: number): void => {
    busyPct = pct;
    loader.set(pct, busyLabelText);
  };
  const busyTick = (now: number): void => {
    if (!busy) return;
    const t = (now - busyStart) / 1000;
    // Ease towards 92% while the file parses; finishUpload() takes it to 100%.
    const p = Math.min(92, 92 * (1 - Math.exp(-t / 0.55)));
    if (finishWait) {
      const u = Math.max(0, Math.min(1, (now - finishAt) / 480));
      const eased = u * u * (3 - 2 * u);
      setPct(Math.max(p, finishFrom + (100 - finishFrom) * eased));
      if (u >= 1 && (now - busyStart) >= 1050) {
        const done = finishWait;
        finishWait = null;
        busyRaf = 0;
        window.setTimeout(() => done(), 120);
        return;
      }
    } else {
      setPct(p);
    }
    busyRaf = requestAnimationFrame(busyTick);
  };
  const startBusy = (): void => {
    if (busy) return;
    busy = true;
    busyStart = performance.now();
    busyPct = 0;
    field.stop();
    loader.show(busyLabelText, 0);
    cancelAnimationFrame(busyRaf);
    busyRaf = requestAnimationFrame(busyTick);
  };
  const stopBusy = (): void => {
    if (!busy) return;
    busy = false;
    cancelAnimationFrame(busyRaf);
    if (finishWait) { const r = finishWait; finishWait = null; r(); }
    loader.hide();
    if (!root.hidden && !root.classList.contains('is-leaving')) field.start();
  };
  const finishUpload = (): Promise<void> => {
    if (!busy) return Promise.resolve();
    return new Promise<void>((resolve) => {
      if (finishWait) { const prev = finishWait; finishWait = () => { prev(); resolve(); }; }
      else {
        finishFrom = busyPct;
        finishAt = performance.now();
        finishWait = resolve;
      }
    });
  };

  go.addEventListener('click', () => h.onChoose());
  randomBtn.addEventListener('click', () => h.onRandom?.());
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (!f) return;
    input.value = '';
    h.onFile(f);
  });
  howto.addEventListener('click', () => h.onHowto?.());

  setStripState('boot', COPY.boot.stripLeft, 0);

  return {
    root, input, strip, stripLeft, date: dateEl, stripRight,
    setError(kind) {
      if (kind) {
        errorEl.hidden = false;
        errorEl.textContent = COPY.errors[kind] ?? COPY.errors.unreadable;
      } else {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }
    },
    setDisabled(on) {
      go.disabled = on;
      randomBtn.disabled = on;
    },
    setBusyLabel(label) {
      busyLabelText = label;
    },
    setBusy(on) {
      go.disabled = on;
      randomBtn.disabled = on;
      goLabel.textContent = on ? (busyLabelText === COPY.boot.generating ? COPY.boot.generatingShort : COPY.boot.reading) : COPY.boot.cta;
      go.setAttribute('aria-busy', on ? 'true' : 'false');
      root.classList.toggle('is-busy', on);
      if (on) { revealFinal(); startBusy(); } else stopBusy();
    },
    finishUpload,
    setStripState,
    startIntro() {
      field.stop();
      field.start();
      if (introDone || introRunning) return;
      if (introDisabledByUrl() || reduced()) { revealFinal(); return; }
      introRunning = true;
      root.classList.add('is-intro', 'is-intro-pending');
      app.classList.add('has-intro');
      inner.inert = true;
      inner.setAttribute('aria-hidden', 'true');
      // Clear upload error from a previous attempt if any.
      errorEl.hidden = true;
      const view = makeIntro();
      view.start();
    },
    cancelIntro() {
      if (!introRunning) return;
      introRunning = false;
      if (intro) intro.cancel();
      revealFinal();
    },
    isIntroActive: () => introRunning,
    show() {
      if (hideTimer) { window.clearTimeout(hideTimer); hideTimer = 0; }
      root.hidden = false;
      root.inert = false;
      root.removeAttribute('aria-hidden');
      root.classList.remove('is-leaving');
      field.start();
      if (!introDone) revealFinal();
      inner.inert = false;
    },
    hide() {
      if (root.hidden || root.classList.contains('is-leaving')) return;
      if (hideTimer) { window.clearTimeout(hideTimer); hideTimer = 0; }
      if (introRunning && intro) { introRunning = false; intro.cancel(); }
      root.inert = true;
      root.setAttribute('aria-hidden', 'true');
      root.classList.add('is-leaving');
      loader.hide();
      field.stop();
      stopBusy();
      const red = reduced();
      hideTimer = window.setTimeout(() => {
        hideTimer = 0;
        root.hidden = true;
        root.classList.remove('is-leaving');
        field.stop();
      }, red ? 160 : 620);
    },
  };
}
