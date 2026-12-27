/**
 * Page-load intro film: black + digital noise grain → typed TRIPFIELD wordmark + byline →
 * Command Prompt panel that types three project notes in turn (each deleted before the next:
 * the privacy promise, an exhibition-style label and an ASCII flower from the procedural work;
 * there is no premise note) → loading ring + percentage → the minimalist
 * "Choose your ride export" landing page.
 * Runs once per load; skippable; skipped under reduced motion / ?intro=off. All timers and rAF
 * loops are cleared on cancel/destroy.
 */
import { COPY } from './copy';
import type { BootLoader } from './loader';

export interface IntroOptions {
  loader: BootLoader;
  onDone(): void;
}

export interface IntroView {
  start(): void;
  /** Immediately stop and reveal the landing screen (used when a file is picked early). */
  cancel(): void;
  isActive(): boolean;
  destroy(): void;
}

const WORD = COPY.app.name;

/** Pacing for the three Command Prompt notes: type, hold to read, delete, small pause. */
const NOTE_TIMING = [
  { type: 1900, hold: 3300, gap: 260 },
  { type: 3900, hold: 5800, gap: 280 },
  { type: 3000, hold: 3000, gap: 0 },
];

export function createIntro(root: HTMLElement, opts: IntroOptions): IntroView {
  const el = document.createElement('div');
  el.className = 'intro';
  el.id = 'intro';
  el.hidden = true;
  el.innerHTML = `<div class="intro-title" id="intro-title">
      <p class="intro-version">${COPY.boot.introVersion}</p>
      <h1 class="intro-word" aria-label="${COPY.app.name}"><span class="intro-word-line" aria-hidden="true"><span class="intro-ghost">${WORD}</span><span class="intro-typed"><span class="intro-text" id="intro-text"></span><span class="intro-caret" aria-hidden="true"></span></span></span></h1>
      <p class="intro-byline"><span class="intro-by">${COPY.boot.byline}</span></p>
    </div>
    <div class="intro-term" id="intro-term" aria-hidden="true">
      <div class="term-bar"><span class="term-ico"></span><span class="term-ctl">– &nbsp;□ &nbsp;×</span></div>
      <pre class="term-pre" id="term-pre"><span id="term-text"></span><span class="term-caret" aria-hidden="true">█</span></pre>
    </div>
    <button type="button" class="intro-skip" id="intro-skip">${COPY.boot.skipIntro}</button>`;
  root.append(el);

  const title = el.querySelector<HTMLElement>('#intro-title')!;
  const term = el.querySelector<HTMLElement>('#intro-term')!;
  const pre = el.querySelector<HTMLElement>('#term-pre')!;
  const textEl = el.querySelector<HTMLElement>('#term-text')!;
  const caret = el.querySelector<HTMLElement>('.term-caret')!;
  const skipBtn = el.querySelector<HTMLButtonElement>('#intro-skip')!;
  const typedText = el.querySelector<HTMLElement>('#intro-text')!;

  let active = false;
  let destroyed = false;
  const timers: number[] = [];
  let raf = 0;
  const later = (ms: number, fn: () => void): void => {
    timers.push(window.setTimeout(() => { if (!destroyed) fn(); }, ms));
  };
  const clearTimers = (): void => {
    for (const id of timers) window.clearTimeout(id);
    timers.length = 0;
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const finish = (): void => {
    if (!active) return;
    active = false;
    clearTimers();
    opts.loader.hide();
    el.classList.remove('is-on');
    el.classList.add('is-out');
    later(260, () => { el.hidden = true; el.classList.remove('is-out'); });
    opts.onDone();
  };

  const runLoader = (): void => {
    term.classList.add('is-out');
    opts.loader.show(COPY.boot.loading, 0);
    const lStart = performance.now();
    const tick = (lNow: number): void => {
      if (!active || destroyed) return;
      const u = Math.max(0, Math.min(1, (lNow - lStart) / 1150));
      const eased = u * u * (3 - 2 * u);
      opts.loader.set(eased * 100, COPY.boot.loading);
      if (u < 1) { raf = requestAnimationFrame(tick); return; }
      opts.loader.set(100, COPY.boot.loading);
      later(170, () => {
        opts.loader.hide();
        later(240, finish);
      });
    };
    raf = requestAnimationFrame(tick);
  };

  /** Type each note, pause at every paragraph for reading, backspace it, then start the next. */
  const typeNotes = (): void => {
    const parts = COPY.boot.introParts;
    let idx = 0;
    let phase: 'type' | 'para' | 'hold' | 'delete' | 'gap' = 'type';
    let phaseStart = performance.now();
    let lastCount = -1;
    let segStart = phaseStart;
    let segStartPos = 0;
    let segEnd = 0;
    let paraIdx = 0;
    let paraEnds: number[] = [];
    let paraPauseMs = 0;
    let holdMs = 0;
    const write = (s: string): void => {
      textEl.textContent = s;
      pre.classList.toggle('is-art', idx === parts.length - 1 && s.length > 0);
      pre.scrollTop = pre.scrollHeight;
    };
    // Reading pause after a paragraph: scales with its length, bounded so the film stays alive.
    const readPause = (chars: number): number => Math.max(1700, Math.min(3600, chars * 20));
    const prepNote = (now: number): void => {
      const part = parts[idx] ?? '';
      paraEnds = [];
      let from = 0;
      for (;;) {
        const sep = part.indexOf('\n\n', from);
        if (sep === -1) { paraEnds.push(part.length); break; }
        paraEnds.push(sep);
        from = sep + 2;
      }
      paraIdx = 0;
      segStartPos = 0;
      segEnd = paraEnds[0] ?? part.length;
      segStart = now;
      phase = 'type';
      lastCount = -1;
    };
    prepNote(phaseStart);

    const step = (now: number): void => {
      if (!active || destroyed) return;
      const part = parts[idx] ?? '';
      const timing = NOTE_TIMING[Math.min(idx, NOTE_TIMING.length - 1)];
      const elapsed = now - phaseStart;

      if (phase === 'type') {
        const charMs = Math.max(7, timing.type / Math.max(1, part.length));
        const count = Math.min(segEnd, segStartPos + Math.floor((now - segStart) / charMs));
        if (count !== lastCount) { lastCount = count; write(part.slice(0, count)); }
        if (count >= segEnd) {
          if (paraIdx < paraEnds.length - 1) {
            paraPauseMs = readPause(segEnd - segStartPos);
            phase = 'para';
            phaseStart = now;
          } else {
            holdMs = paraEnds.length > 1 ? readPause(segEnd - segStartPos) : timing.hold;
            phase = 'hold';
            phaseStart = now;
          }
        }
        raf = requestAnimationFrame(step);
        return;
      }
      if (phase === 'para') {
        if (elapsed >= paraPauseMs) {
          paraIdx += 1;
          segStartPos = segEnd;
          segEnd = paraEnds[paraIdx] ?? part.length;
          segStart = now;
          phase = 'type';
          lastCount = -1;
        }
        raf = requestAnimationFrame(step);
        return;
      }
      if (phase === 'hold') {
        if (elapsed >= holdMs) {
          if (idx < parts.length - 1) {
            phase = 'delete';
            phaseStart = now;
            lastCount = -1;
          } else {
            runLoader();
            return;
          }
        }
        raf = requestAnimationFrame(step);
        return;
      }
      if (phase === 'delete') {
        const delMs = Math.max(340, Math.min(1000, part.length * 2.2));
        const u = Math.max(0, Math.min(1, elapsed / delMs));
        const remain = Math.round(part.length * (1 - u));
        if (remain !== lastCount) { lastCount = remain; write(part.slice(0, remain)); }
        if (u >= 1) { write(''); phase = 'gap'; phaseStart = now; }
        raf = requestAnimationFrame(step);
        return;
      }
      // gap: a short breath before the next note begins typing from empty.
      if (elapsed >= timing.gap) {
        idx += 1;
        write('');
        prepNote(now);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };

  const start = (): void => {
    if (active || destroyed) return;
    active = true;
    el.hidden = false;
    el.classList.remove('is-out');
    title.classList.remove('is-in', 'is-out');
    term.classList.remove('is-in', 'is-out');
    caret.classList.remove('is-done');
    textEl.textContent = '';
    void el.offsetWidth;
    raf = requestAnimationFrame(() => { if (active && !destroyed) el.classList.add('is-on'); });
    typedText.textContent = '';
    later(120, () => title.classList.add('is-in'));
    // Type the wordmark naturally, one character at a time with slightly uneven human cadence.
    const cadence = [92, 96, 86, 104, 90, 94, 88, 96];
    let at = 120 + 95;
    for (let i = 0; i < WORD.length; i++) {
      if (i > 0) at += cadence[i - 1];
      const count = i + 1;
      later(at, () => { typedText.textContent = WORD.slice(0, count); });
    }
    later(2350, () => { title.classList.remove('is-in'); title.classList.add('is-out'); });
    later(2720, () => {
      title.hidden = true;
      term.classList.add('is-in');
      typeNotes();
    });
  };

  const skipHandler = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    finish();
  };
  const keyHandler = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
  };
  skipBtn.addEventListener('click', skipHandler);
  document.addEventListener('keydown', keyHandler);

  return {
    start,
    cancel() {
      if (!active) return;
      finish();
    },
    isActive: () => active,
    destroy() {
      destroyed = true;
      active = false;
      clearTimers();
      skipBtn.removeEventListener('click', skipHandler);
      document.removeEventListener('keydown', keyHandler);
      el.remove();
    },
  };
}
