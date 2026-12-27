# Timeframe controls: implementation plan

Status: approved 28 December 2026. Owner: Luke Sciberras. Target: v2.46.0.

## Goal

Let a visitor choose which part of their loaded Uber or Bolt export grows the artwork: **All time**, **Last 12 months**, or **Last 6 months**. The choice changes the artwork, the programme, view availability, the ride count, the date span, the view-specific insight, audio, and exports.

## Fixed decisions

- Default is **All time**. The full export stays in memory so switching back is lossless. Nothing is persisted; a reload returns to All time.
- Ranges are anchored to the **newest trip in the export**, not today's clock. This keeps old exports non-empty and reproducible, and matches the helper copy "Counted back from your latest ride."
- Ranges use **UTC calendar months** with day-of-month clamping. The lower boundary is inclusive (`t0 >= cutoff`). The cutoff is the same for every viewer of the same export.
- Options are exactly `all`, `1y`, `6m`; labels "All time", "Last 12 months", "Last 6 months". The type and helper are extensible.
- On change: keep the current view if it is still available; otherwise fall back to the first available view, remember the hidden view and restore it when the range makes it available again, and show a notice. A manual view choice overrides the remembered view. Rebuild the programme for the filtered set, restart from act 0 of the new programme, reset the camera to the new act-0 default, and restart the cycle/audio on sheet close. Reduced motion stays still and silent.
- Share links keep their existing format: they encode the trips visible at the current cutoff, which is now the active filtered set. A recipient sees that subset as their full set; no new URL parameter. Exports use the active trips; video cache is invalidated.

## Data and state

New `src/data/timeframe.ts`:

- `export type TimeframeId = 'all' | '1y' | '6m'`.
- `export const TIMEFRAME_IDS: readonly TimeframeId[] = ['all', '1y', '6m']`.
- `isTimeframeId(value: unknown): value is TimeframeId`.
- `subtractUTCMonths(ms: number, months: number): number` (clamped day, UTC).
- `timeframeCutoff(source: readonly Trip[], id: TimeframeId): number | null` (all -> null; otherwise subtract 12 or 6 months from the newest `t0`).
- `selectTimeframe(source: readonly Trip[], id: TimeframeId): readonly Trip[]` (all returns source unchanged; otherwise filters inclusive and recomputes derived fields with `derive()` so `fareRank` is recalculated within the selected set; never returns empty for a non-empty source because the newest trip is always included).
- `timeframeLabelCount` helpers stay in UI copy; data stays pure.

`src/app/store.ts`:

- `AppState` adds `allTrips: Trip[]` and `timeframe: TimeframeId`; `trips` remains the active array used by every renderer/readout/audio/export.
- `LOADED` and `RESTORE` set `allTrips` to the loaded/restored trips, `trips` to the same active array, `timeframe: 'all'`; `RESET`/`FAILED` clear them.
- New action `{ type: 'SET_TIMEFRAME'; id: TimeframeId }` recomputes `trips = selectTimeframe(allTrips, id)`, keeps the view when available else falls back to `initialPreset`, sets `cutoff = maxT0(trips)`, resets `camera = presetCamera(...)`, leaves sheet/sound/led untouched. Guard invalid ids, empty sources and same id.
- Keep caches keyed by the active `trips` array identity, so programme and scene caches invalidate automatically.

## UI

- Add `COPY.timeframe`: label "Timeframe", note "Counted back from your latest ride.", options labels, summary template and insight formatting helper (no new UI strings hardcoded in the sheet).
- At the **top of the More sheet**, before Share and export, add a labelled radiogroup with the three segment buttons. Visible labels are All time, 12 months and 6 months; accessible names are All time, Last 12 months and Last 6 months (each accessible name contains its visible label). It matches the existing Image ratio/Story length controls with 44px touch targets, ids `timeframe-all`, `timeframe-1y`, `timeframe-6m`, `data-timeframe` attributes and arrow-key support. The radios are disabled while a video export is busy.
- Under it show `n of N rides · YYYY.MM – YYYY.MM` (or `N rides` when the range equals all), then the active view's existing `storyInsight` line (prefix with the view label), using mono/note styles. Counts and insights update live while the sheet stays open; artwork is visible after closing the sheet. A view-fallback explanation is shown inside the sheet while it is open; the normal notice starts only after the sheet closes.
- The status strip's existing date range updates automatically from filtered trips. No new dock control; keep art-only mode unchanged.
- Add `onTimeframe(id)` to `SheetHandlers`; wire from actions and call `sheet.refresh()`. Preserve focus on the active segment after refresh.

## Controller and refresh pipeline

- `setTimeframe(id)` in `actions.ts`: ignore while image/video export is busy; dispatch `SET_TIMEFRAME`; clear share/video statuses and cached shared video; refresh open sheet; if sound is on, stop/rebuild audio via the normal cycle start; make sure cycle restarts from act 0 on sheet close (`cycleResetPending`).
- In `sync`, detect `timeframeChanged = !!prev && prev.timeframe !== s.timeframe`. On change: run the existing tripsChanged rebuild path; reset cycle counters/incoming state; reset focus/selection; rebuild baseNotice from active trips (keep the random-sample notice when `randomSource`); call `updateRail`, `updateArtNav`, `updatePacing`, update strip; if sheet open, keep it open and refresh.
- Keep `s.cutoff` at the active max; new programme first work uses `refFor(s, 0)`; camera comes from the store's `presetCamera` so the first art is framed. Reuse `beginCycle()` on close for normal motion; when reduced, apply the existing still path.
- If the old view becomes unavailable, dispatch/preset fallback already returns the first available view; show a notice explaining the switch (new copy string).
- `storyInsight` and story overlay already read active trips; ensure any video/export cache key includes `s.timeframe` and the active array identity/length so stale output is never reused.
- `getMeta`/`datasetNotice` recompute from active trips on change; avoid stale "Loaded N" counts while retaining file-level skipped-row warnings.

## Edge cases and checks

- Very small ranges: newest trip always remains, existing "Only N rides" warning and availability gating apply; no crash or empty artwork.
- Range equal to all: counts show N rides; controls remain enabled and deterministic.
- Missing fields in subset: views switch off; current view falls back and notifies; readout/trip indexes stay consistent because every consumer receives the filtered array.
- Large exports up to 20k trips: filter + derive + programme rebuild measured in tests/bench; disable segments while rebuilding if needed; no layout shift.
- No new network, storage, cookies or CSP changes; privacy tests stay green.

## Tests and delivery

- Unit: UTC month clamping, inclusive boundary, anchor to newest trip, all returns source, subset derive recomputes fareRank, deterministic programme per range; store LOADED/RESTORE/SET_TIMEFRAME fallback/camera/cutoff/all round-trip.
- UI/unit: sheet markup for the timeframe section, labels, summary/insight formatting, a11y attributes.
- E2E: fixture spanning more than 12 months; use More sheet to switch All -> 6 months -> 12 months -> All; assert ride count, date span, insight line and artwork/scene changes; current view fallback when subset loses a needed field; narrow 320 layout; exports use active data; reload resets to All time.
- Regression: full `npm run check`, Playwright suite, bundle size, privacy scan, screenshot review at 390/1440.
- Docs/version: update About/guides/how-it-works copy where it says all data, CHANGELOG, ART_GUIDE counts, version 2.46.0; tag and deploy after review.

## Build order

1. Data + store + tests (pure foundation).
2. UI copy/sheet markup/styles + tests.
3. Controller sync/refresh/audio/export/share + e2e.
4. Review, audit subagents, fixes, visual QA, release and deploy.
