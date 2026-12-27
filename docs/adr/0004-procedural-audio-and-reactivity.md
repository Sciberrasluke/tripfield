# ADR 0004 — Procedural Web Audio + audio-reactive artwork

**Status:** accepted (M6, updated M6 review fixes)

## Context
Sound should feel like the data (rides become journeys in sound), work offline with no assets/licences, stay silent unless asked, and not break under autoplay policies (iOS Safari requires `new AudioContext()` inside the user gesture). The owner also asked for the artwork to be audio-reactive to the procedural score, in the spirit of Ryoji Ikeda.

## Decision
- **Score (D.1):** pure `buildReplayEvents(trips, preset, cutoff, seed)` in `src/audio/schedule.ts`: ≤160 evenly sampled trips; per trip chime → engine swell (speed-pitched, bearing-panned) → two indicator ticks (or printer on RECEIPT, gain .06) → k meter ticks by fare rank (1..4) → arrival chime (pitch ×1.5); CLOCK/ODO add a sustained hum; COMPASS overrides engine pitch by bearing. Deterministic, globally sorted, indicator ticks kept before arrival on short trips. No whooshes in replay; whooshes belong to scrub (`passBy`, 80 ms throttle, panned).
- **Synth (D.2):** eight Web Audio recipes in `voices.ts` (chime, engine, indicator, meter, arrival, whoosh, printer, hum), shared seeded noise buffer; no files/URLs/samples.
- **Engine (D.3):** `AudioEngine` builds `master (0.8) → DynamicsCompressor(-14,12,4,.003,.25) → AnalyserNode → destination` synchronously in the sound toggle click; look-ahead scheduling (100 ms interval, 250 ms horizon) on `AudioContext.currentTime`; soft budget 28 voices, hard cap 32 (core priority can overflow to 32); scrub pass-bys and voice retirement keyed to the AudioContext clock (frozen while hidden); visibility suspend/resume; disable fades/suspends and closes old context on next enable; enable resolves true only when running; request-token guards supersede stale toggles; context-lost/closed path rebuilds; sound is off by default.
- **Reactive art (M6.7, extended v2):** the master bus feeds an AnalyserNode; smoothed level/bass/high and a beat envelope are computed per frame (`readReactive(dt)`), mapped in `actions.ts` to `FieldRenderer.setAudioReactive(level, bass, high, beat)` → `uAudio`/`uBass`/`uHigh`/`uBeat` on points and lines (size/brightness/colour/gamma/wave/glyph flip), RECEIPT text brightness and `#audio-veil` opacity. On strong accented beats the mixed style may flip palette/glyph/texture; the camera is not audio-reactive and there is no scanline. Sub-epsilon values snap to exact 0; sound off/reduced motion force zeros so the image is identical to the non-reactive state. `tests/reactive.test.ts` verifies uniform math; manual listening on real hardware remains open.
- Replay visibility: hiding the tab cancels the visual replay and stops audio so the rAF sweep clock and AudioContext clock cannot desynchronise.

## Consequences
- No audio assets; bundle stays small; deterministic output for tests.
- Physical phone audio (Safari unlock, speakers, volumes) cannot be proven headlessly — listed as open device QA; manual listening required after sound changes.
- Do not start audio before the sound click; do not schedule voices from rAF; keep analyser reactive zero-identical when off/reduced.
