# Architecture Decision Records

Short records of decisions that shape the codebase. New decisions get the next number; superseded records stay and point to their replacement. Format: Context → Decision → Consequences.

| ADR | Decision |
|---|---|
| [0001](0001-browser-only-no-backend.md) | Browser-only, no backend, strict CSP (`connect-src 'self'` + Cloudflare RUM beacon since 2026-12-19; see amendment), trip data in memory |
| [0002](0002-preset-contract-and-availability.md) | Six presets as pure `PresetScene` builders; adaptive availability + closure controller exception |
| [0003](0003-share-fragment-format.md) | Legacy `#v=1` fragment format: decode-only since v2.24 (native file share replaced link sharing) |
| [0004](0004-procedural-audio-and-reactivity.md) | Procedural Web Audio score + analyser-driven audio-reactive artwork |
| [0005](0005-export-geometry-and-quality.md) | Display-relative 2560 PNG export layout; adaptive quality ladder with hysteresis |
