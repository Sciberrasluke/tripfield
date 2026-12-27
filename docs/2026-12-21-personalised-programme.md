# Personalised field programme (2026-12-21)

This work replaces the randomised art walk with a deterministic programme built from the export.
It shipped to tripfield.art in v2.39.0.

## What one visitor gets

- 6 views: ROOTS, CANOPY, HELIOTROPE, BLOOMCLOCK, RINGS, FIELD LOG.
- Per view: **3 Art Types** drawn from the eligible pool with insight-led, bounded odds: usually 2 visual (floral, travel or hybrid) + 1 typographic/numeric, and 3 visual in the remaining exports (see Selection rules).
- Per Art Type: **3 finishes**, drawn without replacement from the 12-style deck. All works in a view use different finishes.
- **9 works per view** for ROOTS, CANOPY, HELIOTROPE, BLOOMCLOCK and RINGS; **FIELD LOG has one art type, FIELD LOG**, so it contributes **3 works** (one per finish). **48 works per programme**, looping endlessly.
- Same export = same programme; a different export changes forms, finishes and seed.
- No reveal card, no contact sheet, no "why yours" panel, no persona UI, no external map tiles.
- Everything stays procedural and local: no network, storage or new dependencies.

## Modules

- `src/insight/profile.ts` — facts + 18 bounded traits (rhythm, territory, scale, direction, value,
  confidence) from `Trip[]`; chooses a signature finish. Missing fields lower confidence and zero
  the affected traits.
- `src/render/programme.ts` — form metadata (role, data needs, trait affinities); balanced uniform draw of 3 eligible forms per view (FIELD LOG uses its single FIELD LOG form); draws 3 finishes per form without replacement from the 12-style deck; data fit only orders chosen forms and finish triads; interleaves works so consecutive acts change art type and finish.
- `src/render/travel.ts` — six new travel-led floral forms: GRASSWAY, ROAD BOUQUET, CITY IN BLOOM,
  ROAD BOUQUET and CITY IN BLOOM. FARE BLOOM, PRESSED WAYBILL and STAMP GARDEN were removed in v2.35.0.
- `src/render/cycle.ts` — 12 coherent finishes (the original eight plus LUNAR, EMBER, SOLAR,
  GHOST); `actRef`/`cycleAt` accept an optional assigned-work playlist. `styleForAct` is now a
  fixed-catalogue fallback only; palettes are no longer mixed component-wise.
- `src/app/actions.ts` — builds and caches one programme per export; every cycle, story segment,
  prebuild, audio-colour cue and beat style flip reads the assigned playlist.

## Selection rules (bounded data-led draw, v2.37.0)

Data decides the odds, but the odds are capped so no art type or finish can become rare or
guaranteed. Exact uniform probabilities and data-driven selection cannot both hold across an
unknown population, so the system uses a bounded lottery: insights rank candidates, rank
weights sit in a narrow band around uniform, and every eligible art type and finish keeps a
real chance.

1. Filter forms by data needs (`coords`, `fare`). Only eligible forms enter the pool; coordinate
   views stay gated by existing availability logic.
2. Art types: each eligible form gets a fit score from the view's form tags and the export's
   trait values. Visual and typographic forms are ranked separately. Rank weights run linearly
   from **1.25** (best fit) to **0.75** (least fit), centred on 1.
3. Role counts keep the balanced 2 visual + 1 typographic mix as often as possible without
   over-representing typographic forms: let N be eligible forms and k = min(3, N). The
   typographic count is floor(k*Nt/N) or ceil(k*Nt/N) with probability equal to the fractional
   part; visual count is k - nT. This gives 60% 2+1 in ROOTS, 66.7% in CANOPY and 75% in
   HELIOTROPE, BLOOMCLOCK and RINGS; the remaining exports are 3 visual.
4. Forms inside each role are drawn without replacement by weight-proportional lottery
   (`weightedSample`). The best-fitting visual form has 1.25x the average weight, the least fit
   0.75x; the maximum ratio between any two forms' weights is 1.67x. Simulated over 1,800
   synthetic exports, every art type inclusion stayed within about 0.6x to 1.55x of uniform
   expectation; no form was locked out. FIELD LOG has its single form.
5. Finishes: 12 finishes are scored by profile affinity (signature finish gets a small
   ordering/affinity nudge) and ranked **1.15** (best) to **0.85** (worst). Draw 3*forms
   distinct finishes without replacement; all 9 works in a 3-form view use different finishes
   (3 different for FIELD LOG). Simulated finish inclusion stayed in a 0.685 to 0.808 band around
   the 0.75 target per 3-form view, FIELD LOG finishes 0.217 to 0.292 around 0.25, and every
   finish took 7.6% to 8.8% of all works (uniform 8.33%).
6. The profile orders the chosen forms by fit (strongest opens the chapter) and orders each
   form's three finishes by affinity; signature leads its triad when drawn. Works interleave as
   `f0,f1,f2` across 3 rows.
7. Seeded deterministic per view (`profile.seed` + preset salt); pools smaller than 3 select
   all forms; empty/partial exports degrade gracefully.

Why not the earlier argmax (v2.32-v2.35): common traits made a few forms and finishes common,
rare-trait forms effectively unreachable, and the signature finish was guaranteed on every form.
Why not pure uniform (v2.36): it achieved equal odds by ignoring the insights for membership.
The bounded draw sits between them: data steers every pick, with fairness limits built in.

## New forms (MVP)

| Form | View | Data |
|---|---|---|
| GRASSWAY | ROOTS | grass field, pressed route paths, endpoint blooms (coords, km, fare rank) |
| ROAD BOUQUET | ROOTS | route stems, leaves, arrival blooms, seed heads for long rides |
| CITY IN BLOOM | CANOPY | procedural 3D blocks from pickup/drop-off clusters, roof gardens, city labels |

Not yet built from the wider plan: PICKUP ORCHARD, TRANSIT BLOOM, NIGHT BLOOM, REEDCOMPASS,
MARATHON ROAD, and further typographic forms. FIELD LOG has a single form (FIELD LOG only); the other views retain 8–10 forms each.

## Checks

```
npm run build
npx vitest run                       # 33 files / 284 tests
npx playwright test                  # 53 tests (HDR10 skipped on this host)
```


