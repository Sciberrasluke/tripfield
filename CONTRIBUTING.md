# Contributing to TRIPFIELD

Thanks for helping. TRIPFIELD is a privacy-first, browser-only artwork; correctness and restraint matter more than feature count.

## Setup

- Node 22.12+ / npm 10+ (verified on Node 26.7.0 / npm 12.0.2, Windows 11 git-bash; Linux/macOS use normal shell syntax).
- `npm install` then `npx playwright install chromium --with-deps` (or `npx playwright install chromium` on a desktop that already has the libraries) for e2e. The suite runs serially (`workers: 1`) and takes about 4.5 minutes; `.github/workflows/ci.yml` runs the same gates on Ubuntu.
- No environment variables, no accounts, no services.

## Ground rules

1. **Read `AGENTS.md` and `docs/ART_GUIDE.md` first.** For contract details use `docs/2026-12-18-implementation-plan.md`; for intent `docs/2026-12-18-tripfield-design.md`.
2. **Never break privacy invariants:** no app network calls, analytics SDK, cookies or storage of trip data; CSP allows only Cloudflare's edge-injected Web Analytics beacon (`script-src 'self' https://static.cloudflareinsights.com`, `connect-src 'self'`); outputs are opt-in (Share story video / Save image / Save story video). The zero-request smoke test must stay green (the beacon is Cloudflare edge-injected, not app code).
3. **No new runtime dependencies** without an ADR (`docs/adr/`) and explicit approval. Runtime deps are fixed (`three`, `papaparse`, `fflate`, `mp4-muxer`, three Fontsource families).
4. **Fixtures are immutable:** never edit `docs/reference-fixtures/` or `tests/fixtures/`; copy them byte-for-byte. Never commit personal export data or screenshots containing trip data.
5. **All user-facing copy lives in `src/ui/copy.ts`.** F.3 strings in the plan are contract.
6. **Palette lives in `src/styles/tokens.css`.** Do not hardcode colours in components; keep WebGL `uInk`/`uAcid`/clear colour in sync.
7. **Module boundaries:** `data`/`share` never import `render`/`audio`/`ui`; `ui` never imports `three`; pure logic goes in helpers, not `actions.ts`. Aim for ≤300 lines; exceptions are documented in the plan §2.
8. **No `console.*` in `src/`.** Warnings stay in `LoadResult.warnings`.
9. **No frameworks/rewrites:** plain TypeScript + DOM + Three.js + native Web Audio; one app page (plus static JS-free privacy and guide pages), one entry bundle plus on-demand local chunks, no router.

## Workflow

1. Branch from `main` (or work on a feature branch) with a focused change.
2. Make the change + tests. Pure logic → `tests/*.test.ts`; DOM/WebGL behaviour → `e2e/*.spec.ts`.
3. Run gates:
   ```bash
   npm run check    # tsc --noEmit + vitest + vite build (CSP injected)
   npm run e2e      # fresh production preview on 127.0.0.1:4173 (1 worker, serial)
   npm run size     # JS gzip; soft budget 200 KB
   ```
   Any running preview for this project blocks e2e, not just one on port 4173: Vite holds a per-project process lock (the config passes `--bypass-lock` so the lock alone no longer stops the run), and a preview still bound to 127.0.0.1:4173 defeats the fresh server (`reuseExistingServer:false`, `--strictPort`). Stop other `npm run preview`/`npm run dev` instances for this repo before running e2e.
4. Art/UI changes: capture the matrix in `docs/ART_GUIDE.md` (320×568, 390×844, 844×390, 1440×900; boot, piece, sparse notice, sheets, audio-on replay, export).
5. Update docs: a `CHANGELOG.md` entry with gates and decisions; plan/design if contracts change; a new ADR if a decision changes; `PRIVACY_AUDIT.md` if a privacy claim changes.
6. Commit with a scoped message (e.g. `M5 share: ...`, `fix audio: ...`). Keep commits coherent and green.

## Review standard

Work in this repo has used three independent review passes per milestone — static/spec conformance, adversarial behavioural testing, and a fresh gate/visual audit — followed by an optimisation pass and a full audit at M7. For small changes, at least one independent review plus green gates is expected. Report findings with file:line, severity and a concrete fix; verify fixes with real test output, not claims.

## Code conventions

- TypeScript strict; single quotes; semicolons; 2-space indent; no `any` except isolated test/browser shims; remove dead exports.
- Pure functions for maths/geometry/schedule/codec; side effects at the edges (`actions.ts`, `engine.ts`, `boot.ts`).
- DOM: `textContent` for any data-derived text; `innerHTML` only for static/copy templates with interpolated trusted numbers/labels.
- CSS: tokens for colours/spacing/easing; animate transform/opacity only; hover inside `(hover:hover) and (pointer:fine)`; 44 px targets; reduced-motion rules at the bottom of `ui.css`.
- Three.js: named imports; dispose geometries/materials/textures on scene rebuild; no renderer creation except in `FieldRenderer` (display) and `exportPng` (temporary, disposed with loseContext).
- Audio: schedule on `AudioContext.currentTime`, never rAF; construct AudioContext only in the sound click; keep sound off by default; analyser zero must be exact zero in shaders/DOM.

## Testing map

| Area | Unit | E2E |
|---|---|---|
| Data pipeline / limits / units / notices | `tests/data*`, `regional`, `resilience`, `services`, `notice` | `e2e/resilience.spec.ts` |
| Presets / camera / readout / state | `tests/preset*`, `camera`, `store`, `scene` | `e2e/flow.spec.ts`, `response.spec.ts` |
| Sound & reactive art | `tests/audio.test.ts`, `reactive.test.ts` | `e2e/audio.spec.ts` |
| Share / export | `tests/share*.test.ts`, `export.test.ts` | `e2e/share.spec.ts`, `export.spec.ts` |
| Quality / shell | `tests/quality.test.ts`, `smoke.test.ts` | `e2e/quality.spec.ts`, `smoke.spec.ts` |
| Timeframe range | `tests/timeframe.test.ts`, `timeframe-ui.test.ts`, `store.test.ts` | `e2e/timeframe.spec.ts` |

Manual QA that automation cannot replace: real iOS Safari/Android Chrome (file picker, audio unlock, speakers, clipboard, PNG download, sensors, orientation/landscape) and a listening pass on headphones/speakers.

## Documentation expectations

- Recipe changed? Update `docs/ART_GUIDE.md`.
- New module/folder or boundary? Update `docs/ARCHITECTURE.md` and `AGENTS.md` table.
- Decision changed? Add an ADR; never rewrite history.
- Copy/contract changed? Update plan F.3/F.2/Appendix or design, plus `CHANGELOG.md`.
