# TRIPFIELD — design

> **Status:** original design brief, 18 December 2026, kept for intent and design history. Some v1 details (play/scrub controls, share links, CSP and provider scope) were superseded; the v2 addendum at the end and [`ARCHITECTURE.md`](ARCHITECTURE.md) describe what shipped.

> **v2 addendum (2026-12-18, implementation truth):** after the owner tested a real export, the piece became an endless autoplay artwork: the play bar and scrubber are removed; a procedural loop alternates forward/reverse movements with four changing art styles and dynamic camera choreography; ROADS/CITY are regional atlases/skylines that stay dense with few trips or multi-country data; COMPASS is a rotatable 3D rose and CLOCK a 3D dial; the score is a generative per-preset-key ambient/melodic bed (pad, drone, location-shaped air, risers, braams, drops); the data notice reads `Loaded N trips. Missing fields stay as gaps: …`. Where this addendum conflicts with the v1 text below, the addendum and `docs/ART_GUIDE.md` win.

- **Working title:** TRIPFIELD (placeholder — rename freely)
- **Date:** 2026-12-18
- **Status:** Historical approved brief (v3).
- **Start here:** [`ARCHITECTURE.md`](ARCHITECTURE.md) · **Execution plan:** `docs/2026-12-18-implementation-plan.md` (historical) · **Touch / cursor / tilt:** `docs/field-response.md`
- **Reference fixtures:** `docs/reference-fixtures/` (golden sample export + expected values)

## Intent and why

Luke wants to make digital art in Ryoji Ikeda's territory — *data-ization*, *test pattern*, *datamatics*: dense monochrome fields in which raw numbers become physical space — and turn that into a public web platform where anyone drops in their own Uber trip export and gets an interactive 3D artwork made from their own rides.

The idea works because Ikeda's method is literally one-to-one mapping: a number becomes a bar, a bar a column, a column a space. The same trips mapped differently become a different piece. So the product is not a charting tool; it is **a small set of art-directed mappings over one fixed trip schema**, rendered at full quality, on the visitor's own phone, with nothing leaving the device.

Success looks like: someone opens the site on their phone, picks their Uber export, and within seconds is looking at their own year of movement re-drawn as something they have never seen before — and can then share or save it without trusting a server with their home address.

## Goals

1. Parse a standard Uber "Download your data" export (ZIP, or the CSV inside it) entirely in the browser, tolerating column drift and bad rows.
2. Render the result as a full-bleed 3D artwork responsive to touch, cursor and optional phone tilt that reads as an art piece, not a dashboard: near-black field, bone-white marks, one accent, strict grid, dense data.
3. Work well on phones first (iOS Safari, Android Chrome), and be correct and comfortable on desktop browsers.
4. Total privacy by construction: no uploads, no accounts, no storage of trip data, no network calls at all after the page loads.
5. Let the visitor leave with something: a high-resolution PNG of their own view, and (opt-in) a link that recreates the piece for someone else — carried in the URL fragment, never seen by any server.
6. Deterministic: the same trips, preset and seed give the same geometry on every device; a saved image is a frozen state (preset, seed, camera with any idle-drift phase committed on opening the sheet, cutoff), not a lucky frame.
7. Sound, when switched on, is synthesised live from the same fields that draw the marks — no audio files, no model, no network.

## Non-goals (v1)

- No backend, no database, no server functions, no user accounts, and no Uber or Bolt sign-in, API connection or account link. The visitor brings the export file.
- No app-level analytics, cookies, error reporting, or CDN-hosted assets/fonts. The host adds cookieless Cloudflare Web Analytics at the edge; see the current security model.
- No TouchDesigner or live-installation version (revisit only if the piece is ever shown in a room).
- No video export (PNG only in v1; short video loops later if wanted).
- Not a general CSV visualiser — the Uber trip schema is the subject.
- v1 reads Uber exports only. Other providers (Grab, Bolt, Lyft) arrive in v1.1+ via provider adapters and a generic CSV column mapper.
- No light theme.

## Anti-goals

- Must not look like a dashboard, a chart library, or "generic 3D data viz".
- Must not ask the visitor to read a manual: one screen, one action.
- Must not jank or crash a mid-range phone; must not eat memory it doesn't need.
- Must never transmit anything, silently or otherwise (no fonts CDN, no telemetry, no share-images).
- Must not invent: no imputed locations, no guessed time zones, no currency conversion, no scraped maps.

## Constraints and facts

- **The input file.** `privacy.uber.com → Download your data` delivers a ZIP. The rider trips are either `Rider/trips_data.csv` (classic export) or, in the newer lifetime export (`Uber Data/Rider/rider_lifetime_trips-0.csv` and siblings), a wider table with `city_name`, `product_type_name`, `*_timestamp_utc`, `trip_distance_miles`, `client_upfront_fare_local` and `currency_code`. Both are read in-tab directly from the ZIP the user downloaded; no unzip step is asked of the user. Columns observed, with drift possible: `City, Product Type, Trip or Order Status, Request Time, Begin Trip Time, Begin Trip Lat, Begin Trip Lng, Begin Trip Address, Dropoff Time, Dropoff Lat, Dropoff Lng, Dropoff Address, Distance (miles), Fare Amount, Fare Currency`. Times are UTC (ISO 8601 in classic exports; zone-less `YYYY-MM-DD HH:MM:SS` in the lifetime export, treated as UTC). Older trips can lack begin/dropoff times or coordinates. Distance is in miles. Fare is numeric in the export currency.
- **Mobile Safari file picking** works through `<input type="file">`, but the visitor must first save the ZIP into Files from their email; the site needs a short "where do I get my data" explainer.
- **Mobile GPU reality.** WebGL2 is available on modern iOS/Android; the budget is a mid-range phone GPU, not a laptop. Resolution and density must adapt down. No WebGPU dependency.
- **Static hosting only** — host: **Cloudflare Workers static assets, free plan** ($0; static requests free & unlimited; HTTPS automatic); any static host also works. Deploy runbook: `docs/deploy.md`. No runtime.
- **Privacy is enforced, not promised.** A strict CSP (`connect-src 'none'`, `default-src 'self'`, no inline remote anything) makes network exfiltration impossible. All fonts and assets are self-hosted. Verified in tests: zero network requests after initial load.
- **Nothing persisted.** Trip rows live only in JS memory for the life of the tab. No localStorage / IndexedDB / Cache API for trip data. (A preference like "last preset" in localStorage is allowed — contains no data.)
- **The URL fragment** (`#...`) is never sent to servers by browsers; this is the only place trip-derived data may be written, and only when the visitor chooses "Copy link".

### Platform floor (mobile web checklist)

Every item is a requirement; the plan's e2e tests check what they can.

- `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">` — never `user-scalable=no` or `maximum-scale=1`.
- App shell: `#app { position: fixed; inset: 0; height: 100dvh; }`, `overflow: hidden` on the page; inner scrollers use `overscroll-behavior: contain`.
- Safe areas: top status strip pads with `env(safe-area-inset-top)`; the rail pads with `env(safe-area-inset-bottom)`; side padding `max(16px, env(safe-area-inset-left/right))`.
- `html { -webkit-tap-highlight-color: transparent; overscroll-behavior: none; -webkit-text-size-adjust: 100%; }`.
- Controls: `touch-action: manipulation` on every button/link; the canvas is `touch-action: none`; `user-select: none` on controls only; every tappable target is at least 44 × 44 px.
- Press feedback on `:active` / `pointerdown`, never on `click` alone; hover styles exist only inside `@media (hover: hover) and (pointer: fine)`.
- `theme-color` `#050506`; `color-scheme: dark`.
- Sound: `AudioContext` is created and resumed only inside the sound toggle's click handler; `suspend()` when hidden, resume on return.
- Flicker: no full-screen flash above ~3 Hz. `prefers-reduced-motion` → no camera drift, no first light, no replay auto-motion, no scanline animation; motion/opacity transitions collapse to 120 ms opacity/colour fades.
- Motion: only `transform` / `opacity` (+ colour when colour is the point); never animate `top`/`left`/`width`/`height`; transitions or springs only for anything triggered more than once.

## Approaches considered

| | How | Why not |
|---|---|---|
| **A. TouchDesigner render + web front** | TD Web Server DAT serves the page, renders, streams frames back | One GPU per instance; laggy frames over the internet; commercial licence; visitor's data would have to leave their phone. Wrong for a public mobile platform. |
| **B. Browser-only renderer, no backend** | All parsing + WebGL on the visitor's device; static hosting | Chosen. Infinite scale, zero running cost, privacy is structural, truly interactive. |
| **C. Hybrid (B + TD hero renders)** | — | Only relevant if a live installation appears later. Out of scope. |

**Chosen: B.** TouchDesigner returns only as an optional future installation edition; the mapping logic (channels, presets) is the portable part.

## Lineage, and what is ours

The reference is Ryoji Ikeda's data-ized audiovisual work and the field around it (see `2026-12-18-reference-research.md`). What TRIPFIELD takes is a method: one fixed dataset, one-to-one mappings, strict monochrome, sound and image from one event. What it does not do is dress up as Ikeda.

1. **A life, not the universe.** Ikeda maps CERN, NASA, the human genome; TRIPFIELD maps one person's year of rides — *small data*. The sublime is intimate, not cosmic.
2. **Readable, not opaque.** Ikeda's data stays deliberately unreadable, which is where its vastness comes from. Ours is legible: a plain-language legend on every preset, and at close zoom a single mark resolves into its trip (date, km, fare). "This bar is your ride to work."
3. **An instrument, not a score.** His works are fixed compositions you stand before; TRIPFIELD is played — scrub the cutoff, pinch through scales, hit replay, switch mapping, with sound following the touch.
4. **Portable, not site-specific.** It lives in a phone browser and travels in a URL fragment; a shared link *is* the artwork, not a photograph of it.
5. **Every form is native to transport** — the corridors your legs trace (ROADS), a skyline of places you were picked up (CITY), a bearing rose (COMPASS), the week's clock dial (CLOCK), an odometer trace (ODO), the thermal receipt of the year (RECEIPT). Nothing is a barcode wall or a generic chart.
6. **A ride you can hear.** The sound is the vehicle — door chime, engine, tyres, turn signal, meter tick — synthesised from speed, distance, bearing and fare, never abstract sine tones.
7. **Acid on void, rationed.** Acid-lime on near-black with hairline chrome — the references' energy spent on one accent, a legend line and a status strip, never a screenful of neon.

## The piece

### Data pipeline (in-tab)

1. **Accept** `.zip` or `.csv` (also plain `.txt` holding CSV). In a ZIP, locate trip CSVs by path (`Rider/trips_data.csv` / `trips_data*.csv` or `Rider/rider_lifetime_trips*.csv`) or by a recognised header. If several files qualify (numbered lifetime chunks, split exports), merge them all and remove exact duplicate rows (same times, coords, distance, fare, currency, product, status) rather than dropping data; a non-trip CSV alongside good ones is skipped and noted in `LoadResult.warnings` (developer-only; no console or network output). Every other input gets a plain reason on boot: empty file, unsupported type, damaged/incomplete/protected ZIP, no Uber trips table, empty trip list, no usable dates, or too large.
2. **Parse** with `papaparse`. Map header names through an alias table (case-, spacing- and punctuation-insensitive) so renamed/added columns do not break the app. Regional exports are explicit, never guessed: distance headers may say `km`, `kilometres`, `miles`, `mi` or a plain `Distance` (cell units like `5 km` / `3 mi` win); zone-less stamps and `YYYY-MM-DD HH:MM:SS +0000 UTC` are both read as UTC; local-only timestamps are never mapped (UTC is not guessed); decimal commas / European thousands are tolerated. Fares stay in their row's currency; nothing is converted. `product` is a free-form service label: every product in the trips table — UberX, Comfort, Uber Boat, Uber Train, helicopter/seaplane or any regional service — is kept, drawn in every view under the same mapping, shown in the receipt/readout, and named in the data notice when an export spans more than one service.
3. **Normalise** each row to:

```ts
type Trip = {
  t0: number;          // epoch ms, Begin Trip Time ?? Request Time
  t1: number | null;   // epoch ms, Dropoff Time
  lat0, lng0: number | null;
  lat1, lng1: number | null;
  km: number | null;   // Distance normalised to km (miles × 1.609344)
  fare: number | null; // numeric
  currency: string;
  provider: string;    // "uber" (later: grab, bolt, ...)
  product: string;     // UberX, Comfort, ...
  city: string;
  status: string;      // completed / canceled / ...
}
```

4. **Derived channels** computed from the above: UTC hour, weekday, month, duration, implied speed. No time-zone guessing.
5. **Money rules.** No conversions and no exchange rates, ever. Fare is only compared within its own currency: the fare channel (used for brightness) is the trip's percentile rank, 0–1, among trips with the same currency code. Aggregate presets never sum fare.
6. **Reject** rows without any usable timestamp (the notice reports how many). Keep rows missing coordinates / distance / fare; views that need absent channels are disabled with a reason, the initial view adapts (ROADS → CITY → CLOCK → RECEIPT), and one dismissible notice explains every gap, tiny export, rejected row, assumed unit or mixed-currency set. Never silently guess; never hide missing data. Cancelled trips are kept and counted.
7. Drop all row objects as soon as the artwork geometry is built (only typed arrays remain).
8. **Guard the device**: uploads over 64 MB, CSVs over 24 MB or 100,000 lines, more than 500 CSV entries or 48 MB of inflated CSVs from one ZIP, and exports over 20,000 trips are refused with a clear message before they can exhaust memory; non-CSV ZIP entries are never inflated. A browser without WebGL (or that loses its context) gets a plain message on boot, never a blank page.

### Mapping presets (v1 — six)

Each preset is a pure function `(Trips, cutoff, seed) → per-trip channels {x, y, z, h, v, lane, accent}` plus camera + motion parameters, feeding the one shared renderer. The names form a series: `trips.roads` … `trips.receipt`. Concrete v1 set:

1. **ROADS** — the map, drawn by you. Each completed trip is a leg: a straight line from pickup to dropoff on the lon/lat plane (one world plane, so a life across two cities shows two clusters). Where legs overlap, additive brightness accumulates — the corridors you keep driving emerge as your own road network. In replay each leg is *driven*: a bright head leaves the pickup, reaches the dropoff and leaves its trail behind. (The export has no route trace; the corridor is made by repetition, not by any road data.)
2. **CITY** — the plane is your city; each place you were picked up rises as a tower whose height is the number of rides that left from there; drop-offs sink as faint mirrored wells. A skyline you built by living. Orbit it.
3. **COMPASS** — every trip as a ray from one centre, at its true bearing (initial great-circle bearing pickup→dropoff), length = km, brightness = fare rank; one leg per trip, layered by year. A wind rose of your movement: which way your life pulls.
4. **CLOCK** — a 24-hour dial by weekday: 24 spokes × 7 rings, 168 bars of aggregate distance (km), no numbers, just tick marks. When you move. The only aggregate preset; the rest stay one-mark-per-trip.
5. **ODO** — the year as one long ride: a single odometer trace, cumulative km over time, each trip a step; steep where you went far, a plateau where you stayed home. The curve is the year's elevation profile.
6. **RECEIPT** — a thermal receipt roll of the whole year, printed line by line: `14.03.25 08:12 → 08:31 · UBERX · 6.4 km · 11.20 MYR`, dashed rules between days, a printer head sweeping across. The paper artifact of every ride, addresses stripped. Text as texture.

**Scrub.** All presets share one time control: a cutoff date `T` — trips after `T` are excluded. Per-trip presets build once for the full history and reveal by shader threshold (cheap at 60 fps); aggregate presets such as CLOCK rebuild their 168 cells from the included subset (trivial). Default is the full history; the cutoff travels in the link (`t=`) and is frozen into a saved image.

Presets share: monochrome marks on near-black, one accent colour used sparingly (e.g. the single highest-fare trip or a highlight), slow camera drift, and the visitor's scrubbing through time as the main motion.

**Shared behaviours (all presets).**

- **Legend.** One line of plain words under the chips says what the channels mean for the current preset — "Straight links, not streets · newer rides sit higher".
- **First light.** The first time the piece appears, a single 3.5 s reveal sweep plays (cutoff first trip → last) and settles at the full history; it never plays by itself again. Skipped under reduced motion.
- **Replay.** A play button beside the scrub: the cutoff runs from first trip to last in ~20 s with slow camera drift; the piece performs itself. Sound follows the replay.
- **Semantic zoom.** Three scales: the whole field → one mark per trip → a single trip's readout. The readout card appears when the camera distance multiplier drops below `defaultDist / 1.6`; it shows the trip nearest the screen centre within 28 px (40 px on touch); tap selects it. With no candidate the card hides. The readout is four mono rows — date (UTC) · HH:MM–HH:MM · km/min · fare+product, the fare in acid, with a small `UTC` tag.
- **Never clean.** Cancelled trips stay in the picture as ordinary marks wherever geometry exists; incomplete trips leave gaps where data is missing; nothing is dropped to make the pattern tidier.
- **LED quantise.** A switch in the `⋯` sheet renders the piece at 1/6 resolution with `image-rendering: pixelated` — a dot-matrix, LED-like picture. It is a render-scale switch, not a shader.
- **Flicker limit.** No full-screen flashing above ~3 Hz; `prefers-reduced-motion` disables replay motion and pulse modulation.

### Artwork response · v1

[Field response](field-response.md) is required reading for M2–M7. The controls stay still. Touch or hover a visible journey to light its whole path; pin it to follow the direction of travel. ROADS separates the trips vertically by date so a small lean reveals older journeys behind newer ones. CITY responds through the relative depth of towers and wells. COMPASS, CLOCK, ODO and RECEIPT use raking light instead of moving their reference axes or text. No data changes. A flat screen with a mouse and a phone without sensors must both work.

**Tilt** is opt-in under More; Recenter uses the current grip as neutral. Use browser device orientation over HTTPS only; ask on explicit activation where required. No access on boot, no recording or forwarding movement, no tilt data in exports or links. Touch has priority over tilt. Reduced motion keeps direct gestures and static focus, not passive motion.

### Renderer

- **Three.js** (WebGL2), plain TypeScript, one canvas, full-bleed. One instanced geometry (a unit line/box quad) driven by per-instance attributes; all layout maths in CPU per preset, shader handles size/brightness/glow.
- **No heavy post-processing.** Glow is additive blending + a soft halo sprite or a single downsampled blur pass. No large bloom chain, no MSAA beyond what the canvas offers.
- **Adaptive quality**: render scale starts at the largest ladder rung ≤ `min(devicePixelRatio, 2)` (ladder 2 → 1.5 → 1 → 0.75 → 0.6, floor 0.6); measures frame time over 30-frame windows and steps down if average exceeds ~22 ms, stepping back up only after a fast streak that grows with repeated down-steps (hysteresis). Resets its window on `visibilitychange`, preset/trip changes and reduced-motion changes. Target: 30 fps minimum on a mid-range Android, 60 on recent iPhones.
- **Camera**: drag to orbit ROADS/CITY, scan marks in fixed views; pinch or wheel zooms; double-tap resets. Idle drift is for spatial views only after 6 s untouched and is off while tilt, focus, hover, dialogs or reduced motion are active.
- **Determinism**: seed is a uint32 in the URL; drives dither/phase/jitter only, never the data mapping. Geometry is identical across devices; pixels are not (adaptive scale, DPR). Save image renders the stored camera (opening the More sheet suspends drift; export also accepts a frozen drift azimuth), so a saved picture is reproducible from preset + seed + camera + cutoff.
- **Motion** is time-based, capped to modest CPU; animation loop is `requestAnimationFrame` with timing from `performance.now()`.

### Sound (procedural, from the ride)

Sound is generated live from the same fields that draw the marks — no audio files, no model, no network. The timbres are drawn from the ride itself, not from abstract sine tones: a door chime, an engine, tyres on asphalt, a turn signal, a meter tick. Built on the native Web Audio API. **Off by default**; the `sound` toggle in the rail is the user gesture that starts the `AudioContext`, with a small "headphones" hint under it. Everything is synthesised — no recorded samples (no bytes to load, no licences, no network; and every visitor's data is different anyway).

| Field | Sound |
|---|---|
| speed (km ÷ duration) | engine pitch and tyre-hiss level — a fast ride sounds fast |
| trip time | when the chime sounds; replay compresses the year to ~20 s |
| trip duration | how long the engine runs in the replay |
| distance | length of the drive; how far the pan glides |
| bearing (pickup→dropoff) | stereo pan and pitch direction — left or right, rising or falling |
| product | the vehicle voice (small-car hum / heavier saloon / EV whine / scooter putter) |
| fare rank | meter tick counts and level |
| hour of day | brightness band — late-night rides are darker, more road hiss |
| density (trips per day) | traffic bed loudness; rush weeks are loud |

- **Replay = a drive.** Every trip is a small journey in sound: door chime → engine swells to speed → turn-signal ticks → meter ticks → arrival chime. Dense weeks overlap into a traffic chorus; quiet weeks leave the road hum alone. The engine pan follows the leg's bearing; pass-by whooshes belong to scrubbing.
- **Scrub = the tape head.** Each trip you cross passes by as a short engine whoosh panned to its position; at rest only the road-hum bed at the current density.
- **One voice per preset**: ROADS drives every leg (engine panned by bearing), the network's weight sets the bed; CITY — tower height sets pitch, longitude sets pan; COMPASS — each ray glides its pitch by bearing, length sets the glide; CLOCK — each of the 24 hour columns one voice in a slow chord; ODO — one continuous engine hum whose pitch follows the slope of the odometer (the "speed" of the year); RECEIPT — dot-matrix printer chatter, one burst per line.
- **Sampling budget.** A replay set sonifies at most **160 trips**, chosen evenly across the included trips (every k-th, k = ⌈n / 160⌉); the visuals stay complete. This guarantees ≤ 32 voices. Scrub plays a whoosh only when the cutoff crosses a trip, throttled to 12 per second.
- **Synth recipes** (all Web Audio, no files): engine = saw/square → low-pass, slight detune; tyres = band-passed noise; turn signal = a tick pair every ~0.8 s; door chime = a two-tone sine dyad; meter tick = very short high click; whoosh = noise through a sweeping band-pass. Numbers are the art direction's to tune.
- **Engine rules.** Events are scheduled ahead on `AudioContext.currentTime`, never from `requestAnimationFrame`; ≤ 32 voices; one master gain and a `DynamicsCompressorNode` limiter; noise from a seeded PRNG (same data + seed → same sound); suspend on `visibilitychange`. The event list (trips → times → frequencies) is a pure function and is unit-tested without audio hardware.
- **Audio-reactive image (v1).** The same master bus feeds an `AnalyserNode`; smoothed `level` and `bass` (0–1) drive the renderer: point size and additive brightness rise with level/bass, frame lines overbrighten, and the RECEIPT card brightness lifts. `high` adds a small accent to the scan line that rides the cutoff during a sound-on replay. A low acid `#audio-veil` breathes with the mix, and the scan-line opacity pulses with the score. When sound is off, or reduced motion is on, all uniforms are 0 and the image is identical to the non-reactive state. This is the Ikeda method — one event, two outputs — kept subtle enough to stay a Quiet HUD.
- **Not in v1:** recording or exporting audio (an `OfflineAudioContext` → WAV of the replay can come later).

### Screens (mobile-first)

**Initial preset (M4.1).** On load the piece opens the first available view in the adaptive order `roads → city → clock → receipt` (ROADS needs a full coordinate pair; CITY pickups; CLOCK/ODO a positive distance; RECEIPT a usable time). Unavailable chips are disabled with a short hint and the data notice explains the adaptation.

1. **Boot** — full-bleed black canvas, title **TRIPFIELD**, the standing line **"Small data."**, one primary button: **Choose your Uber export**. Under it, small: "Parsed on your phone. Nothing is uploaded." Secondary link: "Where do I get my export?"
2. **Picking / parsing** — busy state; honest error states (not an Uber export / no trips found / file unreadable) each with the fix.
3. **The piece** — artwork full-bleed. A bottom control rail within thumb reach: six preset chips, the one-line legend, a time scrub with a play (replay) button, a sound toggle, and a `⋯` sheet (Share · Save image · Tilt / Recenter · LED quantise · About/privacy).
4. **Save image** — re-render the current view offscreen with its long edge at 2560 px (same CSS-relative mark proportions as the screen), `toBlob`, download.
5. **Copy link** — only when it fits (see below); a confirm sheet states plainly: "This link contains your trip data. Anyone with the link can open it. Nothing is stored on any server."
6. **About** — what the piece is, the lineage in one line and what is ours, the privacy statement, "where do I get my data" steps.

### One page, no navigation

The whole app is one `index.html` and one JS bundle (Vite single-page build — no router, no second HTML file, no reloads). Screens are in-document states drawn over a single persistent WebGL canvas: the boot overlay leaves with a fade/rise, the control rail slides up, sheets slide from the bottom. Transitions are 150–400 ms and animate only `transform`/`opacity` (GPU-composited); the canvas is never torn down between states — preset changes rebuild geometry in place and cross-fade. Nothing spins on a blank page: the boot canvas is already the artwork's black ground while parsing happens.

The URL fragment is reserved for the share payload (`#…`), so no view uses hash routing; the back button closes an open sheet via `history.pushState` / `popstate`. `prefers-reduced-motion` swaps animation for a short fade, and nothing animates in a way that blocks the first interaction. A reload returns to boot because nothing is persisted.

### Share link

`#v=1&p=<preset>&s=<seed>&c=<camera>&t=<cutoff>&d=<payload>` — payload is a compact binary encoding of exactly the fields the presets and the scrub consume: t0, t1, pickup/dropoff coordinates, km, fare, currency, product and status codes (provider is always `uber` in v1 and is not encoded). Addresses and city are stripped before encoding. Exchanged fields are exact: `c=az,pol,dist` (camera), `t=` epoch seconds (cutoff), `s=` a uint32 seed; the payload's byte layout is fixed in the plan, Appendix C. Decode happens wholly in the tab. A recipient gets the full interactive piece — every preset, the scrub, their own camera — opened at the shared preset, seed, camera and cutoff. If the URL would exceed ~48 KB (mobile browser and chat paste limits), the option turns off with "Too much history for a link — save the image instead." No URL shortener, ever.

### Look, UI and motion (design language)

Direction: **Quiet HUD** — the acid-on-void signal of Bungie's *Marathon* (acid lime on void black, industrial tracked capitals, status strips), the chrome of *Cyberpunk 2077* (L-brackets, chamfered plates, faint scanlines, cyan as system status), and the luminous restraint of Bungie's *Destiny / Destiny 2* (orbit rings and arcs, charcoal glass plates, generous space, quiet hierarchy, calm fades). Modern and clean first; cyberpunk only where it counts: the chrome carries it, the colour is rationed.

**Colour roles** (four surfaces, three signals):

| Token | Value | Job |
|---|---|---|
| `--void` | `#050506` | page ground, canvas background |
| `--panel` | `#0C0D10` | sheets, readout card, rail backdrop |
| `--rule` | `#1B1E22` | hairlines, ticks, brackets |
| `--ink` | `#ECEAE4` | all type and marks; bone white |
| `--acid` | `#C8FF1E` | *the* accent: active chip, primary button, replay head, fare in the readout, selection |
| `--scan` | `#6FE7FF` | system/status microcopy, focus rings, the `LOCAL · 0 B OUT` dot — never a large area |
| `--alert` | `#FF4B3E` | errors only |

Accent discipline: one acid element per area, at most a 12 px glow around it; no acid fills bigger than a button. No purple/magenta, no gradients beyond one dim vignette, no light theme.

**Typography** (three self-hosted OFL faces):

- **Archivo** (variable, width axis) — display + UI: wordmark at wdth ~112 / weight 800; labels uppercase, tracked +0.04em; body 15 px. A clean grotesk in the Neue Haas line (the Destiny voice) — not a retro-futurist face.
- **JetBrains Mono** — data and telemetry: legend, dates, readouts, numbers, 10 px uppercase status microcopy tracked +0.12em.
- **Instrument Serif Italic** — exactly one soft line: the standing line **"Small data."** (the serif-with-industrial move all three references make).

Type scale (mobile): wordmark 44–64 px; sheet title 20 px; body 15 px; label 11 px; micro 10 px; `font-variant-numeric: tabular-nums` everywhere numbers appear.

**Shape**

- Zero border-radius everywhere. Panels, chips, buttons are sharp.
- One chamfer: buttons and cards cut one corner (12 px, top-right or diagonal pair) with `clip-path: polygon(...)`.
- L-brackets: 14 px corner marks on the artwork viewport (dim `--rule`), turning `--acid` while replay runs; the same marks on the readout card.
- **Orbit**: one thin ring with a single acid arc segment and a dotted inner ring behind the boot wordmark, turning at 150 s per revolution. One ring, one arc — radial geometry as composition (Destiny's orbit logic; COMPASS is the same motif in data).
- **Plates**: panels are charcoal glass — `rgba(12,13,16,.72)` plus a 1 px hairline and a small backdrop blur; generous padding, content anchored to the edges, the middle kept mostly empty.
- 1 px hairlines everywhere; 4/8 px tick marks on the scrub track and under the status strip.
- **Status strip** across the top: left `TRIPFIELD // ROADS`; centre the live cutoff `2025.03.14`; right a dot + `LOCAL · 0 BYTES OUT` — the one `--scan` element on the screen.
- Scanline texture: repeating 1 px lines at 3% opacity over ground and panels only, never over text, never animated; static 2% grain.
- Glow only on acid text (`text-shadow: 0 0 14px rgba(200,255,30,.28)`); depth comes from hairlines and surface steps, never drop shadows.

**Controls**

- **Chips**: `01 ROADS` … mono small caps; inactive dim, active ink with a 2 px acid underline that grows from the left (180 ms), flanked by 1 px acid brackets.
- **Primary button**: chamfered, 1 px ink border; press → acid fill sweeps left→right in 160 ms, label flips to void; hover adds only the glow.
- **Scrub**: hairline track with month ticks; handle is a 2 px acid vertical tick that widens while dragged; the date readout rolls digit-by-digit (odometer) during the drag.
- **Play**: 12 px triangle → 10 px square; while replaying the L-brackets and status dot go acid.
- **Sound**: `SOUND OFF / ON` mono label with three tiny bars; a "headphones" hint appears on first enable.
- **Sheets**: chamfered `--panel` plate, hairline border, small backdrop blur, section rules, mono labels, drag-to-dismiss with spring.
- **Readout card** (semantic zoom): chamfered plate near the mark with L-brackets; four mono rows — date · times · km/min · fare+product — the fare in acid.
- The canvas is the hero on every screen; on desktop the rail moves to a bottom-left column.

**Motion** — natural, quick, interruptible; animate `transform`/`opacity` (plus colour when colour is the point) only.

| Token | Recipe | Used for |
|---|---|---|
| `--ease-out` | `cubic-bezier(.16, 1, .3, 1)` | the default: entrances, sheets, chips, reveals |
| `--ease-in-out` | `cubic-bezier(.65, 0, .35, 1)` | cross-fades, loops |
| `--snap` | `cubic-bezier(.2, .9, .3, 1.12)` | toggles, press feel — 4% overshoot, no more |
| press | 90 ms, scale `.985` | every tap |
| small | 160 ms | toggles, underlines, copy fades |
| standard | 260 ms | chip switch, legend change |
| panel | 420 ms | sheet open, rail rise, boot elements |
| exit | 600 ms | boot → piece |

- **Boot → piece**: wordmark lifts 20 px and fades (~420 ms); one 1 px acid scanline crosses the screen (420 ms); canvas fades in 0→1 (400 ms); rail rises 16 px with 30 ms stagger per element. Backdrop shade never flashes.
- **Preset switch**: rebuild cross-fades 180 ms; a single 90 ms slice offset on the canvas marks the change (skipped under reduced motion).
- **Camera**: track the finger directly, even during pinch. Ease only after release or on passive input. See [Field response](field-response.md).
- **Replay / scrub**: replay eases in/out; bracket colour swaps over 200 ms; the scrub handle tracks the thumb directly; digits roll with 60 ms stagger.
- **Orbit**: the boot ring turns at 150 s per revolution, linear; the acid arc passes behind the wordmark — the only perpetual motion on that screen.
- **Glitch etiquette**: at most one slice, ≤ 90 ms, never looped, never on text being read; under `prefers-reduced-motion` motion transitions collapse to 120 ms opacity/colour fades, and drift/replay motion and scanline texture stop.
- **Craft rules**: nothing blocks the first touch; every transition is interruptible; `will-change` only while animating; no animation over 600 ms.

**Not taken from the references**: neon purple/magenta gradients, looping glitch, scanlines on text, sticker clutter, HUD noise with no meaning, Destiny's gold (ours is acid), rounded SaaS cards, drop shadows, emoji.

### Stack (builder's tools, settled)

Vite · TypeScript · plain DOM overlays (no UI framework, no React) · Three.js (no R3F) · native Web Audio API (no audio library) · `papaparse` · `fflate` · Vitest (+ a Playwright mobile-emulation smoke test, including a zero-network-requests assertion). No CSS framework. Bundle budget: ≤ 200 KB gz initial JS (soft — a build warning, not a gate).

## Repository shape

```
tripfield/
  index.html  package.json  vite.config.ts  tsconfig.json  playwright.config.ts
  public/_headers
  scripts/            csp.mjs, size.mjs
  src/
    main.ts
    app/                store.ts, actions.ts, scene.ts
    ui/                 boot.ts, rail.ts, sheet.ts, readout.ts, onboarding.ts, notice.ts, copy.ts
    data/               types.ts, aliases.ts, unzip.ts, csv.ts, normalize.ts, derive.ts, index.ts, limits.ts, summary.ts
    share/              types.ts, encode.ts, decode.ts, url.ts
    render/             engine.ts, marks.ts, camera.ts, controls.ts, tilt.ts, focus.ts, response.ts, quality.ts, projection.ts, preset.ts, replay.ts, exportPng.ts, receiptCard.ts, receipt.ts, overlay.ts
    render/presets/     roads.ts, clock.ts, odo.ts, compass.ts, receipt.ts, city.ts, index.ts, shared.ts
    audio/              engine.ts, voices.ts, schedule.ts, scheduler.ts
    util/               seeded.ts, clamp.ts, hash.ts
    styles/             tokens.css, base.css, ui.css
  tests/                *.test.ts, fixtures/
  e2e/                  *.spec.ts
  docs/                 README.md, design, plan, field-response.md, research, deploy.md
```

## What's left to the builder

Nothing structural. The plan is the builder's working document: it carries the exact contracts, file list, task order and acceptance tests. This design governs intent, look and behaviour; where the two differ, the plan's numbers win only for implementation detail — raise anything else.

## Calls made in this document (for the reader to check)

1. Working title **TRIPFIELD**.
2. **No backend at all**; static hosting; CSP that forbids network calls.
3. Share = **full trip payload carried in the URL fragment** (addresses and city stripped), opt-in, with a plain warning; recipient gets the fully interactive piece. Otherwise Save image (PNG).
4. v1 export is **PNG only**; no video.
5. Accept **ZIP or CSV**; hours are UTC; cancelled trips kept.
6. **Six presets at launch, all native to transport**: `trips.roads` (legs on the lon/lat plane; overlap brightens into your own corridors), `trips.city` (pickups as towers), `trips.compass` (rays at true bearing; length = km), `trips.clock` (24×7 radial dial, **distance only** — no spend aggregation), `trips.odo` (cumulative km over time), `trips.receipt` (thermal receipt roll of the year). The binary-barcode preset is dropped: it copied Ikeda's signature and said nothing about a ride.
7. **Scrub = cutoff date** shared by all presets, in the link and in the saved image; **Replay** runs the cutoff over ~20 s.
8. **Money:** no conversion; fare used only as a within-currency percentile rank.
9. **No React** — plain TypeScript + DOM overlays; bundle ≤ 200 KB gz is a soft budget.
10. **Determinism** means geometry, not pixels; a saved image is a frozen state; sound events are deterministic from data + seed.
11. **Sound is procedural** (native Web Audio, no files, no model, no samples), off by default, one voice per preset — timbres drawn from the ride (engine, tyres, chime, turn signal, meter tick) and driven by speed, duration, bearing, product and fare.
12. **Legend per preset** in plain words; **semantic zoom** through field → mark → trip readout.
13. **Never clean the data** — cancelled trips are drawn as ordinary marks wherever geometry exists; incomplete trips leave gaps only for the missing data.
14. **LED quantise** toggle for the grid presets; flicker capped (~3 Hz), reduced-motion honoured.
15. **Our voice is not a copy of Ikeda** — small data, readable, an instrument, portable, transport-native forms and ride sounds, acid on void; no binary barcodes (see *Lineage, and what is ours*).
16. **v1 stays Uber-only.** The loader stays provider-agnostic (`Trip.provider`); "Add another export" merge, per-provider adapters and a generic CSV column mapper are deferred to v1.1+.

17. **First light** — one ~3.5 s reveal sweep the first time the piece appears, then settle; never auto-replays; skipped under reduced motion.
18. **Semantic zoom is numeric** — readout appears at `dist < defaultDist / 1.6`, nearest mark to screen centre within 28 px (40 px touch), tap selects.
19. **LED quantise = render scale** — 1/6 resolution + `image-rendering: pixelated`; no shader.
20. **Replay sonifies at most 160 trips** (evenly sampled; visuals stay complete); scrub whooshes throttled to 12/s.
21. **Share URL layout fixed** (plan Appendix C): little-endian; `c=az,pol,dist`; `t` epoch seconds; `s` uint32; provider not encoded (always uber).
22. **Platform floor** — 100dvh, viewport-fit=cover + safe-area insets, no page scroll, tap highlight off, 44 px targets, hover only under `(hover:hover) and (pointer:fine)`, press on `:active` (design § Platform floor).
23. **Fonts via Fontsource npm packages** — Archivo Variable, JetBrains Mono (400/500), Instrument Serif (400 + italic); no Google Fonts link in the app.
24. **Two-finger pan removed** — drag orbits, pinch zooms, double-tap resets the view.
25. **Build order:** ROADS → CLOCK → ODO → COMPASS → RECEIPT → CITY; a preset is done only with its tests and its legend/camera/readout/voice fields.
26. **Early visual mockups were illustrative only** — the design doc and shipped code govern; any external mockup files are not part of the public repository.
27. **Initial preset fallback** — adaptive `roads → city → clock → receipt` on real data availability; unavailable chips disabled with titles; notice explains what changed.
28. **UTC is labelled** — readout date/time, its `UTC` tag and the status-strip date all use UTC.
29. **Golden reference fixtures** in `docs/reference-fixtures/` (`sample.csv`, `sample-uber.zip`, `expected.json`); tests copy them into `tests/fixtures/` unchanged.
30. **Zero-request test robustness** — favicon is a data URI; the smoke test also asserts a clean console and empty web storage after load.
31. **Sweep vs. scrub** — moving the scrub, changing preset, or opening a sheet cancels any running first-light or replay; a zero-span timeline skips sweeps.
32. **Hosting** — Cloudflare Workers static assets on the free plan; first publish by Cloudflare Drop (claim within 60 minutes), ongoing via `npx wrangler deploy` with `wrangler.jsonc`; custom domain optional. See `docs/deploy.md`.


## Addendum 2026-12-19 (supersedes earlier v1 facts)

- **Deployment:** live at https://tripfield.art (Cloudflare Workers static assets).
- **Analytics / CSP:** Cloudflare Web Analytics is enabled for cookieless aggregate page stats; CSP is `script-src 'self' https://static.cloudflareinsights.com` and `connect-src 'self'` (same-origin `/cdn-cgi/rum`). Trip data never leaves the device; Cloudflare processes standard request metadata as any host. Earlier `connect-src 'none'` / 'No analytics' statements are superseded.
- **Sharing:** Copy-link UI and URL share generation were removed in v2.24. Stories are shared as 9:16 MP4 files through the OS share sheet (10/15/20 s; 15 s default); images save as 4:5 / 1:1 / 9:16 PNGs. Legacy `#v=1` links remain decode-only.
- **Views:** the UI uses botanical names ROOTS / CANOPY / HELIOTROPE / BLOOMCLOCK / RINGS / FIELD LOG (internal ids unchanged); there is no play button, scrubber, playlist, LOCAL / 0 BYTES strip dot, or scanline.
- **FIELD LOG:** fixed-width 52-column receipt card in 28 px JetBrains Mono, `YYYY.MM.DD` dates, en-dash time ranges and right-aligned KM/fare columns.
