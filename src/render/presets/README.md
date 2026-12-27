# Art presets (where the artwork is drawn)

Each file here is one view. They are **pure geometry builders**: no DOM, no Three.js, no audio, no state.

```ts
import type { PresetDef } from '../types';
const roads: PresetDef = {
  id: 'roads', name: 'ROADS', voice: 'roads', aggregate: false, legend: '…', readout: formatReadout,
  build(trips, cutoff, seed) { return { points, lines, bounds, camera, aggregate: false, hits }; },
};
```

- Contract: `src/render/types.ts` (`PresetDef`, `PresetScene`, `Hit`, `Readout`); plan Appendix B.10. Static fields (`id`, `name`, `voice`, `aggregate`, `legend`, `readout`) live on the preset object; `build()` returns the pure `PresetScene` (`points?`, `lines?`, `text?`, `bounds`, `camera`, `aggregate`, `hits`).
- Shared builders (`PointBuilder`, `LineBuilder`, `timeSpan`): `shared.ts`; camera fitting (`cameraFor`/`fitZoom`): `../camera.ts`. Registry/order: `index.ts`.
- `build()` uses `cutoff` inclusively (`t0 <= cutoff`) and encodes reveal via the `aTime` attribute; `aBright`/`aAccent` control weight/accent colour (ink vs acid); `hits` power hover/pin/zoom readouts.
- `aggregate: true` (CITY, CLOCK) means the scene shape depends on which trips are included; `actions.ts` coalesces rebuilds while scrubbing.
- Palette tokens are in `src/styles/tokens.css`; `uInk`/`uAcid` in `src/render/marks.ts` mirror them.
- Recipe: edit the view file → update `tests/presets*.test.ts` → `npm run check` → visual matrix at 320×568, 390×844, 1440×900 → `npm run e2e`. See `docs/ART_GUIDE.md`.

Do not import `three` or touch DOM here; if a change needs a new mark treatment, change `src/render/marks.ts`/`engine.ts` behind the existing attributes or add a documented attribute.
